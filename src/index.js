import { handleAuth, getSessionUser } from './auth.js';
import { handleApi } from './api.js';
import { handleAdmin } from './admin.js';
import { HttpError, json } from './util.js';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let res;
    try {
      if (url.pathname.startsWith('/auth/')) {
        res = await handleAuth(request, env, url);
      } else if (url.pathname.startsWith('/api/')) {
        // Cookie-authenticated writes must come from our own pages (CSRF guard).
        if (!['GET', 'HEAD'].includes(request.method)) {
          const origin = request.headers.get('origin');
          if (!origin || origin !== url.origin) throw new HttpError(403, '请求来源不对');
        }
        const user = await getSessionUser(request, env);
        res = url.pathname.startsWith('/api/admin/') || url.pathname === '/api/admin'
          ? await handleAdmin(request, env, url, user)
          : await handleApi(request, env, url, user);
      } else {
        res = await env.ASSETS.fetch(request);
      }
    } catch (err) {
      if (err instanceof HttpError) {
        res = json({ error: err.message }, err.status);
      } else {
        console.error(err);
        res = json({ error: '服务器出错了，请稍后再试' }, 500);
      }
    }
    res = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.headers.set(k, v);
    return res;
  },
};
