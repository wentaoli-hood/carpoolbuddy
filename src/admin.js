// Admin back office: stats, user/post browsing, hard deletes, forced logout, audit log.
// Access: the logged-in user's email must be in the ADMIN_EMAILS secret (comma-separated).

import { HttpError, json, readJson, nowIso, newId } from './util.js';
import { devLoginEnabled } from './auth.js';
import { findResort } from './catalog.js';
import { creditState, restoreCredit, resetCreditStmt, blacklistStmt } from './credit.js';

const MAX_BULK = 100;
// D1 allows at most 100 bound parameters per statement.
const CHUNK = 90;

export function isAdmin(env, url, user) {
  if (!user) return false;
  const admins = (env.ADMIN_EMAILS || '')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!admins.includes(String(user.email || '').toLowerCase())) return false;
  // Password accounts never are: their email address is not verified.
  if (String(user.google_sub).startsWith('pw:')) return false;
  // Dev-login accounts can only be admins in local development.
  if (String(user.google_sub).startsWith('dev:') && !devLoginEnabled(env, url)) return false;
  return true;
}

export async function handleAdmin(request, env, url, user) {
  // Hide the back office entirely from everyone else.
  if (!isAdmin(env, url, user)) throw new HttpError(404, '接口不存在');

  const parts = url.pathname.replace(/^\/api\/admin\/?/, '').split('/').filter(Boolean);
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const route = (m, pattern) => {
    if (m !== method) return null;
    const pp = pattern ? pattern.split('/') : [];
    if (pp.length !== parts.length) return null;
    const params = {};
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(':')) params[pp[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (pp[i] !== parts[i]) return null;
    }
    return params;
  };
  const ctx = { request, env, url, admin: user };
  let p;

  if ((p = route('GET', 'stats'))) return stats(ctx);
  if ((p = route('GET', 'users'))) return listUsers(ctx);
  if ((p = route('GET', 'users/:id'))) return getUser(ctx, p.id);
  if ((p = route('POST', 'users/delete'))) return deleteUsers(ctx);
  if ((p = route('POST', 'users/:id/logout'))) return forceLogout(ctx, p.id);
  if ((p = route('GET', 'posts'))) return listPosts(ctx);
  if ((p = route('POST', 'posts/delete'))) return deletePosts(ctx);
  if ((p = route('GET', 'logs'))) return listLogs(ctx);
  if ((p = route('GET', 'reports'))) return listReports(ctx);
  if ((p = route('POST', 'reports/delete'))) return deleteReports(ctx);
  if ((p = route('GET', 'blacklist'))) return listRestricted(ctx);
  if ((p = route('POST', 'users/:id/credit'))) return setCredit(ctx, p.id);

  throw new HttpError(404, '接口不存在');
}

// ---------- helpers ----------

const daysAgo = (n) => new Date(Date.now() - n * 86400_000).toISOString();
const placeholders = (n) => Array(n).fill('?').join(',');

function chunks(arr, size = CHUNK) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function readIds(request) {
  const body = await readJson(request);
  const ids = [...new Set(Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string') : [])];
  if (!ids.length) throw new HttpError(400, '没有选中任何项');
  if (ids.length > MAX_BULK) throw new HttpError(400, `一次最多删除 ${MAX_BULK} 项`);
  return ids;
}

function logStmt(env, admin, action, targetType, targetId, summary) {
  return env.DB.prepare(
    `INSERT INTO admin_logs (id, admin_id, admin_email, action, target_type, target_id, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(newId(), admin.id, admin.email, action, targetType, targetId, JSON.stringify(summary), nowIso());
}

const isDev = (u) => String(u.google_sub || '').startsWith('dev:');
const isPw = (u) => String(u.google_sub || '').startsWith('pw:');
const creditOf = (u) => { const { anchor, ...c } = creditState(u); return c; };

function postStatus(p) {
  if (p.status === 'closed') return 'closed';
  return Date.parse(p.depart_at) < Date.now() ? 'past' : 'open';
}

function destLabel(p) {
  const r = p.resort && findResort(p.resort);
  return r ? (r.zh ? `${r.name} ${r.zh}` : r.name) : p.destination;
}

// ---------- stats ----------

async function stats({ env }) {
  const now = nowIso();
  const d7 = daysAgo(7);
  const d30 = daysAgo(30);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b);
  const res = await env.DB.batch([
    q(`SELECT COUNT(*) AS total,
              SUM(created_at >= ?) AS d7, SUM(created_at >= ?) AS d30
       FROM users`, d7, d30),
    q(`SELECT COUNT(*) AS total,
              SUM(status = 'open' AND depart_at >= ?) AS open,
              SUM(status = 'open' AND depart_at < ?) AS past,
              SUM(status = 'closed') AS closed,
              SUM(kind = 'driver') AS driver, SUM(kind = 'rider') AS rider,
              SUM(created_at >= ?) AS d7, SUM(created_at >= ?) AS d30
       FROM posts`, now, now, d7, d30),
    q('SELECT status, COUNT(*) AS n FROM requests GROUP BY status'),
    q('SELECT city, COUNT(*) AS n FROM posts GROUP BY city ORDER BY n DESC'),
    q(`SELECT resort, COUNT(*) AS n FROM posts WHERE resort IS NOT NULL
       GROUP BY resort ORDER BY n DESC LIMIT 10`),
    q(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM users
       WHERE created_at >= ? GROUP BY day ORDER BY day`, d30),
    q(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM posts
       WHERE created_at >= ? GROUP BY day ORDER BY day`, d30),
    q('SELECT COUNT(*) AS n FROM vehicles'),
    q('SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE expires_at > ?', now),
    q(`SELECT COUNT(*) AS total, SUM(status = 'active') AS active, SUM(status = 'appealed') AS appealed FROM reports`),
    q(`SELECT SUM(blacklisted_at IS NOT NULL) AS blacklisted, SUM(blacklisted_at IS NULL AND banned_until > ?) AS banned
       FROM users`, now),
  ]);
  const [users, posts, reqs, byCity, byResort, dailyUsers, dailyPosts, vehicles, sessions, reports, restricted] =
    res.map((r) => r.results);

  // R2: count and size of uploaded QR codes.
  let qrCount = 0;
  let qrBytes = 0;
  let cursor;
  do {
    const page = await env.UPLOADS.list({ prefix: 'qr/', cursor, limit: 1000 });
    for (const o of page.objects) { qrCount++; qrBytes += o.size; }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  return json({
    users: { total: users[0].total, d7: users[0].d7 || 0, d30: users[0].d30 || 0 },
    posts: Object.fromEntries(Object.entries(posts[0]).map(([k, v]) => [k, v || 0])),
    requests: Object.fromEntries(reqs.map((r) => [r.status, r.n])),
    by_city: byCity,
    by_resort: byResort.map((r) => ({ resort: r.resort, name: destLabel(r), n: r.n })),
    daily_users: dailyUsers,
    daily_posts: dailyPosts,
    vehicles: vehicles[0].n,
    active_users: sessions[0].n,
    reports: { total: reports[0].total || 0, active: reports[0].active || 0, appealed: reports[0].appealed || 0 },
    restricted: { blacklisted: restricted[0].blacklisted || 0, banned: restricted[0].banned || 0 },
    storage: {
      db_bytes: res[0].meta?.size_after ?? null,
      qr_count: qrCount,
      qr_bytes: qrBytes,
    },
  });
}

// ---------- users ----------

async function listUsers({ env, url, admin }) {
  const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.avatar_url, u.city, u.phone, u.wechat_id, u.google_sub, u.created_at,
            u.credit, u.credit_at, u.ban_count, u.banned_until, u.blacklisted_at,
            (SELECT COUNT(*) FROM posts p WHERE p.user_id = u.id) AS post_count,
            (SELECT COUNT(*) FROM requests r WHERE r.user_id = u.id) AS request_count,
            EXISTS (SELECT 1 FROM vehicles v WHERE v.user_id = u.id) AS has_vehicle
     FROM users u
     WHERE ?1 = '' OR u.email LIKE ?2 ESCAPE '\\' OR u.display_name LIKE ?2 ESCAPE '\\'
     ORDER BY u.created_at DESC LIMIT 300`,
  ).bind(q, like).all();
  return json({
    users: results.map((u) => ({
      id: u.id, email: u.email, name: u.display_name, avatar: u.avatar_url, city: u.city,
      phone: u.phone, wechat_id: u.wechat_id, created_at: u.created_at,
      post_count: u.post_count, request_count: u.request_count, has_vehicle: !!u.has_vehicle,
      is_dev: isDev(u), is_password: isPw(u), is_self: u.id === admin.id, credit: creditOf(u),
    })),
  });
}

async function getUser({ env, admin }, id) {
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!u) throw new HttpError(404, '用户不存在');
  const [vehicle, posts, requests, sessions, reports] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM vehicles WHERE user_id = ?').bind(id),
    env.DB.prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM requests r WHERE r.post_id = p.id) AS request_count
       FROM posts p WHERE p.user_id = ? ORDER BY p.depart_at DESC`,
    ).bind(id),
    env.DB.prepare(
      `SELECT r.id, r.status, r.seats, r.message, r.created_at, p.id AS post_id, p.origin, p.destination,
              p.resort, p.depart_at, o.display_name AS owner_name
       FROM requests r JOIN posts p ON p.id = r.post_id JOIN users o ON o.id = p.user_id
       WHERE r.user_id = ? ORDER BY r.created_at DESC`,
    ).bind(id),
    env.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?').bind(id, nowIso()),
    env.DB.prepare(`${REPORT_SELECT} WHERE x.reported_id = ?1 OR x.reporter_id = ?1 ORDER BY x.created_at DESC`).bind(id),
  ]);
  const v = vehicle.results[0];
  return json({
    user: {
      id: u.id, email: u.email, name: u.display_name, google_name: u.google_name, avatar: u.avatar_url,
      city: u.city, phone: u.phone, wechat_id: u.wechat_id, bio: u.bio, has_qr: !!u.wechat_qr_key,
      created_at: u.created_at, updated_at: u.updated_at, is_dev: isDev(u), is_self: u.id === admin.id,
      active_sessions: sessions.results[0].n, is_password: isPw(u), credit: creditOf(u),
    },
    reports: reports.results.map(shapeAdminReport),
    vehicle: v ? { make_model: v.make_model, color: v.color, seats: v.seats, plate: v.plate } : null,
    posts: posts.results.map((p) => ({
      id: p.id, kind: p.kind, city: p.city, origin: p.origin, destination: destLabel(p),
      depart_at: p.depart_at, seats: p.seats, status: postStatus(p), request_count: p.request_count,
      created_at: p.created_at,
    })),
    requests: requests.results.map((r) => ({
      id: r.id, status: r.status, seats: r.seats, message: r.message, created_at: r.created_at,
      post: { id: r.post_id, origin: r.origin, destination: destLabel(r), depart_at: r.depart_at, owner_name: r.owner_name },
    })),
  });
}

async function deleteUsers({ env, request, admin }) {
  const ids = await readIds(request);
  if (ids.includes(admin.id)) throw new HttpError(400, '不能删除你自己的管理员账号');

  const deleted = [];
  for (const id of ids) {
    const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    if (!u) continue;
    const counts = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM posts WHERE user_id = ?1) AS posts,
              (SELECT COUNT(*) FROM requests WHERE user_id = ?1
                 OR post_id IN (SELECT id FROM posts WHERE user_id = ?1)) AS requests`,
    ).bind(id).first();
    // Reports this user filed against others are void: give those points back.
    const { results: userReports } = await env.DB.prepare(
      'SELECT id, reporter_id, reported_id, status, effect FROM reports WHERE reporter_id = ?1 OR reported_id = ?1',
    ).bind(id).all();
    const restores = [];
    for (const r of userReports) {
      if (r.reporter_id === id && r.reported_id !== id && r.status === 'active') {
        const st = await restoreCredit(env, r.reported_id, r.effect);
        if (st) restores.push(st);
      }
    }
    // Children first, so this works whether or not foreign-key cascades are on.
    await env.DB.batch([
      ...restores,
      env.DB.prepare('DELETE FROM reports WHERE reporter_id = ?1 OR reported_id = ?1').bind(id),
      env.DB.prepare(
        'DELETE FROM requests WHERE user_id = ?1 OR post_id IN (SELECT id FROM posts WHERE user_id = ?1)',
      ).bind(id),
      env.DB.prepare('DELETE FROM posts WHERE user_id = ?').bind(id),
      env.DB.prepare('DELETE FROM vehicles WHERE user_id = ?').bind(id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
      env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id),
      logStmt(env, admin, 'delete_user', 'user', id, {
        email: u.email, name: u.display_name, city: u.city, posts: counts.posts, requests: counts.requests,
        reports: userReports.length,
      }),
    ]);
    // Remove all of this user's uploads (current QR and any leftovers).
    const listed = await env.UPLOADS.list({ prefix: `qr/${id}/` });
    const keys = listed.objects.map((o) => o.key);
    for (const r of userReports) keys.push(...await evidenceKeys(env, r.id));
    if (keys.length) await env.UPLOADS.delete(keys);
    deleted.push({ id, posts: counts.posts, requests: counts.requests, files: keys.length });
  }
  return json({ ok: true, deleted });
}

async function forceLogout({ env, admin }, id) {
  const u = await env.DB.prepare('SELECT email, display_name FROM users WHERE id = ?').bind(id).first();
  if (!u) throw new HttpError(404, '用户不存在');
  const [del] = await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    logStmt(env, admin, 'force_logout', 'user', id, { email: u.email, name: u.display_name }),
  ]);
  return json({ ok: true, sessions: del.meta?.changes ?? 0 });
}

// ---------- posts ----------

async function listPosts({ env, url }) {
  const q = url.searchParams;
  const where = ['1 = 1'];
  const binds = [];
  const now = nowIso();
  const status = q.get('status');
  if (status === 'open') { where.push("p.status = 'open' AND p.depart_at >= ?"); binds.push(now); }
  if (status === 'past') { where.push("p.status = 'open' AND p.depart_at < ?"); binds.push(now); }
  if (status === 'closed') where.push("p.status = 'closed'");
  if (q.get('city')) { where.push('p.city = ?'); binds.push(q.get('city')); }
  if (q.get('user')) { where.push('p.user_id = ?'); binds.push(q.get('user')); }
  const text = (q.get('q') || '').trim().slice(0, 60);
  if (text) {
    where.push("(p.origin LIKE ? ESCAPE '\\' OR p.destination LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')");
    const like = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
    binds.push(like, like, like, like);
  }
  const { results } = await env.DB.prepare(
    `SELECT p.*, u.display_name AS owner_name, u.email AS owner_email, u.google_sub AS owner_sub,
            (SELECT COUNT(*) FROM requests r WHERE r.post_id = p.id) AS request_count
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY p.created_at DESC LIMIT 300`,
  ).bind(...binds).all();
  return json({
    posts: results.map((p) => ({
      id: p.id, kind: p.kind, city: p.city, category: p.category, origin: p.origin,
      destination: destLabel(p), depart_at: p.depart_at, seats: p.seats, status: postStatus(p),
      request_count: p.request_count, created_at: p.created_at,
      owner: { id: p.user_id, name: p.owner_name, email: p.owner_email, is_dev: isDev({ google_sub: p.owner_sub }) },
    })),
  });
}

async function deletePosts({ env, request, admin }) {
  const ids = await readIds(request);
  let posts = 0;
  let requests = 0;
  for (const part of chunks(ids)) {
    const ph = placeholders(part.length);
    const { results: rows } = await env.DB.prepare(
      `SELECT p.id, p.user_id, p.kind, p.city, p.origin, p.destination, p.resort, p.depart_at, u.email,
              (SELECT COUNT(*) FROM requests r WHERE r.post_id = p.id) AS request_count
       FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id IN (${ph})`,
    ).bind(...part).all();
    if (!rows.length) continue;
    const found = rows.map((r) => r.id);
    const fph = placeholders(found.length);
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM requests WHERE post_id IN (${fph})`).bind(...found),
      env.DB.prepare(`DELETE FROM posts WHERE id IN (${fph})`).bind(...found),
      ...rows.map((r) => logStmt(env, admin, 'delete_post', 'post', r.id, {
        owner_email: r.email, kind: r.kind, city: r.city, route: `${r.origin} → ${destLabel(r)}`,
        depart_at: r.depart_at, requests: r.request_count,
      })),
    ]);
    posts += rows.length;
    requests += rows.reduce((s, r) => s + r.request_count, 0);
  }
  return json({ ok: true, posts, requests });
}

// ---------- logs ----------

async function listLogs({ env }) {
  const { results } = await env.DB.prepare(
    'SELECT * FROM admin_logs ORDER BY created_at DESC LIMIT 300',
  ).all();
  return json({
    logs: results.map((l) => ({ ...l, summary: l.summary ? JSON.parse(l.summary) : null })),
  });
}

// ---------- reports & credit ----------

const REPORT_SELECT = `
  SELECT x.*, a.display_name AS reporter_name, a.email AS reporter_email,
         b.display_name AS reported_name, b.email AS reported_email
  FROM reports x
  LEFT JOIN users a ON a.id = x.reporter_id
  LEFT JOIN users b ON b.id = x.reported_id`;

const keyCount = (s) => { try { return JSON.parse(s || '[]').length; } catch { return 0; } };

function shapeAdminReport(r) {
  const files = (kind, n) => Array.from({ length: n }, (_, i) => `/api/reports/${r.id}/files/${kind}/${i}`);
  return {
    id: r.id, status: r.status, effect: r.effect, reason: r.reason, created_at: r.created_at,
    appeal_deadline: r.appeal_deadline, appeal_reason: r.appeal_reason, appealed_at: r.appealed_at,
    trip: r.trip ? JSON.parse(r.trip) : null,
    evidence: files('report', keyCount(r.evidence)),
    appeal_evidence: files('appeal', keyCount(r.appeal_evidence)),
    reporter: { id: r.reporter_id, name: r.reporter_name, email: r.reporter_email },
    reported: { id: r.reported_id, name: r.reported_name, email: r.reported_email },
  };
}

async function evidenceKeys(env, reportId) {
  const listed = await env.UPLOADS.list({ prefix: `evidence/${reportId}/` });
  return listed.objects.map((o) => o.key);
}

async function listReports({ env, url }) {
  const status = url.searchParams.get('status');
  const where = status === 'active' || status === 'appealed' ? 'WHERE x.status = ?' : '';
  const stmt = env.DB.prepare(`${REPORT_SELECT} ${where} ORDER BY x.created_at DESC LIMIT 300`);
  const { results } = await (where ? stmt.bind(status) : stmt).all();
  return json({ reports: results.map(shapeAdminReport) });
}

/** Delete reports. An un-appealed report still counts against the user, so its point comes back. */
async function deleteReports({ env, request, admin }) {
  const ids = await readIds(request);
  let deleted = 0;
  let restored = 0;
  for (const id of ids) {
    const r = await env.DB.prepare(`${REPORT_SELECT} WHERE x.id = ?`).bind(id).first();
    if (!r) continue;
    const restore = r.status === 'active' ? await restoreCredit(env, r.reported_id, r.effect) : null;
    await env.DB.batch([
      ...(restore ? [restore] : []),
      env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(id),
      logStmt(env, admin, 'delete_report', 'report', id, {
        reporter: r.reporter_email, reported: r.reported_email, status: r.status, effect: r.effect,
        restored: !!restore, reason: r.reason.slice(0, 100),
      }),
    ]);
    const keys = await evidenceKeys(env, id);
    if (keys.length) await env.UPLOADS.delete(keys);
    deleted++;
    if (restore) restored++;
  }
  return json({ ok: true, deleted, restored });
}

/** Users who are blacklisted, banned, or below full credit. */
async function listRestricted({ env }) {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.avatar_url, u.google_sub,
            u.credit, u.credit_at, u.ban_count, u.banned_until, u.blacklisted_at,
            (SELECT COUNT(*) FROM reports x WHERE x.reported_id = u.id) AS report_count
     FROM users u
     WHERE u.blacklisted_at IS NOT NULL OR u.credit < 3 OR u.ban_count > 0
     ORDER BY (u.blacklisted_at IS NOT NULL) DESC, u.credit ASC, u.updated_at DESC LIMIT 300`,
  ).all();
  return json({
    users: results
      .map((u) => ({
        id: u.id, email: u.email, name: u.display_name, avatar: u.avatar_url, is_dev: isDev(u),
        is_password: isPw(u), report_count: u.report_count, credit: creditOf(u),
      }))
      // Credit may have recovered since the row was written.
      .filter((u) => u.credit.blacklisted || u.credit.restricted || u.credit.credit < 3 || u.credit.ban_count > 0),
  });
}

async function setCredit({ env, request, admin }, id) {
  const { action } = await readJson(request);
  if (action !== 'reset' && action !== 'blacklist') throw new HttpError(400, '操作不对');
  if (id === admin.id && action === 'blacklist') throw new HttpError(400, '不能拉黑你自己');
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  if (!u) throw new HttpError(404, '用户不存在');
  await env.DB.batch([
    action === 'reset' ? resetCreditStmt(env, id) : blacklistStmt(env, id),
    logStmt(env, admin, action === 'reset' ? 'reset_credit' : 'blacklist_user', 'user', id, {
      email: u.email, name: u.display_name, before: creditOf(u),
    }),
  ]);
  return json({ ok: true });
}
