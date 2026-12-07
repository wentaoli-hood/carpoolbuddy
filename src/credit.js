// Credit (信誉分) rules.
//
// - Everyone starts with 3 points. A report with evidence takes 1 point right away.
// - The reported user has 2 days to appeal with evidence; an appeal gives the point back.
// - At 0 points the account is browse-only (banned) for one recovery interval.
// - One point comes back every interval after a deduction, so a ban ends with 1 point.
// - The interval is 14 days, plus a week for every ban after the first (14, 21, 28 days).
// - A 4th ban puts the user on the blacklist: browse-only for good, until an admin resets it.
//
// Recovery is computed on read from (credit, credit_at), so no scheduled job is needed.

import { HttpError } from './util.js';

export const MAX_CREDIT = 3;
export const MAX_BANS = 3;
export const APPEAL_MS = 2 * 86400_000;
const DAY = 86400_000;

export const intervalDays = (banCount) => 14 + 7 * Math.max(0, (banCount || 0) - 1);
const iso = (ms) => new Date(ms).toISOString();

/** Current credit with recovery applied. `u` needs credit, credit_at, ban_count, banned_until, blacklisted_at. */
export function creditState(u, now = Date.now()) {
  const banCount = u.ban_count || 0;
  const blacklisted = !!u.blacklisted_at;
  let credit = u.credit ?? MAX_CREDIT;
  let anchor = u.credit_at ? Date.parse(u.credit_at) : null;
  const iv = intervalDays(banCount) * DAY;
  if (credit < MAX_CREDIT && anchor != null) {
    const steps = Math.floor((now - anchor) / iv);
    if (steps > 0) {
      credit = Math.min(MAX_CREDIT, credit + steps);
      anchor = credit >= MAX_CREDIT ? null : anchor + steps * iv;
    }
  }
  if (credit >= MAX_CREDIT) anchor = null;
  const bannedUntil = !blacklisted && u.banned_until && Date.parse(u.banned_until) > now ? u.banned_until : null;
  return {
    credit,
    max: MAX_CREDIT,
    ban_count: banCount,
    blacklisted,
    banned_until: bannedUntil,
    restricted: blacklisted || !!bannedUntil,
    next_recover_at: anchor != null ? iso(anchor + iv) : null,
    interval_days: intervalDays(banCount),
    warning: blacklisted || credit <= 1,
    anchor,
  };
}

/** Public flag shown next to a user's name. */
export const warningOf = (u) => creditState(u).warning;

export function requireActive(user) {
  const s = creditState(user);
  if (s.blacklisted) throw new HttpError(403, '你的账号因多次违约已被拉入黑名单，只能浏览');
  if (s.banned_until) {
    const d = new Date(s.banned_until);
    throw new HttpError(403, `你的信誉分已扣完，${d.getMonth() + 1}月${d.getDate()}日前只能浏览，不能发帖或拼车`);
  }
}

const CREDIT_COLS = 'credit, credit_at, ban_count, banned_until, blacklisted_at';

async function loadCredit(env, userId) {
  return env.DB.prepare(`SELECT ${CREDIT_COLS} FROM users WHERE id = ?`).bind(userId).first();
}

function updateStmt(env, userId, v) {
  return env.DB.prepare(
    'UPDATE users SET credit = ?, credit_at = ?, ban_count = ?, banned_until = ?, blacklisted_at = ? WHERE id = ?',
  ).bind(v.credit, v.credit_at, v.ban_count, v.banned_until, v.blacklisted_at, userId);
}

/**
 * Take one point. Returns { effect, stmt } — run stmt in the same batch as the report insert.
 * effect: 'none' (already at 0) | 'deduct' | 'ban' | 'blacklist'.
 */
export async function deductCredit(env, userId, now = Date.now()) {
  const u = await loadCredit(env, userId);
  if (!u) throw new HttpError(404, '用户不存在');
  const s = creditState(u, now);
  if (s.blacklisted || s.credit <= 0) return { effect: 'none', stmt: null };
  const v = {
    credit: s.credit - 1,
    credit_at: iso(s.anchor ?? now),
    ban_count: s.ban_count,
    banned_until: u.banned_until,
    blacklisted_at: u.blacklisted_at,
  };
  let effect = 'deduct';
  if (v.credit === 0) {
    v.ban_count += 1;
    v.credit_at = iso(now);
    if (v.ban_count > MAX_BANS) {
      effect = 'blacklist';
      v.blacklisted_at = iso(now);
      v.banned_until = null;
    } else {
      effect = 'ban';
      v.banned_until = iso(now + intervalDays(v.ban_count) * DAY);
    }
  }
  return { effect, stmt: updateStmt(env, userId, v) };
}

/** Undo a report's effect (after an appeal, or when an admin deletes the report). */
export async function restoreCredit(env, userId, effect, now = Date.now()) {
  if (effect === 'none') return null;
  const u = await loadCredit(env, userId);
  if (!u) return null;
  const s = creditState(u, now);
  const credit = Math.min(MAX_CREDIT, s.credit + 1);
  const v = {
    credit,
    credit_at: credit >= MAX_CREDIT ? null : iso(s.anchor ?? now),
    ban_count: s.ban_count,
    banned_until: u.banned_until,
    blacklisted_at: u.blacklisted_at,
  };
  // Without this point the user would not have hit 0, so the ban it caused goes away.
  // (Appeals are only open for 2 days, shorter than any ban, so an appealable report always
  // belongs to the current ban.) A blacklist set by an admin (ban_count <= MAX_BANS) stays.
  if (s.banned_until) {
    v.ban_count = Math.max(0, v.ban_count - 1);
    v.banned_until = null;
  } else if (s.blacklisted && s.ban_count > MAX_BANS) {
    v.ban_count -= 1;
    v.blacklisted_at = null;
  }
  return updateStmt(env, userId, v);
}

export function resetCreditStmt(env, userId) {
  return updateStmt(env, userId, {
    credit: MAX_CREDIT, credit_at: null, ban_count: 0, banned_until: null, blacklisted_at: null,
  });
}

export function blacklistStmt(env, userId, now = Date.now()) {
  return env.DB.prepare('UPDATE users SET blacklisted_at = ?, banned_until = NULL WHERE id = ?').bind(iso(now), userId);
}
