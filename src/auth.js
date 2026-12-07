import {
  HttpError, json, text, redirect, nowIso, newId,
  parseCookies, serializeCookie, randomToken, sha256Hex,
} from './util.js';

const SESSION_DAYS = 30;
const SESSION_COOKIE = 'sid';
const STATE_COOKIE = 'oauth_state';

const isLocalHost = (url) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

/** Dev login only works when DEV_LOGIN=1 *and* the request is to localhost. */
export const devLoginEnabled = (env, url) => env.DEV_LOGIN === '1' && isLocalHost(url);

export async function handleAuth(request, env, url) {
  const path = url.pathname;
  const secure = url.protocol === 'https:';

  if (path === '/auth/google' && request.method === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return text('Google 登录还没配置：需要设置 GOOGLE_CLIENT_ID 和 GOOGLE_CLIENT_SECRET。', 503);
    }
    const state = randomToken(16);
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: `${url.origin}/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, [
      serializeCookie(STATE_COOKIE, state, { maxAge: 600, secure }),
    ]);
  }

  if (path === '/auth/google/callback' && request.method === 'GET') {
    const clearState = serializeCookie(STATE_COOKIE, '', { maxAge: 0, secure });
    if (url.searchParams.get('error')) return redirect('/#/', [clearState]);

    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const expected = parseCookies(request)[STATE_COOKIE];
    if (!code || !state || !expected || state !== expected) {
      return text('登录校验失败（state 不匹配），请回到首页重新登录。', 400);
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/auth/google/callback`,
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) {
      console.error('google token exchange failed', tokenRes.status, await tokenRes.text());
      return text('Google 登录失败，请稍后再试。', 502);
    }
    const tokens = await tokenRes.json();

    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) return text('读取 Google 账号信息失败，请稍后再试。', 502);
    const info = await infoRes.json();
    if (!info.sub || !info.email || info.email_verified === false) {
      return text('这个 Google 账号的邮箱未验证，无法登录。', 403);
    }

    const user = await upsertUser(env, {
      sub: info.sub,
      email: info.email,
      name: info.name || info.email.split('@')[0],
      picture: info.picture || null,
    });
    return startSession(env, user, secure, [clearState]);
  }

  if (path === '/auth/dev' && request.method === 'GET' && devLoginEnabled(env, url)) {
    const name = (url.searchParams.get('name') || 'Tester').slice(0, 30);
    const user = await upsertUser(env, {
      sub: `dev:${name}`,
      email: `${name.toLowerCase()}@dev.local`,
      name,
      picture: null,
    });
    return startSession(env, user, secure, []);
  }

  if (path === '/auth/logout' && request.method === 'POST') {
    const sid = parseCookies(request)[SESSION_COOKIE];
    if (sid) {
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(sid)).run();
    }
    return json({ ok: true }, 200, { 'set-cookie': serializeCookie(SESSION_COOKIE, '', { maxAge: 0, secure }) });
  }

  throw new HttpError(404, '页面不存在');
}

async function upsertUser(env, { sub, email, name, picture }) {
  const now = nowIso();
  const existing = await env.DB.prepare('SELECT * FROM users WHERE google_sub = ?').bind(sub).first();
  if (existing) {
    await env.DB.prepare(
      'UPDATE users SET email = ?, google_name = ?, avatar_url = ?, updated_at = ? WHERE id = ?',
    ).bind(email, name, picture, now, existing.id).run();
    return existing;
  }
  const user = {
    id: newId(), google_sub: sub, email, google_name: name, avatar_url: picture,
    display_name: name, phone: null, wechat_id: null,
  };
  await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, google_name, avatar_url, display_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(user.id, sub, email, name, picture, name, now, now).run();
  return user;
}

async function startSession(env, user, secure, extraCookies) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(user.id, nowIso()),
    env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256Hex(token), user.id, expires),
  ]);
  // Users without contact info or a city land on the profile page first.
  const next = (user.phone || user.wechat_id) && user.city ? '/#/' : '/#/me?welcome=1';
  return redirect(next, [
    ...extraCookies,
    serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_DAYS * 86400, secure }),
  ]);
}

export async function getSessionUser(request, env) {
  const sid = parseCookies(request)[SESSION_COOKIE];
  if (!sid) return null;
  return env.DB.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(await sha256Hex(sid), nowIso()).first();
}
