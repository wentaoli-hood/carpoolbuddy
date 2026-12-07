import { HttpError, json, readJson, str, int, nowIso, newId } from './util.js';
import { devLoginEnabled } from './auth.js';
import { isAdmin } from './admin.js';
import {
  creditState, warningOf, requireActive, deductCredit, restoreCredit, APPEAL_MS,
} from './credit.js';
import {
  CITIES, CATEGORIES, RESORTS, OTHER_RESORT, isCity, isCategory, findResort,
} from './catalog.js';

const MAX_QR_BYTES = 2 * 1024 * 1024;
const QR_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
// Posts stay visible in the public list until this long after departure.
const LIST_GRACE_MS = 60 * 60 * 1000;
// A confirmed ride can be reported once its departure time has passed, until this long after.
const REPORT_AFTER_MS = 3 * 86400_000;
const MAX_EVIDENCE = 4;
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;

function cityField(value, { required }) {
  if (value == null || value === '') {
    if (required) throw new HttpError(400, '请选择城市');
    return null;
  }
  if (!isCity(value)) throw new HttpError(400, '不支持这个城市');
  return value;
}

export async function handleApi(request, env, url, user) {
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const route = (m, pattern) => {
    if (m !== method) return null;
    const pp = pattern.split('/');
    if (pp.length !== parts.length) return null;
    const params = {};
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(':')) params[pp[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (pp[i] !== parts[i]) return null;
    }
    return params;
  };
  const ctx = { request, env, url, user };
  let p;

  if ((p = route('GET', 'me'))) return getMe(ctx);
  if ((p = route('PUT', 'me'))) return updateMe(ctx);
  if ((p = route('PUT', 'me/vehicle'))) return putVehicle(ctx);
  if ((p = route('DELETE', 'me/vehicle'))) return deleteVehicle(ctx);
  if ((p = route('PUT', 'me/qr'))) return uploadQr(ctx);
  if ((p = route('DELETE', 'me/qr'))) return deleteQr(ctx);
  if ((p = route('GET', 'users/:id/qr'))) return getQr(ctx, p.id);

  if ((p = route('GET', 'posts'))) return listPosts(ctx);
  if ((p = route('POST', 'posts'))) return createPost(ctx);
  if ((p = route('GET', 'posts/:id'))) return getPost(ctx, p.id);
  if ((p = route('PUT', 'posts/:id'))) return updatePost(ctx, p.id);
  if ((p = route('DELETE', 'posts/:id'))) return deletePost(ctx, p.id);
  if ((p = route('POST', 'posts/:id/status'))) return setPostStatus(ctx, p.id);
  if ((p = route('POST', 'posts/:id/requests'))) return createRequest(ctx, p.id);
  if ((p = route('POST', 'requests/:id/:action'))) return requestAction(ctx, p.id, p.action);

  if ((p = route('GET', 'my/posts'))) return myPosts(ctx);
  if ((p = route('GET', 'my/requests'))) return myRequests(ctx);
  if ((p = route('GET', 'my/trips'))) return myTrips(ctx);

  if ((p = route('GET', 'credit'))) return myCredit(ctx);
  if ((p = route('POST', 'reports'))) return createReport(ctx);
  if ((p = route('POST', 'reports/:id/appeal'))) return appealReport(ctx, p.id);
  if ((p = route('GET', 'reports/:id/files/:kind/:i'))) return reportFile(ctx, p.id, p.kind, p.i);

  throw new HttpError(404, '接口不存在');
}

// ---------- helpers ----------

function requireUser(user) {
  if (!user) throw new HttpError(401, '请先登录');
  return user;
}

function requireContact(user) {
  if (!user.phone && !user.wechat_id) {
    throw new HttpError(400, '请先在「我的资料」里填写电话或微信号，方便对方联系你');
  }
}

const qrUrl = (u) =>
  u.wechat_qr_key ? `/api/users/${u.id}/qr?v=${encodeURIComponent(u.wechat_qr_key.split('/').pop())}` : null;

function contactOf(u) {
  return { phone: u.phone || null, wechat_id: u.wechat_id || null, qr_url: qrUrl(u) };
}

/** Two users may see each other's contact info once a request between them is accepted. */
async function canSeeContacts(env, a, b) {
  if (a === b) return true;
  const row = await env.DB.prepare(
    `SELECT 1 FROM requests r JOIN posts p ON p.id = r.post_id
     WHERE r.status = 'accepted'
       AND ((p.user_id = ?1 AND r.user_id = ?2) OR (p.user_id = ?2 AND r.user_id = ?1))
     LIMIT 1`,
  ).bind(a, b).first();
  return !!row;
}

const POST_SELECT = `
  SELECT p.*, u.display_name AS owner_name, u.avatar_url AS owner_avatar,
         u.credit AS o_credit, u.credit_at AS o_credit_at, u.ban_count AS o_ban_count,
         u.banned_until AS o_banned_until, u.blacklisted_at AS o_blacklisted_at,
         v.make_model AS vehicle_model, v.color AS vehicle_color,
         (SELECT COALESCE(SUM(r.seats), 0) FROM requests r
            WHERE r.post_id = p.id AND r.status = 'accepted') AS accepted_seats,
         (SELECT COUNT(*) FROM requests r
            WHERE r.post_id = p.id AND r.status = 'pending') AS pending_count
  FROM posts p
  JOIN users u ON u.id = p.user_id
  LEFT JOIN vehicles v ON v.user_id = p.user_id AND p.kind = 'driver'`;

function shapePost(row) {
  return {
    id: row.id,
    kind: row.kind,
    city: row.city,
    category: row.category,
    resort: row.resort,
    origin: row.origin,
    destination: row.destination,
    depart_at: row.depart_at,
    seats: row.seats,
    seats_left: row.kind === 'driver' ? Math.max(0, row.seats - row.accepted_seats) : null,
    accepted_seats: row.accepted_seats,
    pending_count: row.pending_count,
    price: row.price,
    notes: row.notes,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
    owner: {
      id: row.user_id,
      name: row.owner_name,
      avatar: row.owner_avatar,
      warning: warningOf({
        credit: row.o_credit, credit_at: row.o_credit_at, ban_count: row.o_ban_count,
        banned_until: row.o_banned_until, blacklisted_at: row.o_blacklisted_at,
      }),
    },
    vehicle: row.kind === 'driver' && row.vehicle_model
      ? { model: row.vehicle_model, color: row.vehicle_color }
      : null,
  };
}

async function loadPost(env, id) {
  const row = await env.DB.prepare(`${POST_SELECT} WHERE p.id = ?`).bind(id).first();
  if (!row) throw new HttpError(404, '帖子不存在或已删除');
  return row;
}

async function loadOwnPost(ctx, id) {
  const user = requireUser(ctx.user);
  const row = await loadPost(ctx.env, id);
  if (row.user_id !== user.id) throw new HttpError(403, '只能修改自己的帖子');
  return row;
}

function parsePostBody(body, { vehicle }) {
  const kind = body.kind;
  if (kind !== 'driver' && kind !== 'rider') throw new HttpError(400, '请选择发布类型');
  if (kind === 'driver' && !vehicle) {
    throw new HttpError(400, '以车主身份发布前，请先在「我的资料」里添加车辆信息');
  }
  const departMs = Date.parse(body.depart_at);
  if (Number.isNaN(departMs)) throw new HttpError(400, '请填写出发时间');
  if (departMs < Date.now() - 5 * 60 * 1000) throw new HttpError(400, '出发时间不能早于现在');
  if (departMs > Date.now() + 180 * 86400_000) throw new HttpError(400, '出发时间不能超过 180 天以后');
  const maxSeats = kind === 'driver' ? vehicle.seats : 8;
  const city = cityField(body.city, { required: true });
  if (!isCategory(body.category)) throw new HttpError(400, '请选择类别');
  const category = body.category;

  // Ski trips pick a resort near the city, or 'other' with a typed destination.
  let resort = null;
  let destination;
  if (category === 'ski') {
    if (body.resort === OTHER_RESORT) {
      destination = str(body.destination, '雪场名称', { max: 80, required: true });
    } else {
      const r = findResort(body.resort);
      if (!r) throw new HttpError(400, '请选择雪场');
      if (!r.drive[city]) throw new HttpError(400, '这个雪场不在所选城市的列表里');
      resort = r.code;
      destination = r.name;
    }
  } else {
    destination = str(body.destination, '目的地', { max: 80, required: true });
  }

  return {
    kind,
    city,
    category,
    resort,
    origin: str(body.origin, '出发地', { max: 80, required: true }),
    destination,
    depart_at: new Date(departMs).toISOString(),
    seats: int(body.seats, kind === 'driver' ? '空座数' : '人数', { min: 1, max: maxSeats }),
    price: str(body.price, '价格', { max: 40 }),
    notes: str(body.notes, '备注', { max: 500 }),
  };
}

const getVehicle = (env, userId) =>
  env.DB.prepare('SELECT * FROM vehicles WHERE user_id = ?').bind(userId).first();

// ---------- profile ----------

async function getMe({ env, url, user }) {
  const config = {
    devLogin: devLoginEnabled(env, url),
    googleConfigured: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    cities: CITIES,
    categories: CATEGORIES,
    resorts: RESORTS,
  };
  if (!user) return json({ user: null, vehicle: null, config });
  const vehicle = await getVehicle(env, user.id);
  const appeals = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM reports WHERE reported_id = ? AND status = 'active' AND appeal_deadline > ?",
  ).bind(user.id, nowIso()).first();
  const { anchor, ...credit } = creditState(user);
  return json({
    user: {
      id: user.id,
      email: user.email,
      avatar_url: user.avatar_url,
      display_name: user.display_name,
      city: user.city,
      phone: user.phone,
      wechat_id: user.wechat_id,
      bio: user.bio,
      qr_url: qrUrl(user),
      is_admin: isAdmin(env, url, user),
      login: String(user.google_sub).startsWith('pw:') ? 'password' : 'google',
      credit,
      open_appeals: appeals.n,
    },
    vehicle: vehicle
      ? { make_model: vehicle.make_model, color: vehicle.color, seats: vehicle.seats, plate: vehicle.plate }
      : null,
    config,
  });
}

async function updateMe({ env, request, user }) {
  requireUser(user);
  const body = await readJson(request);
  const display_name = str(body.display_name, '昵称', { max: 40, required: true });
  const city = cityField(body.city, { required: true });
  const phone = str(body.phone, '电话', { max: 30 });
  const wechat_id = str(body.wechat_id, '微信号', { max: 50 });
  const bio = str(body.bio, '简介', { max: 300 });
  if (phone && !/^[0-9+\-() ]{5,30}$/.test(phone)) throw new HttpError(400, '电话格式不对');
  await env.DB.prepare(
    'UPDATE users SET display_name = ?, city = ?, phone = ?, wechat_id = ?, bio = ?, updated_at = ? WHERE id = ?',
  ).bind(display_name, city, phone, wechat_id, bio, nowIso(), user.id).run();
  return json({ ok: true });
}

async function putVehicle({ env, request, user }) {
  requireUser(user);
  const body = await readJson(request);
  const make_model = str(body.make_model, '车型', { max: 60, required: true });
  const color = str(body.color, '颜色', { max: 20 });
  const seats = int(body.seats, '可载乘客数', { min: 1, max: 12 });
  const plate = str(body.plate, '车牌号', { max: 20, required: true });
  await env.DB.prepare(
    `INSERT INTO vehicles (user_id, make_model, color, seats, plate, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET make_model = excluded.make_model, color = excluded.color,
       seats = excluded.seats, plate = excluded.plate, updated_at = excluded.updated_at`,
  ).bind(user.id, make_model, color, seats, plate.toUpperCase(), nowIso()).run();
  return json({ ok: true });
}

async function deleteVehicle({ env, user }) {
  requireUser(user);
  const open = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND kind = 'driver' AND status = 'open' AND depart_at > ?",
  ).bind(user.id, nowIso()).first();
  if (open.n > 0) throw new HttpError(400, '你还有进行中的车主帖子，请先关闭它们再删除车辆');
  await env.DB.prepare('DELETE FROM vehicles WHERE user_id = ?').bind(user.id).run();
  return json({ ok: true });
}

async function uploadQr({ env, request, user }) {
  requireUser(user);
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!QR_TYPES.includes(type)) throw new HttpError(400, '只支持 PNG / JPG / WebP / GIF 图片');
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_QR_BYTES) throw new HttpError(413, '图片不能超过 2MB');
  const buf = await request.arrayBuffer();
  if (buf.byteLength === 0) throw new HttpError(400, '图片是空的');
  if (buf.byteLength > MAX_QR_BYTES) throw new HttpError(413, '图片不能超过 2MB');

  const key = `qr/${user.id}/${newId()}`;
  await env.UPLOADS.put(key, buf, { httpMetadata: { contentType: type } });
  await env.DB.prepare('UPDATE users SET wechat_qr_key = ?, updated_at = ? WHERE id = ?')
    .bind(key, nowIso(), user.id).run();
  if (user.wechat_qr_key) await env.UPLOADS.delete(user.wechat_qr_key);
  return json({ ok: true, qr_url: qrUrl({ id: user.id, wechat_qr_key: key }) });
}

async function deleteQr({ env, user }) {
  requireUser(user);
  if (user.wechat_qr_key) {
    await env.DB.prepare('UPDATE users SET wechat_qr_key = NULL, updated_at = ? WHERE id = ?')
      .bind(nowIso(), user.id).run();
    await env.UPLOADS.delete(user.wechat_qr_key);
  }
  return json({ ok: true });
}

async function getQr({ env, user }, targetId) {
  requireUser(user);
  if (!(await canSeeContacts(env, user.id, targetId))) throw new HttpError(403, '对方确认后才能查看联系方式');
  const target = await env.DB.prepare('SELECT wechat_qr_key FROM users WHERE id = ?').bind(targetId).first();
  if (!target?.wechat_qr_key) throw new HttpError(404, '没有二维码');
  const obj = await env.UPLOADS.get(target.wechat_qr_key);
  if (!obj) throw new HttpError(404, '没有二维码');
  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType || 'application/octet-stream',
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
}

// ---------- posts ----------

async function listPosts({ env, url }) {
  const q = url.searchParams;
  const where = [
    "p.status = 'open'", 'p.depart_at >= ?',
    // Banned / blacklisted users' posts are hidden while they're restricted.
    'u.blacklisted_at IS NULL', '(u.banned_until IS NULL OR u.banned_until <= ?)',
  ];
  const binds = [new Date(Date.now() - LIST_GRACE_MS).toISOString(), nowIso()];

  const kind = q.get('kind');
  if (kind === 'driver' || kind === 'rider') { where.push('p.kind = ?'); binds.push(kind); }

  const city = q.get('city');
  if (city && isCity(city)) { where.push('p.city = ?'); binds.push(city); }

  const category = q.get('category');
  if (category && isCategory(category)) { where.push('p.category = ?'); binds.push(category); }

  const resort = q.get('resort');
  if (resort === OTHER_RESORT) where.push('p.resort IS NULL');
  else if (resort && findResort(resort)) { where.push('p.resort = ?'); binds.push(resort); }

  // Date filter: client sends the local day as an ISO range.
  const after = Date.parse(q.get('after') || '');
  const before = Date.parse(q.get('before') || '');
  if (!Number.isNaN(after)) { where.push('p.depart_at >= ?'); binds.push(new Date(after).toISOString()); }
  if (!Number.isNaN(before)) { where.push('p.depart_at < ?'); binds.push(new Date(before).toISOString()); }

  for (const [param, col] of [['from', 'p.origin'], ['to', 'p.destination']]) {
    const v = (q.get(param) || '').trim().slice(0, 40);
    if (v) { where.push(`${col} LIKE ? ESCAPE '\\'`); binds.push(`%${v.replace(/[\\%_]/g, '\\$&')}%`); }
  }

  const { results } = await env.DB.prepare(
    `${POST_SELECT} WHERE ${where.join(' AND ')} ORDER BY p.depart_at ASC LIMIT 100`,
  ).bind(...binds).all();
  return json({ posts: results.map(shapePost) });
}

async function getPost({ env, user }, id) {
  const row = await loadPost(env, id);
  const post = shapePost(row);
  const out = { post, viewer: null };
  if (!user) return json(out);

  const isOwner = row.user_id === user.id;
  out.viewer = { is_owner: isOwner };

  if (isOwner) {
    const { results } = await env.DB.prepare(
      `SELECT r.*, u.display_name, u.avatar_url, u.phone, u.wechat_id, u.wechat_qr_key, u.bio,
              u.credit, u.credit_at, u.ban_count, u.banned_until, u.blacklisted_at,
              v.make_model, v.color, v.plate
       FROM requests r JOIN users u ON u.id = r.user_id
       LEFT JOIN vehicles v ON v.user_id = r.user_id
       WHERE r.post_id = ? AND r.status != 'cancelled'
       ORDER BY r.created_at ASC`,
    ).bind(id).all();
    out.requests = results.map((r) => ({
      id: r.id,
      seats: r.seats,
      message: r.message,
      status: r.status,
      created_at: r.created_at,
      user: { id: r.user_id, name: r.display_name, avatar: r.avatar_url, bio: r.bio, warning: warningOf(r) },
      // On a rider post the requester is a driver offering a ride: show their car.
      vehicle: row.kind === 'rider' && r.make_model
        ? { model: r.make_model, color: r.color, plate: r.status === 'accepted' ? r.plate : null }
        : null,
      contact: r.status === 'accepted' ? contactOf({ ...r, id: r.user_id }) : null,
    }));
  } else {
    const mine = await env.DB.prepare('SELECT * FROM requests WHERE post_id = ? AND user_id = ?')
      .bind(id, user.id).first();
    out.my_request = mine
      ? { id: mine.id, seats: mine.seats, message: mine.message, status: mine.status }
      : null;
    if (mine?.status === 'accepted') {
      const owner = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(row.user_id).first();
      out.owner_contact = contactOf(owner);
      if (row.kind === 'driver') {
        const v = await getVehicle(env, row.user_id);
        if (v) post.vehicle = { model: v.make_model, color: v.color, plate: v.plate };
      }
    }
    out.viewer.has_vehicle = !!(await getVehicle(env, user.id));
  }
  return json(out);
}

async function createPost({ env, request, user }) {
  requireUser(user);
  requireActive(user);
  requireContact(user);
  const body = await readJson(request);
  const data = parsePostBody(body, { vehicle: await getVehicle(env, user.id) });
  const id = newId();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO posts (id, user_id, kind, city, category, resort, origin, destination, depart_at, seats, price, notes, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).bind(id, user.id, data.kind, data.city, data.category, data.resort, data.origin, data.destination, data.depart_at,
    data.seats, data.price, data.notes, now, now).run();
  return json({ id }, 201);
}

async function updatePost(ctx, id) {
  const row = await loadOwnPost(ctx, id);
  requireActive(ctx.user);
  const body = await readJson(ctx.request);
  const data = parsePostBody({ ...body, kind: row.kind }, { vehicle: await getVehicle(ctx.env, ctx.user.id) });
  if (row.kind === 'driver' && data.seats < row.accepted_seats) {
    throw new HttpError(400, `已经确认了 ${row.accepted_seats} 位乘客，空座数不能少于这个数`);
  }
  await ctx.env.DB.prepare(
    `UPDATE posts SET city = ?, category = ?, resort = ?, origin = ?, destination = ?, depart_at = ?, seats = ?,
       price = ?, notes = ?, updated_at = ?
     WHERE id = ?`,
  ).bind(data.city, data.category, data.resort, data.origin, data.destination, data.depart_at, data.seats, data.price, data.notes, nowIso(), id).run();
  return json({ ok: true });
}

async function setPostStatus(ctx, id) {
  const row = await loadOwnPost(ctx, id);
  const { status } = await readJson(ctx.request);
  if (status !== 'open' && status !== 'closed') throw new HttpError(400, '状态不对');
  if (status === 'open') requireActive(ctx.user);
  if (status === 'open' && Date.parse(row.depart_at) < Date.now()) {
    throw new HttpError(400, '出发时间已经过了，请先编辑时间，或者用「再发一次」');
  }
  await ctx.env.DB.prepare('UPDATE posts SET status = ?, updated_at = ? WHERE id = ?')
    .bind(status, nowIso(), id).run();
  return json({ ok: true });
}

async function deletePost(ctx, id) {
  const row = await loadOwnPost(ctx, id);
  // Keep confirmed rides around while the other side can still report a no-show.
  if (Date.parse(row.depart_at) + REPORT_AFTER_MS > Date.now()) {
    const confirmed = await ctx.env.DB.prepare(
      'SELECT 1 FROM requests WHERE post_id = ? AND accepted_at IS NOT NULL LIMIT 1',
    ).bind(id).first();
    if (confirmed) throw new HttpError(400, '这个行程有确认过的同行人，出发 3 天内不能删除，可以先关闭帖子');
  }
  await ctx.env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

async function myPosts({ env, user }) {
  requireUser(user);
  const { results } = await env.DB.prepare(
    `${POST_SELECT} WHERE p.user_id = ? ORDER BY p.depart_at DESC LIMIT 200`,
  ).bind(user.id).all();
  return json({ posts: results.map(shapePost) });
}

// ---------- requests ----------

async function createRequest({ env, request, user }, postId) {
  requireUser(user);
  requireActive(user);
  requireContact(user);
  const row = await loadPost(env, postId);
  if (row.user_id === user.id) throw new HttpError(400, '不能申请自己的帖子');
  if (row.status !== 'open' || Date.parse(row.depart_at) < Date.now()) {
    throw new HttpError(400, '这个帖子已经关闭或过期了');
  }
  if (row.kind === 'rider' && !(await getVehicle(env, user.id))) {
    throw new HttpError(400, '要载人的话，请先在「我的资料」里添加车辆信息');
  }
  const body = await readJson(request);
  const seats = row.kind === 'driver'
    ? int(body.seats ?? 1, '人数', { min: 1, max: Math.max(1, row.seats - row.accepted_seats) })
    : 1;
  if (row.kind === 'driver' && row.seats - row.accepted_seats < 1) throw new HttpError(400, '已经满座了');
  const message = str(body.message, '留言', { max: 300 });
  const now = nowIso();

  const existing = await env.DB.prepare('SELECT * FROM requests WHERE post_id = ? AND user_id = ?')
    .bind(postId, user.id).first();
  if (existing) {
    if (existing.status === 'pending' || existing.status === 'accepted') throw new HttpError(409, '你已经申请过了');
    if (existing.status === 'declined') throw new HttpError(409, '对方已经婉拒了你的申请');
    await env.DB.prepare(
      "UPDATE requests SET status = 'pending', seats = ?, message = ?, updated_at = ? WHERE id = ?",
    ).bind(seats, message, now, existing.id).run();
    return json({ id: existing.id });
  }
  const id = newId();
  await env.DB.prepare(
    `INSERT INTO requests (id, post_id, user_id, seats, message, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
  ).bind(id, postId, user.id, seats, message, now, now).run();
  return json({ id }, 201);
}

async function requestAction({ env, user }, id, action) {
  requireUser(user);
  const r = await env.DB.prepare('SELECT * FROM requests WHERE id = ?').bind(id).first();
  if (!r) throw new HttpError(404, '申请不存在');
  const post = await loadPost(env, r.post_id);
  const isOwner = post.user_id === user.id;
  let next;

  if (action === 'accept') {
    if (!isOwner) throw new HttpError(403, '只有发帖人可以操作');
    requireActive(user);
    if (r.status !== 'pending') throw new HttpError(400, '这条申请已经处理过了');
    if (post.kind === 'driver' && post.seats - post.accepted_seats < r.seats) {
      throw new HttpError(400, '剩余座位不够了');
    }
    next = 'accepted';
  } else if (action === 'decline') {
    if (!isOwner) throw new HttpError(403, '只有发帖人可以操作');
    if (r.status !== 'pending' && r.status !== 'accepted') throw new HttpError(400, '这条申请已经处理过了');
    next = 'declined';
  } else if (action === 'cancel') {
    if (r.user_id !== user.id) throw new HttpError(403, '只能取消自己的申请');
    if (r.status !== 'pending' && r.status !== 'accepted') throw new HttpError(400, '这条申请已经结束了');
    next = 'cancelled';
  } else {
    throw new HttpError(404, '接口不存在');
  }
  const now = nowIso();
  await env.DB.prepare(
    'UPDATE requests SET status = ?, updated_at = ?, accepted_at = CASE WHEN ? = \'accepted\' THEN ? ELSE accepted_at END WHERE id = ?',
  ).bind(next, now, next, now, id).run();
  return json({ ok: true, status: next });
}

async function myRequests({ env, user }) {
  requireUser(user);
  const { results } = await env.DB.prepare(
    `SELECT r.id AS request_id, r.seats AS request_seats, r.message AS request_message,
            r.status AS request_status, r.updated_at AS request_updated_at,
            o.phone AS o_phone, o.wechat_id AS o_wechat_id, o.wechat_qr_key AS o_qr, ps.*
     FROM requests r
     JOIN (${POST_SELECT}) ps ON ps.id = r.post_id
     JOIN users o ON o.id = ps.user_id
     WHERE r.user_id = ? AND r.status != 'cancelled'
     ORDER BY ps.depart_at DESC LIMIT 200`,
  ).bind(user.id).all();
  return json({
    requests: results.map((r) => ({
      id: r.request_id,
      seats: r.request_seats,
      message: r.request_message,
      status: r.request_status,
      post: shapePost(r),
      owner_contact: r.request_status === 'accepted'
        ? contactOf({ id: r.user_id, phone: r.o_phone, wechat_id: r.o_wechat_id, wechat_qr_key: r.o_qr })
        : null,
    })),
  });
}

// ---------- trips ----------

/**
 * A user's trips:
 *  - every driver post they published (they're driving, with or without passengers yet);
 *  - any post where a ride between them and the other side was confirmed (accepted request):
 *    a rider accepted onto a driver post, or a driver whose offer on a rider post was accepted.
 * Contact info is shown only for the people you're confirmed with.
 */
async function myTrips({ env, user }) {
  requireUser(user);
  const me = user.id;
  const [posts, accepted, owners] = await env.DB.batch([
    env.DB.prepare(
      `${POST_SELECT}
       WHERE (p.user_id = ?1 AND p.kind = 'driver')
          OR (p.user_id = ?1 AND p.kind = 'rider'
              AND EXISTS (SELECT 1 FROM requests r WHERE r.post_id = p.id AND r.status = 'accepted'))
          OR p.id IN (SELECT post_id FROM requests WHERE user_id = ?1 AND status = 'accepted')
       ORDER BY p.depart_at DESC LIMIT 300`,
    ).bind(me),
    // Everyone confirmed on those posts, with their contact and car.
    env.DB.prepare(
      `SELECT r.id AS request_id, r.post_id, r.user_id, r.seats, u.display_name, u.avatar_url, u.phone, u.wechat_id, u.wechat_qr_key,
              u.credit, u.credit_at, u.ban_count, u.banned_until, u.blacklisted_at,
              v.make_model, v.color, v.plate
       FROM requests r JOIN users u ON u.id = r.user_id
       LEFT JOIN vehicles v ON v.user_id = r.user_id
       WHERE r.status = 'accepted' AND r.post_id IN (
         SELECT id FROM posts WHERE user_id = ?1
         UNION SELECT post_id FROM requests WHERE user_id = ?1 AND status = 'accepted')`,
    ).bind(me),
    // Owners of posts I was confirmed on.
    env.DB.prepare(
      `SELECT u.id, u.display_name, u.avatar_url, u.phone, u.wechat_id, u.wechat_qr_key,
              u.credit, u.credit_at, u.ban_count, u.banned_until, u.blacklisted_at,
              v.make_model, v.color, v.plate
       FROM users u LEFT JOIN vehicles v ON v.user_id = u.id
       WHERE u.id IN (SELECT p.user_id FROM posts p JOIN requests r ON r.post_id = p.id
                      WHERE r.user_id = ?1 AND r.status = 'accepted')`,
    ).bind(me),
  ]);

  const byPost = {};
  for (const a of accepted.results) (byPost[a.post_id] ||= []).push(a);
  const ownerById = Object.fromEntries(owners.results.map((o) => [o.id, o]));

  const person = (u, id, role, { seats, withCar, requestId } = {}) => ({
    id,
    role,
    request_id: requestId ?? u.request_id ?? null,
    warning: warningOf(u),
    name: u.display_name,
    avatar: u.avatar_url,
    seats: seats ?? null,
    contact: contactOf({ ...u, id }),
    vehicle: withCar && u.make_model ? { model: u.make_model, color: u.color, plate: u.plate } : null,
  });

  const trips = posts.results.map((row) => {
    const post = shapePost(row);
    const confirmed = byPost[row.id] || [];
    const isOwner = row.user_id === me;
    let role;
    let companions;
    let seats = null;
    let otherPassengers = 0;

    if (isOwner && row.kind === 'driver') {
      role = 'driver';
      companions = confirmed.map((a) => person(a, a.user_id, 'passenger', { seats: a.seats }));
    } else if (isOwner) {
      // My rider post: the confirmed driver(s) are taking me.
      role = 'rider';
      seats = row.seats;
      companions = confirmed.map((a) => person(a, a.user_id, 'driver', { withCar: true }));
    } else {
      const owner = ownerById[row.user_id];
      const mine = confirmed.find((a) => a.user_id === me);
      if (row.kind === 'driver') {
        // I'm a confirmed passenger; other passengers are counted, not listed.
        role = 'rider';
        seats = mine?.seats ?? 1;
        otherPassengers = confirmed.filter((a) => a.user_id !== me).reduce((s, a) => s + a.seats, 0);
        companions = owner ? [person(owner, row.user_id, 'driver', { withCar: true, requestId: mine?.request_id })] : [];
      } else {
        // I'm the confirmed driver for someone's rider post.
        role = 'driver';
        companions = owner ? [person(owner, row.user_id, 'passenger', { seats: row.seats, requestId: mine?.request_id })] : [];
      }
    }
    return {
      post,
      role,
      is_owner: isOwner,
      seats,
      other_passengers: otherPassengers,
      companions,
      past: Date.parse(row.depart_at) < Date.now(),
    };
  });
  return json({ trips });
}

// ---------- credit & reports ----------

const EVIDENCE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

async function readForm(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_EVIDENCE * MAX_EVIDENCE_BYTES + 100_000) throw new HttpError(413, '图片太大了');
  try {
    return await request.formData();
  } catch {
    throw new HttpError(400, '提交的内容格式不对');
  }
}

/** Screenshots from a form: 1 to MAX_EVIDENCE images. */
function evidenceFiles(form) {
  const files = form.getAll('evidence').filter((f) => typeof f === 'object' && f && f.size > 0);
  if (!files.length) throw new HttpError(400, '请至少上传一张截图作为证据（短信、微信聊天记录等）');
  if (files.length > MAX_EVIDENCE) throw new HttpError(400, `最多上传 ${MAX_EVIDENCE} 张截图`);
  for (const f of files) {
    if (!EVIDENCE_TYPES.includes(String(f.type).toLowerCase())) throw new HttpError(400, '截图只支持 PNG / JPG / WebP / GIF');
    if (f.size > MAX_EVIDENCE_BYTES) throw new HttpError(413, '每张截图不能超过 5MB');
  }
  return files;
}

async function putEvidence(env, reportId, prefix, files) {
  const keys = [];
  for (let i = 0; i < files.length; i++) {
    const key = `evidence/${reportId}/${prefix}${i}-${newId().slice(0, 8)}`;
    await env.UPLOADS.put(key, await files[i].arrayBuffer(), { httpMetadata: { contentType: files[i].type } });
    keys.push(key);
  }
  return keys;
}

const parseKeys = (s) => { try { return JSON.parse(s || '[]'); } catch { return []; } };

function shapeReport(r, viewerId) {
  const now = Date.now();
  const files = (kind, keys) => keys.map((_, i) => `/api/reports/${r.id}/files/${kind}/${i}`);
  return {
    id: r.id,
    status: r.status,
    effect: r.effect,
    reason: r.reason,
    created_at: r.created_at,
    appeal_deadline: r.appeal_deadline,
    can_appeal: r.reported_id === viewerId && r.status === 'active' && Date.parse(r.appeal_deadline) > now,
    appeal_reason: r.appeal_reason,
    appealed_at: r.appealed_at,
    trip: r.trip ? JSON.parse(r.trip) : null,
    evidence: files('report', parseKeys(r.evidence)),
    appeal_evidence: files('appeal', parseKeys(r.appeal_evidence)),
    reporter: { id: r.reporter_id, name: r.reporter_name ?? null },
    reported: { id: r.reported_id, name: r.reported_name ?? null },
  };
}

const REPORT_SELECT = `
  SELECT x.*, a.display_name AS reporter_name, b.display_name AS reported_name
  FROM reports x
  LEFT JOIN users a ON a.id = x.reporter_id
  LEFT JOIN users b ON b.id = x.reported_id`;

async function myCredit({ env, user }) {
  requireUser(user);
  const now = nowIso();
  const since = new Date(Date.now() - REPORT_AFTER_MS).toISOString();
  const [against, filed, reportable, upcoming] = await env.DB.batch([
    env.DB.prepare(`${REPORT_SELECT} WHERE x.reported_id = ? ORDER BY x.created_at DESC LIMIT 100`).bind(user.id),
    env.DB.prepare(`${REPORT_SELECT} WHERE x.reporter_id = ? ORDER BY x.created_at DESC LIMIT 100`).bind(user.id),
    // Confirmed rides (even if later cancelled) that I can still report.
    env.DB.prepare(
      `SELECT r.id AS request_id, r.status, r.user_id AS requester_id, p.id AS post_id, p.user_id AS owner_id,
              p.kind, p.city, p.origin, p.destination, p.resort, p.depart_at,
              ru.display_name AS requester_name, ru.avatar_url AS requester_avatar,
              ou.display_name AS owner_name, ou.avatar_url AS owner_avatar
       FROM requests r JOIN posts p ON p.id = r.post_id
       JOIN users ru ON ru.id = r.user_id JOIN users ou ON ou.id = p.user_id
       WHERE r.accepted_at IS NOT NULL AND (r.user_id = ?1 OR p.user_id = ?1) AND p.depart_at > ?2 AND p.depart_at <= ?3
         AND NOT EXISTS (SELECT 1 FROM reports x WHERE x.request_id = r.id AND x.reporter_id = ?1)
       ORDER BY p.depart_at DESC LIMIT 100`,
    ).bind(user.id, since, now),
    // Confirmed rides that haven't departed yet: reportable once they do.
    env.DB.prepare(
      `SELECT COUNT(*) AS n FROM requests r JOIN posts p ON p.id = r.post_id
       WHERE r.accepted_at IS NOT NULL AND (r.user_id = ?1 OR p.user_id = ?1) AND p.depart_at > ?2`,
    ).bind(user.id, now),
  ]);
  const { anchor, ...credit } = creditState(user);
  return json({
    credit,
    upcoming_confirmed: upcoming.results[0].n,
    against: against.results.map((r) => shapeReport(r, user.id)),
    filed: filed.results.map((r) => shapeReport(r, user.id)),
    reportable: reportable.results.map((r) => {
      const iOwn = r.owner_id === user.id;
      // The other side's role on this ride.
      const otherIsDriver = iOwn ? r.kind === 'rider' : r.kind === 'driver';
      return {
        request_id: r.request_id,
        status: r.status,
        post: {
          id: r.post_id, kind: r.kind, city: r.city, origin: r.origin, destination: r.destination,
          resort: r.resort, depart_at: r.depart_at,
        },
        other: {
          id: iOwn ? r.requester_id : r.owner_id,
          name: iOwn ? r.requester_name : r.owner_name,
          avatar: iOwn ? r.requester_avatar : r.owner_avatar,
          role: otherIsDriver ? 'driver' : 'passenger',
        },
      };
    }),
  });
}

async function createReport({ env, request, user }) {
  requireUser(user);
  const form = await readForm(request);
  const requestId = String(form.get('request_id') || '');
  const reason = str(form.get('reason'), '违约经过', { max: 500, required: true });
  const files = evidenceFiles(form);

  const r = await env.DB.prepare(
    `SELECT r.*, p.user_id AS owner_id, p.kind, p.city, p.origin, p.destination, p.resort, p.depart_at
     FROM requests r JOIN posts p ON p.id = r.post_id WHERE r.id = ?`,
  ).bind(requestId).first();
  if (!r || !r.accepted_at) throw new HttpError(404, '没有找到这次确认过的拼车');
  const iOwn = r.owner_id === user.id;
  if (!iOwn && r.user_id !== user.id) throw new HttpError(403, '只能举报和你确认过拼车的人');
  if (Date.parse(r.depart_at) > Date.now()) throw new HttpError(400, '行程还没到出发时间，出发时间过了之后才能举报');
  if (Date.parse(r.depart_at) + REPORT_AFTER_MS < Date.now()) throw new HttpError(400, '已经超过举报期限（出发后 3 天内）');
  const reportedId = iOwn ? r.user_id : r.owner_id;
  const dup = await env.DB.prepare('SELECT 1 FROM reports WHERE request_id = ? AND reporter_id = ?')
    .bind(requestId, user.id).first();
  if (dup) throw new HttpError(409, '这次拼车你已经举报过了');

  const id = newId();
  const keys = await putEvidence(env, id, 'r', files);
  const { effect, stmt } = await deductCredit(env, reportedId);
  const now = Date.now();
  const trip = {
    post_id: r.post_id, kind: r.kind, city: r.city, origin: r.origin,
    destination: r.resort ? (findResort(r.resort)?.name ?? r.destination) : r.destination,
    depart_at: r.depart_at,
  };
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO reports (id, request_id, post_id, reporter_id, reported_id, reason, evidence, status, effect,
           appeal_deadline, trip, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
      ).bind(id, requestId, r.post_id, user.id, reportedId, reason, JSON.stringify(keys), effect,
        new Date(now + APPEAL_MS).toISOString(), JSON.stringify(trip), new Date(now).toISOString()),
      ...(stmt ? [stmt] : []),
    ]);
  } catch (err) {
    await env.UPLOADS.delete(keys);
    if (String(err).includes('UNIQUE')) throw new HttpError(409, '这次拼车你已经举报过了');
    throw err;
  }
  return json({ id, effect }, 201);
}

async function appealReport({ env, request, user }, id) {
  requireUser(user);
  const rep = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
  if (!rep || rep.reported_id !== user.id) throw new HttpError(404, '举报不存在');
  if (rep.status !== 'active') throw new HttpError(400, '这条举报已经申诉过了');
  if (Date.parse(rep.appeal_deadline) < Date.now()) throw new HttpError(400, '申诉期（2 天）已经过了');
  const form = await readForm(request);
  const reason = str(form.get('reason'), '申诉理由', { max: 500, required: true });
  const files = evidenceFiles(form);
  const keys = await putEvidence(env, id, 'a', files);
  const stmt = await restoreCredit(env, user.id, rep.effect);
  const [upd] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE reports SET status = 'appealed', appeal_reason = ?, appeal_evidence = ?, appealed_at = ?
       WHERE id = ? AND status = 'active'`,
    ).bind(reason, JSON.stringify(keys), nowIso(), id),
    ...(stmt ? [stmt] : []),
  ]);
  if (!upd.meta?.changes) throw new HttpError(409, '这条举报已经申诉过了');
  return json({ ok: true });
}

async function reportFile({ env, url, user }, id, kind, i) {
  requireUser(user);
  const rep = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first();
  if (!rep) throw new HttpError(404, '文件不存在');
  const allowed = rep.reporter_id === user.id || rep.reported_id === user.id || isAdmin(env, url, user);
  if (!allowed) throw new HttpError(404, '文件不存在');
  const keys = parseKeys(kind === 'appeal' ? rep.appeal_evidence : kind === 'report' ? rep.evidence : null);
  const key = keys[Number(i)];
  if (!key) throw new HttpError(404, '文件不存在');
  const obj = await env.UPLOADS.get(key);
  if (!obj) throw new HttpError(404, '文件不存在');
  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType || 'application/octet-stream',
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
}
