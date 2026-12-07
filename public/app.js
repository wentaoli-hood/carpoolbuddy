// CarpoolBuddy front end: a small hash-routed single page app, no build step.

const app = document.getElementById('app');
const nav = document.getElementById('nav');
const state = { me: null, vehicle: null, config: {} };

// ---------- utilities ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, { method = 'GET', body, raw, form } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (form) {
    opts.body = form; // the browser sets the multipart content-type
  } else if (raw) {
    opts.body = raw;
    opts.headers['content-type'] = raw.type;
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['content-type'] = 'application/json';
  }
  const res = await fetch(`/api${path}`, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `请求失败（${res.status}）`);
    err.status = res.status;
    throw err;
  }
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast${isError ? ' error' : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 4500 : 2500);
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
function fmtTime(iso) {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const same = (a, b) => a.toDateString() === b.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  let day = `${d.getMonth() + 1}月${d.getDate()}日 周${WEEK[d.getDay()]}`;
  if (same(d, today)) day = `今天 ${day}`;
  else if (same(d, tomorrow)) day = `明天 ${day}`;
  if (d.getFullYear() !== today.getFullYear()) day = `${d.getFullYear()}年${day}`;
  return `${day} ${hm}`;
}

/** ISO -> value for <input type="datetime-local"> in local time. */
function toLocalInput(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const isPast = (iso) => new Date(iso).getTime() < Date.now();

function avatar(src, name, cls = '') {
  if (src) return `<img class="avatar ${cls}" src="${esc(src)}" alt="" referrerpolicy="no-referrer">`;
  return `<span class="avatar ${cls}">${esc((name || '?').slice(0, 1).toUpperCase())}</span>`;
}

const kindBadge = (kind) => (kind === 'driver'
  ? '<span class="badge driver">🚗 车主 · 找乘客</span>'
  : '<span class="badge rider">🙋 乘客 · 找车</span>');

function seatsText(p) {
  if (p.kind === 'driver') return p.seats_left > 0 ? `剩 ${p.seats_left} 座（共 ${p.seats}）` : '已满座';
  return `${p.seats} 人`;
}

function postStatusBadge(p) {
  if (p.status === 'closed') return '<span class="badge gray">已关闭</span>';
  if (isPast(p.depart_at)) return '<span class="badge gray">已过期</span>';
  if (p.kind === 'driver' && p.seats_left === 0) return '<span class="badge warn">已满座</span>';
  return '<span class="badge ok">进行中</span>';
}

const REQ_STATUS = {
  pending: '<span class="badge warn">等待确认</span>',
  accepted: '<span class="badge ok">已确认</span>',
  declined: '<span class="badge bad">已婉拒</span>',
  cancelled: '<span class="badge gray">已取消</span>',
};

function contactBlock(c, title = '联系方式') {
  if (!c) return '';
  const parts = [];
  if (c.phone) parts.push(`<div>📞 电话：<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></div>`);
  if (c.wechat_id) {
    parts.push(`<div>💬 微信：<strong>${esc(c.wechat_id)}</strong>
      <button class="btn sm" data-copy="${esc(c.wechat_id)}">复制</button></div>`);
  }
  if (c.qr_url) parts.push(`<div><img class="qr" src="${esc(c.qr_url)}" alt="微信二维码"></div>`);
  if (!parts.length) parts.push('<div class="muted">对方还没填写联系方式</div>');
  return `<div class="contact"><strong>${esc(title)}</strong>${parts.join('')}</div>`;
}

// ---------- credit ----------

const WARN_TEXT = '⚠️ 该用户有多次违约记录，拼车前请多确认';
const REPORT_WINDOW_MS = 3 * 86400_000;

/** Small warning icon next to a low-credit user's name; hover, focus or tap shows why. */
function warnFlag(flag) {
  if (!flag) return '';
  return `<span class="warn-flag" tabindex="0" role="img" aria-label="${WARN_TEXT}" data-tip="${WARN_TEXT}">⚠️</span>`;
}

function creditDots(c) {
  return `<span class="dots" aria-label="信誉分 ${c.credit}/${c.max}">${'●'.repeat(c.credit)}<span class="off">${'●'.repeat(c.max - c.credit)}</span></span>`;
}

function creditBadge(c) {
  if (c.blacklisted) return '<span class="badge bad">黑名单</span>';
  if (c.banned_until) return `<span class="badge bad">限制使用至 ${esc(fmtTime(c.banned_until))}</span>`;
  if (c.credit <= 1) return '<span class="badge warn">信誉偏低</span>';
  return '<span class="badge ok">正常</span>';
}

const isRestricted = () => !!state.me?.credit?.restricted;

function restrictedNotice() {
  const c = state.me.credit;
  return c.blacklisted
    ? '<div class="notice bad">⛔ 你的账号因多次违约已被拉入黑名单，只能浏览，不能发帖或拼车。<a href="#/credit">查看详情</a></div>'
    : `<div class="notice bad">⛔ 你的信誉分已扣完，${esc(fmtTime(c.banned_until))} 前只能浏览，不能发帖或拼车。<a href="#/credit">查看详情</a></div>`;
}

/** Site-wide banner: restricted account, or reports waiting for an appeal. */
function renderBanner() {
  const el = document.getElementById('banner');
  if (!el) return;
  let html = '';
  if (state.me && isRestricted()) html = restrictedNotice();
  else if (state.me?.open_appeals) {
    html = `<div class="notice">⚠️ 你被举报违约 ${state.me.open_appeals} 次，信誉分已扣除。举报后 2 天内可以上传截图申诉，申诉后马上恢复。<a href="#/credit">去申诉 →</a></div>`;
  }
  el.innerHTML = html;
  el.hidden = !html;
}

// ---------- cities ----------

const CITY_KEY = 'cb_city';
const cities = () => state.config.cities || [];
const cityName = (code) => cities().find((c) => c.code === code)?.name || '';

function cityOptions(selected, placeholder) {
  return (placeholder !== undefined ? `<option value="">${esc(placeholder)}</option>` : '')
    + cities().map((c) => `<option value="${c.code}" ${c.code === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

/** City shown on the home page: URL > last choice on this device > profile city > all. */
function currentCity(query) {
  if (query.has('city')) return query.get('city');
  try {
    const saved = localStorage.getItem(CITY_KEY);
    if (saved !== null) return saved;
  } catch { /* storage unavailable */ }
  return state.me?.city || '';
}

function rememberCity(code) {
  try { localStorage.setItem(CITY_KEY, code); } catch { /* storage unavailable */ }
}

const cityTag = (code) => (code ? `<span>📍 ${esc(cityName(code))}</span>` : '');

// ---------- categories & resorts ----------

const OTHER_RESORT = 'other';
const categories = () => state.config.categories || [];
const category = (code) => categories().find((c) => c.code === code);
const resortByCode = (code) => (state.config.resorts || []).find((r) => r.code === code);
const resortName = (r) => (r.zh ? `${r.name} ${r.zh}` : r.name);

function driveText(min) {
  if (min < 60) return `约 ${min} 分钟`;
  const h = Math.round((min / 60) * 2) / 2;
  return `约 ${h} 小时`;
}

/** Resorts near a city, nearest first. */
function resortsFor(city) {
  return (state.config.resorts || [])
    .filter((r) => r.drive[city])
    .sort((a, b) => a.drive[city] - b.drive[city]);
}

function resortOptions(city, selected, { placeholder, withOther }) {
  const list = city ? resortsFor(city) : [];
  return (placeholder !== undefined ? `<option value="">${esc(placeholder)}</option>` : '')
    + list.map((r) => `<option value="${r.code}" ${r.code === selected ? 'selected' : ''}>${esc(resortName(r))} · ${driveText(r.drive[city])}</option>`).join('')
    + (withOther ? `<option value="${OTHER_RESORT}" ${selected === OTHER_RESORT ? 'selected' : ''}>其他雪场（手动填写）</option>` : '');
}

/** Destination label for a post: the resort's full name if it has one. */
function destText(p) {
  const r = p.resort && resortByCode(p.resort);
  return r ? resortName(r) : p.destination;
}

function categoryBadge(p) {
  const c = category(p.category);
  return c ? `<span class="badge gray">${c.icon} ${esc(c.name)}</span>` : '';
}

function profileComplete() {
  return !!(state.me && (state.me.phone || state.me.wechat_id));
}

function loginUrl() {
  return '/auth/google';
}

// ---------- session & nav ----------

async function loadMe() {
  const data = await api('/me');
  state.me = data.user;
  state.vehicle = data.vehicle;
  state.config = data.config || {};
}

function renderNav(path) {
  renderBanner();
  const link = (href, label, match) =>
    `<a href="${href}" class="${match ? 'active' : ''}">${label}</a>`;
  if (!state.me) {
    nav.innerHTML = link('#/', '找车 / 找人', path === '/')
      + link('#/login', '登录', path === '/login');
    return;
  }
  nav.innerHTML = link('#/', '找车 / 找人', path === '/')
    + link('#/new', '发布', path === '/new')
    + link('#/trips', '我的行程', path === '/trips')
    + link('#/mine', '我的帖子', path === '/mine')
    + (state.me.is_admin ? link('#/admin', '管理', path.startsWith('/admin')) : '')
    + `<a href="#/me" class="${path === '/me' ? 'active' : ''}" title="我的资料">${avatar(state.me.avatar_url, state.me.display_name)}</a>`;
}

// ---------- router ----------

function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?');
  return { path: path || '/', query: new URLSearchParams(qs || '') };
}

let renderSeq = 0;
async function router() {
  const seq = ++renderSeq;
  const { path, query } = parseHash();
  renderNav(path);
  const routes = [
    [/^\/$/, () => homePage(query)],
    [/^\/login$/, () => loginPage(query)],
    [/^\/credit$/, () => creditPage(query)],
    [/^\/post\/([\w-]+)$/, (m) => postPage(m[1])],
    [/^\/new$/, () => formPage({ query })],
    [/^\/edit\/([\w-]+)$/, (m) => formPage({ editId: m[1] })],
    [/^\/me$/, () => profilePage(query)],
    [/^\/mine$/, () => minePage(query)],
    [/^\/trips$/, () => tripsPage(query)],
    [/^\/admin$/, () => adminPage(query)],
    [/^\/admin\/user\/([\w-]+)$/, (m) => adminUserPage(m[1])],
  ];
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    app.innerHTML = '<div class="empty">加载中…</div>';
    try {
      const html = await fn(m);
      if (seq !== renderSeq) return; // a newer navigation happened
      if (typeof html === 'string') app.innerHTML = html;
      window.scrollTo(0, 0);
    } catch (err) {
      if (seq !== renderSeq) return;
      if (err.status === 401) { location.hash = '#/login'; return; }
      app.innerHTML = `<div class="card empty">😕 ${esc(err.message)}<br><br><a href="#/">回首页</a></div>`;
    }
    return;
  }
  app.innerHTML = '<div class="card empty">页面不存在。<a href="#/">回首页</a></div>';
}

function requireLogin() {
  if (!state.me) {
    location.hash = '#/login';
    const e = new Error('请先登录'); e.status = 401; throw e;
  }
}

// Global click handling for copy buttons and data-action buttons.
document.addEventListener('click', async (e) => {
  const flag = e.target.closest('.warn-flag');
  document.querySelectorAll('.warn-flag.open').forEach((f) => { if (f !== flag) f.classList.remove('open'); });
  if (flag) {
    e.preventDefault(); // flags sit inside post-card links
    flag.classList.toggle('open');
    return;
  }
  const copy = e.target.closest('[data-copy]');
  if (copy) {
    try { await navigator.clipboard.writeText(copy.dataset.copy); toast('已复制'); }
    catch { toast('复制失败，请手动选择', true); }
  }
});

// ---------- pages ----------

async function homePage(query) {
  const kind = query.get('kind') || '';
  const from = query.get('from') || '';
  const to = query.get('to') || '';
  const date = query.get('date') || '';
  const city = currentCity(query);
  if (query.has('city')) rememberCity(city);
  const cat = query.get('category') || '';
  // A resort filter only makes sense within its city.
  const resort = city && query.get('resort') ? query.get('resort') : '';
  const params = new URLSearchParams();
  if (kind) params.set('kind', kind);
  if (city) params.set('city', city);
  if (cat) params.set('category', cat);
  if (resort) params.set('resort', resort);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (date) {
    const start = new Date(`${date}T00:00`);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    params.set('after', start.toISOString());
    params.set('before', end.toISOString());
  }
  const { posts } = await api(`/posts?${params}`);

  const segBtn = (k, label) => `<button type="button" data-kind="${k}" class="${kind === k ? 'on' : ''}">${label}</button>`;
  const cards = posts.map((p) => `
    <a class="card post-card" href="#/post/${p.id}">
      <div class="row between"><span class="row" style="gap:6px">${kindBadge(p.kind)}${categoryBadge(p)}</span><span class="small muted">${esc(fmtTime(p.depart_at))}</span></div>
      <div class="route">${esc(p.origin)}<span class="arrow">→</span>${esc(destText(p))}</div>
      <div class="meta">
        ${city ? '' : cityTag(p.city)}
        <span>👥 ${esc(seatsText(p))}</span>
        ${p.price ? `<span>💰 ${esc(p.price)}</span>` : ''}
        ${p.vehicle ? `<span>🚙 ${esc(p.vehicle.model)}${p.vehicle.color ? ` · ${esc(p.vehicle.color)}` : ''}</span>` : ''}
      </div>
      ${p.notes ? `<div class="small muted" style="margin-top:6px">${esc(p.notes.slice(0, 80))}${p.notes.length > 80 ? '…' : ''}</div>` : ''}
      <div class="owner">${avatar(p.owner.avatar, p.owner.name)}<span>${esc(p.owner.name)}</span>${warnFlag(p.owner.warning)}</div>
    </a>`).join('');

  app.innerHTML = `
    <section class="hero">
      <h1>一起拼车，省钱又热闹</h1>
      <div class="muted">车主发布空座，乘客发布行程，双方互相选择，确认后交换联系方式。</div>
    </section>
    <form class="filters" id="filters">
      <div class="pickers">
        <label class="city-pick">📍
          <select name="city" id="city-select" aria-label="城市">${cityOptions(city, '全部城市')}</select>
        </label>
        <select name="category" class="pick" aria-label="类别">
          <option value="">全部类别</option>
          ${categories().map((c) => `<option value="${c.code}" ${c.code === cat ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('')}
        </select>
        ${city ? `<select name="resort" class="pick" aria-label="雪场">
          ${resortOptions(city, resort, { placeholder: '全部雪场', withOther: true })}
        </select>` : ''}
      </div>
      <div class="row between">
        <div class="seg" role="tablist">
          ${segBtn('', '全部')}${segBtn('driver', '🚗 车主发布')}${segBtn('rider', '🙋 乘客发布')}
        </div>
        ${state.me ? '<a class="btn primary" href="#/new">＋ 发布行程</a>' : '<a class="btn primary" href="#/login">登录后发布</a>'}
      </div>
      <div class="inputs">
        <input name="from" placeholder="出发地关键词" value="${esc(from)}">
        <input name="to" placeholder="目的地关键词" value="${esc(to)}">
        <input name="date" type="date" value="${esc(date)}" aria-label="日期">
        <button class="btn" type="submit">搜索</button>
      </div>
    </form>
    <div class="stack">
      ${cards || `<div class="card empty">${city ? `${esc(cityName(city))}暂时` : '暂时'}没有符合条件的行程。<br>要不你先发一个？</div>`}
    </div>`;

  const form = document.getElementById('filters');
  const go = (k, { cityChanged = false } = {}) => {
    const fd = new FormData(form);
    const q = new URLSearchParams();
    q.set('city', fd.get('city') || '');
    rememberCity(fd.get('city') || '');
    if (k) q.set('kind', k);
    // Switching city clears the resort, which belongs to the old city.
    const keys = cityChanged ? ['category', 'from', 'to', 'date'] : ['category', 'resort', 'from', 'to', 'date'];
    for (const key of keys) if (fd.get(key)) q.set(key, fd.get(key));
    location.hash = `#/?${q}`;
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); go(kind); });
  form.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => go(b.dataset.kind)));
  document.getElementById('city-select').addEventListener('change', () => go(kind, { cityChanged: true }));
  form.querySelectorAll('select.pick').forEach((s) => s.addEventListener('change', () => go(kind)));
}

function loginPage(query) {
  if (state.me) { location.hash = '#/'; return ''; }
  const mode = query.get('mode') === 'register' ? 'register' : 'login';
  const dev = state.config.devLogin ? `
    <div class="notice" style="margin-top:20px;text-align:left">
      <strong>本地开发登录</strong>（只在 localhost 且 DEV_LOGIN=1 时出现）
      <div class="actions" style="margin-top:8px">
        <a class="btn sm" href="/auth/dev?name=Alice">以 Alice 登录</a>
        <a class="btn sm" href="/auth/dev?name=Bob">以 Bob 登录</a>
        <a class="btn sm" href="/auth/dev?name=Carol">以 Carol 登录</a>
      </div>
    </div>` : '';
  const google = state.config.googleConfigured === false ? '' : `
    <div class="divider"><span>或者</span></div>
    <a class="btn block google-btn" href="${loginUrl()}">
      <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
      使用 Google 登录
    </a>`;
  app.innerHTML = `
    <div class="card login-box">
      <img src="/icon.svg" alt="" style="width:96px;height:83px;margin:0 auto 4px;display:block">
      <h1>${mode === 'register' ? '注册 CarpoolBuddy' : '登录 CarpoolBuddy'}</h1>
      <div class="seg" style="margin-bottom:14px">
        <button type="button" class="${mode === 'login' ? 'on' : ''}" onclick="location.hash='#/login'">邮箱登录</button>
        <button type="button" class="${mode === 'register' ? 'on' : ''}" onclick="location.hash='#/login?mode=register'">注册新账号</button>
      </div>
      <form class="form" id="pw-form" style="text-align:left">
        ${mode === 'register' ? '<label class="field">昵称 <span class="hint">可选，之后也能改</span><input name="display_name" maxlength="40" autocomplete="nickname"></label>' : ''}
        <label class="field">邮箱<input name="email" type="email" required maxlength="120" autocomplete="email"></label>
        <label class="field">密码${mode === 'register' ? ' <span class="hint">至少 8 位</span>' : ''}
          <input name="password" type="password" required minlength="${mode === 'register' ? 8 : 1}" maxlength="128"
            autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}"></label>
        <button class="btn primary block" type="submit">${mode === 'register' ? '注册并登录' : '登录'}</button>
      </form>
      ${google}
      ${dev}
    </div>`;
  const form = document.getElementById('pw-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const res = await fetch(`/auth/${mode}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '登录失败');
      await loadMe();
      location.hash = (data.next || '/#/').replace(/^\//, '');
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  });
  return undefined;
}

async function postPage(id) {
  const data = await api(`/posts/${id}`);
  const p = data.post;
  const v = data.viewer;
  const past = isPast(p.depart_at);

  const info = `
    <div class="card">
      <div class="row between">${kindBadge(p.kind)}${postStatusBadge(p)}</div>
      <h1 style="margin:10px 0 14px">${esc(p.origin)}<span class="arrow">→</span>${esc(destText(p))}</h1>
      <dl class="kv">
        ${category(p.category) ? `<dt>类别</dt><dd>${category(p.category).icon} ${esc(category(p.category).name)}</dd>` : ''}
        ${p.city ? `<dt>城市</dt><dd>📍 ${esc(cityName(p.city))}</dd>` : ''}
        ${p.resort && resortByCode(p.resort)?.drive[p.city] ? `<dt>车程</dt><dd>${driveText(resortByCode(p.resort).drive[p.city])}（从${esc(cityName(p.city))}市区出发）</dd>` : ''}
        <dt>出发时间</dt><dd>${esc(fmtTime(p.depart_at))}</dd>
        <dt>${p.kind === 'driver' ? '座位' : '人数'}</dt><dd>${esc(seatsText(p))}</dd>
        ${p.price ? `<dt>价格</dt><dd>${esc(p.price)}</dd>` : ''}
        ${p.vehicle ? `<dt>车辆</dt><dd>${esc(p.vehicle.model)}${p.vehicle.color ? ` · ${esc(p.vehicle.color)}` : ''}${p.vehicle.plate ? ` · 车牌 <strong>${esc(p.vehicle.plate)}</strong>` : ''}</dd>` : ''}
        ${p.notes ? `<dt>备注</dt><dd style="white-space:pre-wrap">${esc(p.notes)}</dd>` : ''}
        <dt>发布人</dt><dd class="row" style="gap:8px">${avatar(p.owner.avatar, p.owner.name)} ${esc(p.owner.name)}${warnFlag(p.owner.warning)}</dd>
      </dl>
    </div>`;

  let side = '';
  if (!v) {
    side = `<div class="card"><p>登录后可以${p.kind === 'driver' ? '申请搭车' : '提供顺路车'}。</p><a class="btn primary" href="#/login">登录</a></div>`;
  } else if (v.is_owner) {
    side = ownerPanel(p, data.requests || []);
  } else {
    side = visitorPanel(p, data, past);
  }

  app.innerHTML = `<div class="stack">${info}${side}</div>`;
  bindPostPage(p, data);
}

function ownerPanel(p, requests) {
  const closed = p.status === 'closed';
  const past = isPast(p.depart_at);
  const reqHtml = requests.length ? requests.map((r) => `
    <div class="req">
      <div class="row between">
        <div class="row" style="gap:8px">${avatar(r.user.avatar, r.user.name)}<strong>${esc(r.user.name)}</strong>${warnFlag(r.user.warning)}
          ${p.kind === 'driver' ? `<span class="muted small">${r.seats} 人</span>` : ''}</div>
        ${REQ_STATUS[r.status] || ''}
      </div>
      ${r.vehicle ? `<div class="small muted" style="margin-top:6px">🚙 ${esc(r.vehicle.model)}${r.vehicle.color ? ` · ${esc(r.vehicle.color)}` : ''}${r.vehicle.plate ? ` · 车牌 ${esc(r.vehicle.plate)}` : ''}</div>` : ''}
      ${r.user.bio ? `<div class="small muted" style="margin-top:4px">${esc(r.user.bio)}</div>` : ''}
      ${r.message ? `<div style="margin-top:6px">“${esc(r.message)}”</div>` : ''}
      ${r.contact ? `<div style="margin-top:8px">${contactBlock(r.contact, `${r.user.name} 的联系方式`)}</div>` : ''}
      <div class="actions" style="margin-top:8px">
        ${r.status === 'pending' ? `
          <button class="btn sm primary" data-req="${r.id}" data-act="accept">接受</button>
          <button class="btn sm danger" data-req="${r.id}" data-act="decline">婉拒</button>` : ''}
        ${r.status === 'accepted' ? `<button class="btn sm danger" data-req="${r.id}" data-act="decline">取消这位</button>` : ''}
      </div>
    </div>`).join('') : '<div class="muted">还没有人申请。</div>';

  return `
    <div class="card">
      <h2>管理我的帖子</h2>
      ${past ? '<div class="notice" style="margin-bottom:10px">出发时间已过。可以「再发一次」，换个时间重新发布。</div>' : ''}
      <div class="actions">
        <a class="btn" href="#/edit/${p.id}">✏️ 编辑</a>
        <a class="btn" href="#/new?from=${p.id}">🔁 再发一次</a>
        ${closed
          ? (!past ? '<button class="btn" id="reopen">重新开放</button>' : '')
          : '<button class="btn" id="close">关闭帖子</button>'}
        <button class="btn danger" id="delete">删除</button>
      </div>
    </div>
    <div class="card">
      <h2>${p.kind === 'driver' ? '搭车申请' : '愿意载你的车主'}（${requests.length}）</h2>
      ${reqHtml}
    </div>`;
}

function visitorPanel(p, data, past) {
  const r = data.my_request;
  const actionWord = p.kind === 'driver' ? '申请搭车' : '我可以载你';
  if (r && (r.status === 'pending' || r.status === 'accepted')) {
    return `
      <div class="card">
        <div class="row between"><h2 style="margin:0">我的${p.kind === 'driver' ? '申请' : '邀约'}</h2>${REQ_STATUS[r.status]}</div>
        ${r.message ? `<p>“${esc(r.message)}”</p>` : ''}
        ${r.status === 'pending' ? '<p class="muted">等对方确认后，你们就能看到彼此的联系方式。</p>' : ''}
        ${r.status === 'accepted' ? contactBlock(data.owner_contact, `${p.owner.name} 的联系方式`) : ''}
        <div class="actions" style="margin-top:10px">
          <button class="btn danger sm" data-req="${r.id}" data-act="cancel">取消${p.kind === 'driver' ? '申请' : '邀约'}</button>
        </div>
      </div>`;
  }
  if (r && r.status === 'declined') {
    return '<div class="card"><div class="row between"><span>对方婉拒了你的申请。</span>' + REQ_STATUS.declined + '</div></div>';
  }
  if (p.status !== 'open' || past) {
    return '<div class="card muted">这个帖子已经关闭或过期了。</div>';
  }
  if (p.kind === 'driver' && p.seats_left === 0) {
    return '<div class="card muted">已经满座了。</div>';
  }
  if (isRestricted()) return `<div class="card">${restrictedNotice()}</div>`;
  if (!profileComplete()) {
    return `<div class="card"><div class="notice">先在 <a href="#/me">我的资料</a> 里填写电话或微信号，再来${actionWord}。</div></div>`;
  }
  if (p.kind === 'rider' && !data.viewer.has_vehicle) {
    return `<div class="card"><div class="notice">要载这位乘客，请先在 <a href="#/me">我的资料</a> 里添加车辆信息。</div></div>`;
  }
  const seatOptions = p.kind === 'driver'
    ? Array.from({ length: p.seats_left }, (_, i) => `<option value="${i + 1}">${i + 1} 人</option>`).join('')
    : '';
  return `
    <form class="card form" id="request-form">
      <h2 style="margin:0">${actionWord}</h2>
      ${p.kind === 'driver' ? `<label class="field">人数<select name="seats">${seatOptions}</select></label>` : ''}
      <label class="field">给对方留言 <span class="hint">可选，比如具体上车点、行李多少</span>
        <textarea name="message" maxlength="300" placeholder="你好，我想..."></textarea></label>
      <div><button class="btn primary" type="submit">${actionWord}</button></div>
      <div class="small muted">对方接受后，双方可以看到彼此的电话、微信和二维码。</div>
    </form>`;
}

function bindPostPage(p) {
  const reload = () => router();
  const form = document.getElementById('request-form');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const btn = form.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        await api(`/posts/${p.id}/requests`, {
          method: 'POST',
          body: { seats: Number(fd.get('seats') || 1), message: fd.get('message') },
        });
        toast('已发送，等对方确认');
        reload();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    });
  }
  app.querySelectorAll('[data-req]').forEach((b) => b.addEventListener('click', async () => {
    const act = b.dataset.act;
    const confirmText = { decline: '确定婉拒/取消这位吗？', cancel: '确定取消吗？' }[act];
    if (confirmText && !confirm(confirmText)) return;
    b.disabled = true;
    try {
      await api(`/requests/${b.dataset.req}/${act}`, { method: 'POST' });
      toast({ accept: '已接受，可以联系对方了', decline: '已处理', cancel: '已取消' }[act]);
      reload();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  }));
  const on = (id, fn) => document.getElementById(id)?.addEventListener('click', fn);
  const setStatus = async (status) => {
    try { await api(`/posts/${p.id}/status`, { method: 'POST', body: { status } }); toast(status === 'open' ? '已重新开放' : '已关闭'); reload(); }
    catch (err) { toast(err.message, true); }
  };
  on('close', () => setStatus('closed'));
  on('reopen', () => setStatus('open'));
  on('delete', async () => {
    if (!confirm('删除后无法恢复，相关申请也会一起删除。确定删除？')) return;
    try { await api(`/posts/${p.id}`, { method: 'DELETE' }); toast('已删除'); location.hash = '#/mine'; }
    catch (err) { toast(err.message, true); }
  });
}

async function formPage({ editId, query }) {
  requireLogin();
  let base = null;
  let mode = 'new';
  if (editId) {
    const d = await api(`/posts/${editId}`);
    if (!d.viewer?.is_owner) throw new Error('只能编辑自己的帖子');
    base = d.post; mode = 'edit';
  } else if (query?.get('from')) {
    const d = await api(`/posts/${query.get('from')}`);
    base = d.post; mode = 'repost';
  }
  if (isRestricted()) return `<h1>发布行程</h1>${restrictedNotice()}`;
  const hasVehicle = !!state.vehicle;
  let kind = base?.kind || query?.get('kind') || (hasVehicle ? 'driver' : 'rider');
  if (kind === 'driver' && !hasVehicle && mode !== 'edit') kind = 'rider';

  const title = { new: '发布行程', edit: '编辑帖子', repost: '再发一次' }[mode];
  const departValue = mode === 'edit' && base ? toLocalInput(base.depart_at) : '';
  const minValue = toLocalInput(new Date().toISOString());
  const defaultCity = base?.city || currentCity(new URLSearchParams()) || state.me.city || '';
  const defaultCategory = base?.category || categories()[0]?.code;
  // An existing post without a resort code used a typed destination ("other").
  let selectedResort = base ? (base.resort || (base.category === 'ski' ? OTHER_RESORT : '')) : '';

  app.innerHTML = `
    <h1>${title}</h1>
    ${!profileComplete() ? '<div class="notice" style="margin-bottom:12px">发布前请先在 <a href="#/me">我的资料</a> 里填写电话或微信号。</div>' : ''}
    ${mode === 'repost' ? `<div class="notice info" style="margin-bottom:12px">已帮你填好上次的内容（上次出发：${esc(fmtTime(base.depart_at))}），改一下时间就能发布。</div>` : ''}
    ${mode === 'edit' && isPast(base.depart_at) ? '<div class="notice" style="margin-bottom:12px">原出发时间已过，请改成新的时间。</div>' : ''}
    <form class="card form" id="post-form">
      <div>
        <div class="field" style="margin-bottom:6px;font-weight:500">我是</div>
        <div class="seg" id="kind-seg">
          <button type="button" data-kind="driver" ${!hasVehicle || mode === 'edit' ? 'disabled' : ''} class="${kind === 'driver' ? 'on' : ''}">🚗 车主，找乘客</button>
          <button type="button" data-kind="rider" ${mode === 'edit' ? 'disabled' : ''} class="${kind === 'rider' ? 'on' : ''}">🙋 乘客，找车</button>
        </div>
        ${!hasVehicle && mode !== 'edit' ? '<div class="small muted" style="margin-top:6px">想以车主身份发布？先去 <a href="#/me">我的资料</a> 添加车辆。</div>' : ''}
      </div>
      <div class="two">
        <label class="field">类别
          <select name="category" required>${categories().map((c) => `<option value="${c.code}" ${c.code === defaultCategory ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field">城市 <span class="hint">按出发城市选</span>
          <select name="city" required>${cityOptions(defaultCity, '请选择城市')}</select></label>
      </div>
      <label class="field" id="resort-field">雪场 <span class="hint">按车程从近到远排列</span>
        <select name="resort" required></select></label>
      <div class="two">
        <label class="field">出发地<input name="origin" required maxlength="80" placeholder="例如：UofT 圣乔治校区" value="${esc(base?.origin)}"></label>
        <label class="field" id="dest-field"><span id="dest-label">目的地</span><input name="destination" maxlength="80" value="${esc(base && !base.resort ? base.destination : '')}"></label>
      </div>
      <div class="two">
        <label class="field">出发时间<input name="depart_at" type="datetime-local" required min="${minValue}" value="${departValue}"></label>
        <label class="field"><span id="seats-label"></span><input name="seats" type="number" required min="1" value="${esc(base?.seats ?? 1)}"></label>
      </div>
      <label class="field">价格 <span class="hint">可选，例如「$20/人」「AA 油费」「面议」</span>
        <input name="price" maxlength="40" value="${esc(base?.price)}"></label>
      <label class="field">备注 <span class="hint">可选，上车点、行李、是否可以中途停靠等</span>
        <textarea name="notes" maxlength="500">${esc(base?.notes)}</textarea></label>
      <div class="actions">
        <button class="btn primary" type="submit">${mode === 'edit' ? '保存修改' : '发布'}</button>
        <a class="btn" href="${mode === 'edit' ? `#/post/${base.id}` : '#/'}">取消</a>
      </div>
    </form>`;

  const form = document.getElementById('post-form');
  const seatsInput = form.elements.seats;
  const applyKind = () => {
    form.querySelectorAll('#kind-seg button').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));
    const max = kind === 'driver' ? (state.vehicle?.seats || 8) : 8;
    document.getElementById('seats-label').innerHTML = kind === 'driver'
      ? `空座数 <span class="hint">最多 ${max}（按你的车辆设置）</span>`
      : '人数 <span class="hint">一共几个人坐车</span>';
    seatsInput.max = max;
  };
  form.querySelectorAll('#kind-seg button').forEach((b) => b.addEventListener('click', () => {
    if (b.disabled) return; kind = b.dataset.kind; applyKind();
  }));
  applyKind();

  // Ski: pick a resort near the chosen city; "other" (or a non-ski category) shows a free-text destination.
  const resortField = document.getElementById('resort-field');
  const destField = document.getElementById('dest-field');
  const destInput = form.elements.destination;
  const applyDestination = () => {
    const isSki = form.elements.category.value === 'ski';
    const city = form.elements.city.value;
    resortField.classList.toggle('hidden', !isSki);
    form.elements.resort.required = isSki;
    if (isSki) {
      const stillValid = selectedResort === OTHER_RESORT || resortsFor(city).some((r) => r.code === selectedResort);
      if (!stillValid) selectedResort = '';
      form.elements.resort.innerHTML = resortOptions(city, selectedResort, {
        placeholder: city ? '请选择雪场' : '请先选城市', withOther: !!city,
      });
    }
    const typed = !isSki || selectedResort === OTHER_RESORT;
    destField.classList.toggle('hidden', !typed);
    destInput.required = typed;
    document.getElementById('dest-label').textContent = isSki ? '雪场名称' : '目的地';
    destInput.placeholder = isSki ? '例如：Searchmont' : '例如：皮尔逊机场 YYZ';
  };
  form.elements.category.addEventListener('change', applyDestination);
  form.elements.city.addEventListener('change', applyDestination);
  form.elements.resort.addEventListener('change', () => { selectedResort = form.elements.resort.value; applyDestination(); });
  applyDestination();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const body = {
      kind,
      city: fd.get('city'),
      category: fd.get('category'),
      resort: fd.get('category') === 'ski' ? fd.get('resort') : null,
      origin: fd.get('origin'),
      destination: fd.get('destination'),
      depart_at: fd.get('depart_at') ? new Date(fd.get('depart_at')).toISOString() : '',
      seats: Number(fd.get('seats')),
      price: fd.get('price'),
      notes: fd.get('notes'),
    };
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (mode === 'edit') {
        await api(`/posts/${base.id}`, { method: 'PUT', body });
        toast('已保存');
        location.hash = `#/post/${base.id}`;
      } else {
        const { id } = await api('/posts', { method: 'POST', body });
        toast('发布成功');
        location.hash = `#/post/${id}`;
      }
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  });
}

async function profilePage(query) {
  requireLogin();
  await loadMe();
  const me = state.me;
  const v = state.vehicle;
  app.innerHTML = `
    <h1>我的资料</h1>
    ${query.get('welcome') ? '<div class="notice info" style="margin-bottom:12px">👋 欢迎！先选一下所在城市、填一下联系方式，别人接受你的申请后才能联系到你。有车的话顺便加上车辆信息。</div>' : ''}
    <div class="stack">
      <div class="card row">
        ${avatar(me.avatar_url, me.display_name, 'lg')}
        <div class="grow"><strong>${esc(me.display_name)}</strong><div class="muted small">${esc(me.email)}（${me.login === 'password' ? '邮箱密码登录' : 'Google 账号'}）</div></div>
        <button class="btn sm" id="logout">退出登录</button>
      </div>
      <a class="card row credit-link" href="#/credit">
        <div class="grow"><strong>信誉分</strong> ${creditDots(me.credit)} <span class="small muted">${me.credit.credit}/${me.credit.max}</span> ${creditBadge(me.credit)}</div>
        <span class="small">举报 / 申诉 →</span>
      </a>

      <form class="card form" id="profile-form">
        <h2 style="margin:0">基本信息</h2>
        <div class="two">
          <label class="field">昵称<input name="display_name" required maxlength="40" value="${esc(me.display_name)}"></label>
          <label class="field">所在城市 <span class="hint">首页默认显示这个城市</span>
            <select name="city" required>${cityOptions(me.city, '请选择城市')}</select></label>
        </div>
        <div class="two">
          <label class="field">电话<input name="phone" type="tel" maxlength="30" placeholder="+1 416 555 0123" value="${esc(me.phone)}"></label>
          <label class="field">微信号<input name="wechat_id" maxlength="50" value="${esc(me.wechat_id)}"></label>
        </div>
        <label class="field">一句话介绍 <span class="hint">可选，比如学校/专业、是否抽烟、喜欢安静</span>
          <textarea name="bio" maxlength="300">${esc(me.bio)}</textarea></label>
        <div class="small muted">🔒 电话、微信和二维码只有在你和对方互相确认之后，对方才能看到。</div>
        <div><button class="btn primary" type="submit">保存</button></div>
      </form>

      <div class="card">
        <h2>微信二维码</h2>
        <div class="row" style="align-items:flex-start">
          ${me.qr_url ? `<img class="qr-preview" src="${esc(me.qr_url)}" alt="我的微信二维码">` : '<div class="qr-preview row" style="justify-content:center;color:var(--muted)">未上传</div>'}
          <div class="stack grow">
            <label class="btn" style="width:max-content">${me.qr_url ? '更换图片' : '上传图片'}
              <input type="file" id="qr-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label>
            ${me.qr_url ? '<button class="btn danger sm" id="qr-delete" style="width:max-content">删除二维码</button>' : ''}
            <div class="small muted">PNG / JPG / WebP，2MB 以内。</div>
          </div>
        </div>
      </div>

      <form class="card form" id="vehicle-form">
        <label class="check"><input type="checkbox" id="has-car" ${v ? 'checked' : ''}> 我有车，可以当车主</label>
        <div id="vehicle-fields" class="form ${v ? '' : 'hidden'}">
          <div class="two">
            <label class="field">车型<input name="make_model" maxlength="60" placeholder="例如：Toyota Camry 2020" value="${esc(v?.make_model)}"></label>
            <label class="field">颜色<input name="color" maxlength="20" placeholder="例如：白色" value="${esc(v?.color)}"></label>
          </div>
          <div class="two">
            <label class="field">可载乘客数 <span class="hint">不含司机</span><input name="seats" type="number" min="1" max="12" value="${esc(v?.seats ?? 4)}"></label>
            <label class="field">车牌号 <span class="hint">确认后才对乘客显示</span><input name="plate" maxlength="20" value="${esc(v?.plate)}"></label>
          </div>
          <div class="actions">
            <button class="btn primary" type="submit">保存车辆</button>
            ${v ? '<button class="btn danger" type="button" id="vehicle-delete">删除车辆</button>' : ''}
          </div>
        </div>
      </form>
    </div>`;

  document.getElementById('logout').addEventListener('click', async () => {
    await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' });
    state.me = null; state.vehicle = null;
    location.hash = '#/';
  });

  const pf = document.getElementById('profile-form');
  pf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(pf);
    try {
      const cityChanged = fd.get('city') !== me.city;
      await api('/me', { method: 'PUT', body: Object.fromEntries(fd) });
      // Changing your city also switches the home page to it.
      if (cityChanged) rememberCity(fd.get('city'));
      await loadMe();
      renderNav('/me');
      toast('已保存');
    } catch (err) { toast(err.message, true); }
  });

  document.getElementById('qr-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast('图片不能超过 2MB', true); return; }
    try { await api('/me/qr', { method: 'PUT', raw: file }); toast('二维码已上传'); router(); }
    catch (err) { toast(err.message, true); }
  });
  document.getElementById('qr-delete')?.addEventListener('click', async () => {
    if (!confirm('确定删除二维码？')) return;
    try { await api('/me/qr', { method: 'DELETE' }); toast('已删除'); router(); }
    catch (err) { toast(err.message, true); }
  });

  const vf = document.getElementById('vehicle-form');
  const fields = document.getElementById('vehicle-fields');
  document.getElementById('has-car').addEventListener('change', (e) => {
    fields.classList.toggle('hidden', !e.target.checked);
    if (!e.target.checked && v) toast('取消勾选不会删除车辆，如需删除请点「删除车辆」');
  });
  vf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(vf);
    try {
      await api('/me/vehicle', { method: 'PUT', body: { ...Object.fromEntries(fd), seats: Number(fd.get('seats')) } });
      toast('车辆已保存');
      router();
    } catch (err) { toast(err.message, true); }
  });
  document.getElementById('vehicle-delete')?.addEventListener('click', async () => {
    if (!confirm('确定删除车辆信息？')) return;
    try { await api('/me/vehicle', { method: 'DELETE' }); toast('已删除'); router(); }
    catch (err) { toast(err.message, true); }
  });
}

async function minePage(query) {
  requireLogin();
  const tab = query.get('tab') === 'requests' ? 'requests' : 'posts';
  const tabs = `
    <div class="seg" style="margin-bottom:14px">
      <button type="button" class="${tab === 'posts' ? 'on' : ''}" onclick="location.hash='#/mine'">我发布的</button>
      <button type="button" class="${tab === 'requests' ? 'on' : ''}" onclick="location.hash='#/mine?tab=requests'">我申请的</button>
    </div>`;

  if (tab === 'posts') {
    const { posts } = await api('/my/posts');
    const list = posts.map((p) => `
      <div class="card">
        <div class="row between">${kindBadge(p.kind)}${postStatusBadge(p)}</div>
        <a href="#/post/${p.id}" style="color:inherit"><div class="post-card"><div class="route">${esc(p.origin)}<span class="arrow">→</span>${esc(destText(p))}</div></div></a>
        <div class="meta row small muted" style="gap:4px 14px">
          ${cityTag(p.city)}<span>🕐 ${esc(fmtTime(p.depart_at))}</span><span>👥 ${esc(seatsText(p))}</span>
          ${p.pending_count ? `<span class="badge warn">${p.pending_count} 条新申请</span>` : ''}
        </div>
        <div class="actions" style="margin-top:10px">
          <a class="btn sm" href="#/post/${p.id}">查看</a>
          <a class="btn sm" href="#/edit/${p.id}">编辑</a>
          <a class="btn sm" href="#/new?from=${p.id}">🔁 再发一次</a>
        </div>
      </div>`).join('');
    return `<h1>我的帖子</h1>${tabs}<div class="stack">${list || '<div class="card empty">还没有发布过。<br><br><a class="btn primary" href="#/new">发布第一条</a></div>'}</div>`;
  }

  const { requests } = await api('/my/requests');
  const list = requests.map((r) => `
    <div class="card">
      <div class="row between">${kindBadge(r.post.kind)}${REQ_STATUS[r.status] || ''}</div>
      <a href="#/post/${r.post.id}" style="color:inherit"><div class="post-card"><div class="route">${esc(r.post.origin)}<span class="arrow">→</span>${esc(destText(r.post))}</div></div></a>
      <div class="meta row small muted" style="gap:4px 14px">
        <span>🕐 ${esc(fmtTime(r.post.depart_at))}</span>
        <span class="row" style="gap:6px">${avatar(r.post.owner.avatar, r.post.owner.name)}${esc(r.post.owner.name)}</span>
      </div>
      ${r.owner_contact ? `<div style="margin-top:10px">${contactBlock(r.owner_contact, `${r.post.owner.name} 的联系方式`)}</div>` : ''}
    </div>`).join('');
  return `<h1>我的帖子</h1>${tabs}<div class="stack">${list || '<div class="card empty">还没有申请过别人的行程。<br><br><a href="#/">去看看</a></div>'}</div>`;
}

// ---------- trips ----------

function untilText(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms < 0) return '';
  const h = Math.floor(ms / 3600_000);
  if (h < 1) return '马上出发';
  if (h < 24) return `${h} 小时后出发`;
  return `${Math.floor(h / 24)} 天后出发`;
}

/** One person on a trip, with their contact (only ever returned for confirmed companions). */
function companionRow(c, t) {
  // Reports open once the departure time has passed, for 3 days.
  const departed = t ? Date.parse(t.post.depart_at) : NaN;
  const canReport = c.request_id && departed <= Date.now() && departed + REPORT_WINDOW_MS > Date.now();
  const roleText = c.role === 'driver' ? '车主' : `乘客${c.seats ? ` · ${c.seats} 人` : ''}`;
  const car = c.vehicle
    ? `<div class="small muted">🚙 ${esc(c.vehicle.model)}${c.vehicle.color ? ` · ${esc(c.vehicle.color)}` : ''}${c.vehicle.plate ? ` · 车牌 <strong>${esc(c.vehicle.plate)}</strong>` : ''}</div>` : '';
  const ct = c.contact || {};
  const links = [
    ct.phone ? `<a class="btn sm" href="tel:${esc(ct.phone)}">📞 ${esc(ct.phone)}</a>` : '',
    ct.wechat_id ? `<button class="btn sm" data-copy="${esc(ct.wechat_id)}">💬 ${esc(ct.wechat_id)}（复制）</button>` : '',
  ].join('');
  return `
    <div class="companion">
      <div class="row" style="gap:10px;align-items:flex-start">
        ${avatar(c.avatar, c.name)}
        <div class="grow">
          <div><strong>${esc(c.name)}</strong>${warnFlag(c.warning)} <span class="small muted">${roleText}</span></div>
          ${car}
          <div class="actions" style="margin-top:6px">${links || '<span class="small muted">对方没填联系方式</span>'}</div>
          ${canReport ? `<div class="small" style="margin-top:6px"><a class="muted" href="#/credit?report=${c.request_id}">对方临时违约？举报</a></div>` : ''}
          ${ct.qr_url ? `<details class="small" style="margin-top:6px"><summary>微信二维码</summary><img class="qr-preview" src="${esc(ct.qr_url)}" alt="微信二维码" loading="lazy"></details>` : ''}
        </div>
      </div>
    </div>`;
}

function tripCard(t) {
  const p = t.post;
  const r = p.resort && resortByCode(p.resort);
  const roleBadge = t.role === 'driver'
    ? '<span class="badge driver">🚗 我开车</span>'
    : '<span class="badge rider">🙋 我搭车</span>';
  let state = '';
  if (t.past) state = '<span class="badge gray">已结束</span>';
  else if (p.status === 'closed') state = '<span class="badge gray">已关闭</span>';
  else state = `<span class="badge ok">${esc(untilText(p.depart_at))}</span>`;

  let people;
  if (t.role === 'driver' && t.is_owner) {
    const taken = p.accepted_seats;
    people = `<div class="small muted">乘客：已确认 ${taken} / ${p.seats} 座${p.pending_count ? ` · <a href="#/post/${p.id}">${p.pending_count} 条申请待处理</a>` : ''}</div>`
      + (t.companions.length ? t.companions.map((c) => companionRow(c, t)).join('') : '<div class="muted small" style="margin-top:6px">还没有确认的乘客。</div>');
  } else {
    people = t.companions.map((c) => companionRow(c, t)).join('')
      + (t.other_passengers ? `<div class="small muted" style="margin-top:6px">同车还有 ${t.other_passengers} 位乘客</div>` : '');
  }

  return `
    <div class="card trip">
      <div class="row between"><span class="row" style="gap:6px">${roleBadge}${categoryBadge(p)}</span>${state}</div>
      <a href="#/post/${p.id}" style="color:inherit"><div class="route" style="font-size:17px;font-weight:600;margin:8px 0 2px">${esc(p.origin)}<span class="arrow">→</span>${esc(destText(p))}</div></a>
      <div class="meta row small muted" style="gap:4px 14px">
        <span>🕐 ${esc(fmtTime(p.depart_at))}</span>
        ${cityTag(p.city)}
        ${r && r.drive[p.city] ? `<span>🛣 ${driveText(r.drive[p.city])}</span>` : ''}
        ${t.seats ? `<span>👥 ${t.seats} 人</span>` : ''}
        ${p.price ? `<span>💰 ${esc(p.price)}</span>` : ''}
      </div>
      <div class="trip-people">${people}</div>
    </div>`;
}

async function tripsPage(query) {
  requireLogin();
  const tab = query.get('tab') === 'past' ? 'past' : 'upcoming';
  const { trips } = await api('/my/trips');
  const upcoming = trips.filter((t) => !t.past).sort((a, b) => a.post.depart_at.localeCompare(b.post.depart_at));
  const past = trips.filter((t) => t.past);
  const list = tab === 'past' ? past : upcoming;
  const tabs = `
    <div class="seg" style="margin-bottom:14px">
      <button type="button" class="${tab === 'upcoming' ? 'on' : ''}" onclick="location.hash='#/trips'">即将出发（${upcoming.length}）</button>
      <button type="button" class="${tab === 'past' ? 'on' : ''}" onclick="location.hash='#/trips?tab=past'">已结束（${past.length}）</button>
    </div>`;
  const empty = tab === 'past'
    ? '<div class="card empty">还没有已结束的行程。</div>'
    : `<div class="card empty">还没有行程。<br><br>车主发布行程，或者你的拼车申请被确认后，都会出现在这里。<br><br><a class="btn primary" href="#/">去找车 / 找人</a></div>`;
  return `
    <h1>我的行程</h1>
    <p class="muted small" style="margin-top:-8px">你发布的车主行程，以及已经确认的拼车，都在这里。联系方式只对确认的同行人可见。</p>
    ${tabs}
    <div class="stack">${list.length ? list.map(tripCard).join('') : empty}</div>`;
}

// ---------- credit page ----------

const EVIDENCE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const MAX_SHOTS = 4;

function evidenceThumbs(urls) {
  if (!urls?.length) return '';
  return `<div class="evidence-row">${urls.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img class="evidence" src="${esc(u)}" alt="证据截图" loading="lazy"></a>`).join('')}</div>`;
}

function tripLine(t) {
  if (!t) return '';
  const dest = t.resort ? destText(t) : t.destination;
  return `${esc(t.origin)}<span class="arrow">→</span>${esc(dest)} <span class="muted small">· ${esc(fmtTime(t.depart_at))}</span>`;
}

function timeLeft(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (ms <= 0) return '';
  const h = Math.floor(ms / 3600_000);
  return h >= 1 ? `还剩 ${h} 小时` : `还剩 ${Math.max(1, Math.floor(ms / 60_000))} 分钟`;
}

/** Screenshot picker + reason; used for both reports and appeals. */
function evidenceForm({ id, reasonLabel, placeholder, submit, hidden = {} }) {
  return `
    <form class="form evidence-form" id="${id}">
      ${Object.entries(hidden).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}
      <label class="field">${reasonLabel}<textarea name="reason" required maxlength="500" placeholder="${esc(placeholder)}"></textarea></label>
      <label class="field">证据截图 <span class="hint">必填，1–${MAX_SHOTS} 张，比如短信、微信聊天记录、通话记录截图，每张不超过 5MB</span>
        <input name="evidence" type="file" accept="${EVIDENCE_ACCEPT}" multiple required></label>
      <div><button class="btn primary" type="submit">${submit}</button></div>
    </form>`;
}

function bindEvidenceForm(form, { path, confirmText, done }) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const files = fd.getAll('evidence').filter((f) => f.size > 0);
    if (!files.length) { toast('请至少上传一张截图', true); return; }
    if (files.length > MAX_SHOTS) { toast(`最多上传 ${MAX_SHOTS} 张截图`, true); return; }
    if (files.some((f) => f.size > 5 * 1024 * 1024)) { toast('每张截图不能超过 5MB', true); return; }
    if (confirmText && !confirm(confirmText)) return;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await api(path(fd), { method: 'POST', form: fd });
      toast(done);
      await loadMe();
      router();
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  });
}

async function creditPage(query) {
  requireLogin();
  const [d] = await Promise.all([api('/credit'), loadMe()]);
  renderBanner();
  const c = d.credit;
  const preselect = query.get('report');

  let status;
  if (c.blacklisted) status = '你的账号因多次违约已被拉入黑名单，只能浏览，不能发帖或拼车。';
  else if (c.banned_until) status = `信誉分已扣完，${esc(fmtTime(c.banned_until))} 前只能浏览，不能发帖或拼车。到时会恢复 1 分。`;
  else if (c.credit < c.max) status = `下一次恢复 1 分：${esc(fmtTime(c.next_recover_at))}`;
  else status = '信誉良好 👍';

  const scoreCard = `
    <div class="card">
      <div class="row between">
        <div><div class="muted small">我的信誉分</div><div class="credit-big">${creditDots(c)} <span>${c.credit} / ${c.max}</span></div></div>
        ${creditBadge(c)}
      </div>
      <p style="margin:10px 0 0">${status}</p>
      ${c.ban_count ? `<p class="small muted" style="margin:4px 0 0">已被限制使用 ${c.ban_count} 次。</p>` : ''}
      <details class="small" style="margin-top:10px">
        <summary>信誉分规则</summary>
        <ul class="rules">
          <li>每人 3 分。确认拼车后对方临时违约（放鸽子、临时取消），等出发时间过了之后，可以在 3 天内举报，必须附上截图证据。出发前不能举报。</li>
          <li>举报成立就扣被举报人 1 分。被举报人可以在 2 天内上传截图申诉，申诉后分数马上恢复。</li>
          <li>信誉分扣完后，账号只能浏览，不能发帖或拼车，发的帖子也会暂时隐藏。</li>
          <li>扣分后每 ${c.interval_days} 天恢复 1 分。第一次限制使用 14 天，之后每多一次，限制时间和恢复间隔都多一周。</li>
          <li>被限制使用超过 3 次，会被拉入黑名单。</li>
          <li>信誉分 1 分及以下的用户，名字旁边会显示 ⚠️ 提醒其他人。</li>
        </ul>
      </details>
    </div>`;

  const against = d.against.map((r) => `
    <div class="card">
      <div class="row between"><strong>${esc(r.reporter.name || '已注销用户')} 举报你违约</strong>
        ${r.status === 'appealed' ? '<span class="badge ok">已申诉，分数已恢复</span>' : r.can_appeal ? `<span class="badge bad">待申诉 · ${timeLeft(r.appeal_deadline)}</span>` : '<span class="badge gray">申诉期已过</span>'}</div>
      <div style="margin-top:6px">${tripLine(r.trip)}</div>
      <div class="small muted" style="margin-top:4px">${esc(fmtTime(r.created_at))}</div>
      <div style="margin-top:8px;white-space:pre-wrap">“${esc(r.reason)}”</div>
      ${evidenceThumbs(r.evidence)}
      ${r.status === 'appealed' ? `<div class="appeal"><strong class="small">你的申诉</strong><div style="white-space:pre-wrap">${esc(r.appeal_reason)}</div>${evidenceThumbs(r.appeal_evidence)}</div>` : ''}
      ${r.can_appeal ? `<details class="appeal-box" ${d.against.filter((x) => x.can_appeal).length === 1 ? 'open' : ''}><summary class="btn sm">我要申诉</summary>
        ${evidenceForm({ id: `appeal-${r.id}`, reasonLabel: '申诉理由', placeholder: '比如：是对方先取消的 / 我准时到了，对方没出现', submit: '提交申诉', hidden: { report_id: r.id } })}
      </details>` : ''}
    </div>`).join('');

  const reportable = d.reportable.map((x) => `
    <div class="card" id="rp-${x.request_id}">
      <div class="row between">
        <div class="row" style="gap:8px">${avatar(x.other.avatar, x.other.name)}<span><strong>${esc(x.other.name)}</strong> <span class="small muted">${x.other.role === 'driver' ? '车主' : '乘客'}</span></span></div>
        ${REQ_STATUS[x.status] || ''}
      </div>
      <div style="margin-top:6px">${tripLine(x.post)}</div>
      <details class="report-box" ${preselect === x.request_id ? 'open' : ''}><summary class="btn sm danger">举报违约</summary>
        ${evidenceForm({ id: `report-${x.request_id}`, reasonLabel: '发生了什么', placeholder: '比如：出发前 1 小时说不去了 / 到了约定时间没出现，电话微信都联系不上', submit: '提交举报', hidden: { request_id: x.request_id } })}
      </details>
    </div>`).join('');

  const filed = d.filed.map((r) => `
    <div class="card">
      <div class="row between"><span>举报 <strong>${esc(r.reported.name || '已注销用户')}</strong></span>
        ${r.status === 'appealed' ? '<span class="badge gray">对方已申诉</span>' : '<span class="badge ok">已扣分</span>'}</div>
      <div style="margin-top:6px">${tripLine(r.trip)}</div>
      <div style="margin-top:6px;white-space:pre-wrap" class="small">“${esc(r.reason)}”</div>
      ${r.status === 'appealed' ? `<div class="appeal"><strong class="small">对方的申诉</strong><div style="white-space:pre-wrap" class="small">${esc(r.appeal_reason)}</div>${evidenceThumbs(r.appeal_evidence)}</div>` : ''}
    </div>`).join('');

  app.innerHTML = `
    <h1>信誉分</h1>
    <div class="stack">
      ${scoreCard}
      ${against ? `<h2 style="margin-top:22px">别人对我的举报</h2>${against}` : ''}
      <h2 style="margin-top:22px">举报违约</h2>
      <p class="small muted" style="margin:-6px 0 0">只能举报和你确认过拼车的人，行程出发时间过了之后才能举报，3 天内有效。举报会立刻扣对方 1 分，请如实填写并附上截图。</p>
      ${reportable || `<div class="card empty">目前没有可以举报的拼车。${d.upcoming_confirmed ? `<br><span class="small">你有 ${d.upcoming_confirmed} 个确认的行程还没出发，出发时间过了之后才能举报。</span>` : ''}</div>`}
      ${filed ? `<h2 style="margin-top:22px">我提交的举报</h2>${filed}` : ''}
    </div>`;

  app.querySelectorAll('form[id^="report-"]').forEach((f) => bindEvidenceForm(f, {
    path: () => '/reports',
    confirmText: '举报会立刻扣对方 1 分，对方可以申诉。确定提交吗？',
    done: '已举报',
  }));
  app.querySelectorAll('form[id^="appeal-"]').forEach((f) => bindEvidenceForm(f, {
    path: (fd) => `/reports/${fd.get('report_id')}/appeal`,
    done: '申诉成功，信誉分已恢复',
  }));
  // After the router's scroll-to-top.
  if (preselect) setTimeout(() => document.getElementById(`rp-${preselect}`)?.scrollIntoView({ block: 'center' }), 0);
  return undefined;
}

// ---------- admin ----------

function requireAdmin() {
  requireLogin();
  if (!state.me.is_admin) throw new Error('页面不存在');
}

const fmtBytes = (n) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
};
const fmtDate = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const POST_STATUS = {
  open: '<span class="badge ok">进行中</span>',
  past: '<span class="badge gray">已过期</span>',
  closed: '<span class="badge gray">已关闭</span>',
};
const devTag = (isDevUser, isPassword) => (isDevUser ? ' <span class="badge warn">测试账号</span>' : '')
  + (isPassword ? ' <span class="badge gray">密码</span>' : '');

function adminTabs(tab) {
  const t = (k, label) => `<button type="button" class="${tab === k ? 'on' : ''}" onclick="location.hash='#/admin?tab=${k}'">${label}</button>`;
  return `<div class="seg" style="margin-bottom:14px">${t('overview', '总览')}${t('users', '用户')}${t('posts', '帖子')}${t('reports', '举报')}${t('blacklist', '信誉/黑名单')}${t('logs', '日志')}</div>`;
}

async function adminPage(query) {
  requireAdmin();
  const tab = ['overview', 'users', 'posts', 'reports', 'blacklist', 'logs'].includes(query.get('tab')) ? query.get('tab') : 'overview';
  const head = `<h1>管理后台</h1>${adminTabs(tab)}`;
  if (tab === 'overview') return head + await adminOverview();
  if (tab === 'users') { await adminUsers(head, query); return undefined; }
  if (tab === 'posts') { await adminPosts(head, query); return undefined; }
  if (tab === 'reports') { await adminReports(head, query); return undefined; }
  if (tab === 'blacklist') { await adminBlacklist(head); return undefined; }
  return head + await adminLogs();
}

function barChart(title, rows) {
  // Last 30 days, one bar per day (UTC days).
  const map = Object.fromEntries(rows.map((r) => [r.day, r.n]));
  const days = [];
  for (let i = 29; i >= 0; i--) days.push(new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10));
  const max = Math.max(1, ...days.map((d) => map[d] || 0));
  const total = days.reduce((s, d) => s + (map[d] || 0), 0);
  return `
    <div class="card">
      <div class="row between"><h3 style="margin:0">${esc(title)}</h3><span class="small muted">30 天共 ${total}</span></div>
      <div class="bars">${days.map((d) => `<div class="bar" title="${d}：${map[d] || 0}" style="height:${((map[d] || 0) / max) * 100}%"></div>`).join('')}</div>
      <div class="row between small muted"><span>${days[0].slice(5)}</span><span>今天</span></div>
    </div>`;
}

async function adminOverview() {
  const s = await api('/admin/stats');
  const stat = (label, value, sub = '') => `<div class="stat"><div class="stat-v">${esc(value)}</div><div class="stat-l">${esc(label)}</div>${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}</div>`;
  const r = s.requests;
  const list = (rows, label) => rows.length
    ? rows.map((x) => `<div class="row between"><span>${esc(label(x))}</span><strong>${x.n}</strong></div>`).join('')
    : '<div class="muted">暂无数据</div>';
  return `
    <div class="stats">
      ${stat('用户', s.users.total, `近 7 天 +${s.users.d7} · 30 天 +${s.users.d30}`)}
      ${stat('帖子', s.posts.total, `近 7 天 +${s.posts.d7} · 30 天 +${s.posts.d30}`)}
      ${stat('进行中', s.posts.open, `已过期 ${s.posts.past} · 已关闭 ${s.posts.closed}`)}
      ${stat('车主 / 乘客帖', `${s.posts.driver} / ${s.posts.rider}`)}
      ${stat('申请', Object.values(r).reduce((a, b) => a + b, 0), `等待 ${r.pending || 0} · 确认 ${r.accepted || 0} · 婉拒 ${r.declined || 0} · 取消 ${r.cancelled || 0}`)}
      ${stat('有车用户', s.vehicles, `登录中的用户 ${s.active_users}`)}
      ${stat('违约举报', s.reports.total, `待申诉 ${s.reports.active} · 已申诉 ${s.reports.appealed}`)}
      ${stat('限制使用中', s.restricted.banned, `黑名单 ${s.restricted.blacklisted}`)}
    </div>
    <div class="stack" style="margin-top:12px">
      ${barChart('每天新增用户', s.daily_users)}
      ${barChart('每天新增帖子', s.daily_posts)}
      <div class="two-col">
        <div class="card stack"><h3 style="margin:0">各城市帖子</h3>${list(s.by_city, (x) => cityName(x.city) || '未设置')}</div>
        <div class="card stack"><h3 style="margin:0">热门雪场 Top 10</h3>${list(s.by_resort, (x) => x.name)}</div>
      </div>
      <div class="card">
        <h3>存储用量（免费额度）</h3>
        <dl class="kv">
          <dt>D1 数据库</dt><dd>${fmtBytes(s.storage.db_bytes)} / 500 MB</dd>
          <dt>R2 二维码</dt><dd>${s.storage.qr_count} 张，${fmtBytes(s.storage.qr_bytes)} / 10 GB</dd>
        </dl>
      </div>
    </div>`;
}

/** Shared multi-select + bulk-delete bar for admin tables. */
function bindBulk(container, { noun, onDelete, describe }) {
  const bar = container.querySelector('.bulkbar');
  const boxes = () => [...container.querySelectorAll('input[data-sel]')];
  const update = () => {
    const sel = boxes().filter((b) => b.checked);
    bar.classList.toggle('hidden', sel.length === 0);
    bar.querySelector('.bulk-count').textContent = `已选 ${sel.length} 个${noun}`;
  };
  container.querySelector('input[data-all]')?.addEventListener('change', (e) => {
    boxes().forEach((b) => { if (!b.disabled) b.checked = e.target.checked; });
    update();
  });
  boxes().forEach((b) => b.addEventListener('change', update));
  bar.querySelector('.bulk-delete').addEventListener('click', async () => {
    const ids = boxes().filter((b) => b.checked).map((b) => b.dataset.sel);
    if (!ids.length) return;
    if (!confirm(`${describe(ids)}\n\n这是永久删除，无法撤销。确定吗？`)) return;
    try { const msg = await onDelete(ids); toast(msg); router(); }
    catch (err) { toast(err.message, true); }
  });
}

async function adminUsers(head, query) {
  const q = query.get('q') || '';
  const { users } = await api(`/admin/users?q=${encodeURIComponent(q)}`);
  const rows = users.map((u) => `
    <tr>
      <td><input type="checkbox" data-sel="${u.id}" ${u.is_self ? 'disabled title="不能删除自己"' : ''}></td>
      <td><a href="#/admin/user/${u.id}" class="row" style="gap:8px;flex-wrap:nowrap">${avatar(u.avatar, u.name)}<span>${esc(u.name)}${devTag(u.is_dev, u.is_password)}${warnFlag(u.credit.warning)}${u.is_self ? ' <span class="badge ok">我</span>' : ''}<br><span class="small muted">${esc(u.email)}</span></span></a></td>
      <td>${esc(cityName(u.city) || '—')}</td>
      <td>${u.has_vehicle ? '🚗' : ''}</td>
      <td class="nowrap">${u.credit.blacklisted ? '<span class="badge bad">黑名单</span>' : `${u.credit.credit}/3${u.credit.restricted ? ' <span class="badge bad">限制</span>' : ''}`}</td>
      <td>${u.post_count}</td>
      <td>${u.request_count}</td>
      <td class="small muted">${fmtDate(u.created_at)}</td>
    </tr>`).join('');
  app.innerHTML = `${head}
    <form class="row" id="user-search" style="margin-bottom:12px">
      <input name="q" class="grow" placeholder="搜昵称或邮箱" value="${esc(q)}"><button class="btn" type="submit">搜索</button>
    </form>
    <div class="card" id="user-table">
      <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">删除所选用户</button></div>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th><input type="checkbox" data-all></th><th>用户</th><th>城市</th><th>车</th><th>信誉</th><th>帖子</th><th>申请</th><th>注册</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8" class="muted">没有用户</td></tr>'}</tbody>
      </table></div>
      <div class="small muted" style="margin-top:8px">共 ${users.length} 人（最多显示 300）</div>
    </div>`;
  document.getElementById('user-search').addEventListener('submit', (e) => {
    e.preventDefault();
    location.hash = `#/admin?tab=users&q=${encodeURIComponent(new FormData(e.target).get('q'))}`;
  });
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  bindBulk(document.getElementById('user-table'), {
    noun: '用户',
    describe: (ids) => {
      const posts = ids.reduce((s, id) => s + byId[id].post_count, 0);
      return `将删除 ${ids.length} 个用户，连同他们的 ${posts} 条帖子、所有申请、车辆、登录状态和二维码图片。`;
    },
    onDelete: async (ids) => {
      const r = await api('/admin/users/delete', { method: 'POST', body: { ids } });
      return `已删除 ${r.deleted.length} 个用户`;
    },
  });
}

async function adminPosts(head, query) {
  const params = new URLSearchParams();
  for (const k of ['status', 'city', 'q', 'user']) if (query.get(k)) params.set(k, query.get(k));
  const { posts } = await api(`/admin/posts?${params}`);
  const rows = posts.map((p) => `
    <tr>
      <td><input type="checkbox" data-sel="${p.id}"></td>
      <td><a href="#/post/${p.id}">${esc(p.origin)} → ${esc(p.destination)}</a><br><span class="small muted">${p.kind === 'driver' ? '🚗 车主' : '🙋 乘客'} · ${esc(cityName(p.city) || '—')}</span></td>
      <td><a href="#/admin/user/${p.owner.id}">${esc(p.owner.name)}</a>${devTag(p.owner.is_dev)}<br><span class="small muted">${esc(p.owner.email)}</span></td>
      <td class="small">${esc(fmtTime(p.depart_at))}</td>
      <td>${POST_STATUS[p.status]}</td>
      <td>${p.request_count}</td>
    </tr>`).join('');
  const sel = (name, opts, cur) => `<select name="${name}" class="pick">${opts.map(([v, l]) => `<option value="${v}" ${v === (cur || '') ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  app.innerHTML = `${head}
    <form class="pickers" id="post-filter" style="margin-bottom:12px">
      ${sel('status', [['', '全部状态'], ['open', '进行中'], ['past', '已过期'], ['closed', '已关闭']], query.get('status'))}
      ${sel('city', [['', '全部城市'], ...cities().map((c) => [c.code, c.name])], query.get('city'))}
      <input name="q" placeholder="搜路线 / 发帖人" value="${esc(query.get('q'))}" style="width:auto;flex:1;min-width:140px">
      ${query.get('user') ? `<input type="hidden" name="user" value="${esc(query.get('user'))}">` : ''}
      <button class="btn" type="submit">筛选</button>
    </form>
    <div class="card" id="post-table">
      <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">删除所选帖子</button></div>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th><input type="checkbox" data-all></th><th>路线</th><th>发帖人</th><th>出发</th><th>状态</th><th>申请</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="6" class="muted">没有帖子</td></tr>'}</tbody>
      </table></div>
      <div class="small muted" style="margin-top:8px">共 ${posts.length} 条（最多显示 300）</div>
    </div>`;
  const form = document.getElementById('post-filter');
  const go = () => {
    const q = new URLSearchParams([['tab', 'posts']]);
    for (const [k, v] of new FormData(form)) if (v) q.set(k, v);
    location.hash = `#/admin?${q}`;
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); go(); });
  form.querySelectorAll('select').forEach((s) => s.addEventListener('change', go));
  const byId = Object.fromEntries(posts.map((p) => [p.id, p]));
  bindBulk(document.getElementById('post-table'), {
    noun: '帖子',
    describe: (ids) => `将删除 ${ids.length} 条帖子，连同它们的 ${ids.reduce((s, id) => s + byId[id].request_count, 0)} 条申请。`,
    onDelete: async (ids) => {
      const r = await api('/admin/posts/delete', { method: 'POST', body: { ids } });
      return `已删除 ${r.posts} 条帖子、${r.requests} 条申请`;
    },
  });
}

const LOG_ACTIONS = {
  delete_user: '删除用户', delete_post: '删除帖子', force_logout: '强制下线',
  delete_report: '删除举报', reset_credit: '重置信誉 / 解除黑名单', blacklist_user: '拉入黑名单',
};

async function adminLogs() {
  const { logs } = await api('/admin/logs');
  if (!logs.length) return '<div class="card empty">还没有操作记录。</div>';
  return `<div class="stack">${logs.map((l) => {
    const s = l.summary || {};
    const detail = l.action === 'delete_post'
      ? `${esc(s.route)} · ${esc(s.owner_email)} · ${s.requests} 条申请`
      : l.action === 'delete_report'
      ? `${esc(s.reporter)} 举报 ${esc(s.reported)} · ${s.restored ? '已恢复被举报人 1 分' : '未改动分数'}`
      : `${esc(s.name)}（${esc(s.email)}）${l.action === 'delete_user' ? ` · ${s.posts} 条帖子 · ${s.requests} 条申请` : ''}`;
    return `<div class="card"><div class="row between"><strong>${LOG_ACTIONS[l.action] || esc(l.action)}</strong><span class="small muted">${esc(fmtTime(l.created_at))}</span></div>
      <div class="small" style="margin-top:4px">${detail}</div>
      <div class="small muted">操作人：${esc(l.admin_email)}</div></div>`;
  }).join('')}</div>`;
}

async function adminUserPage(id) {
  requireAdmin();
  const d = await api(`/admin/users/${id}`);
  const u = d.user;
  const v = d.vehicle;
  const postRows = d.posts.map((p) => `
    <tr><td><input type="checkbox" data-sel="${p.id}"></td>
      <td><a href="#/post/${p.id}">${esc(p.origin)} → ${esc(p.destination)}</a><br><span class="small muted">${p.kind === 'driver' ? '🚗 车主' : '🙋 乘客'} · ${esc(cityName(p.city) || '—')}</span></td>
      <td class="small">${esc(fmtTime(p.depart_at))}</td><td>${POST_STATUS[p.status]}</td><td>${p.request_count}</td></tr>`).join('');
  const reqRows = d.requests.map((r) => `
    <div class="row between"><span><a href="#/post/${r.post.id}">${esc(r.post.origin)} → ${esc(r.post.destination)}</a>
      <span class="small muted">· ${esc(r.post.owner_name)} · ${esc(fmtTime(r.post.depart_at))}</span></span>${REQ_STATUS[r.status] || ''}</div>`).join('');

  app.innerHTML = `
    <p><a href="#/admin?tab=users">← 返回用户列表</a></p>
    <div class="stack">
      <div class="card row" style="align-items:flex-start">
        ${avatar(u.avatar, u.name, 'lg')}
        <div class="grow">
          <h1 style="margin:0">${esc(u.name)}${devTag(u.is_dev, u.is_password)}${warnFlag(u.credit.warning)}</h1>
          <div class="muted small">${esc(u.email)} · 注册于 ${fmtDate(u.created_at)} · 登录中的设备 ${u.active_sessions}</div>
        </div>
        <div class="actions">
          <button class="btn sm" id="force-logout" ${u.active_sessions ? '' : 'disabled'}>强制下线</button>
          ${u.is_self ? '' : '<button class="btn sm danger" id="delete-user">删除用户</button>'}
        </div>
      </div>
      <div class="card">
        <dl class="kv">
          <dt>城市</dt><dd>${esc(cityName(u.city) || '—')}</dd>
          <dt>电话</dt><dd>${esc(u.phone || '—')}</dd>
          <dt>微信</dt><dd>${esc(u.wechat_id || '—')}${u.has_qr ? ' · 已上传二维码' : ''}</dd>
          <dt>简介</dt><dd>${esc(u.bio || '—')}</dd>
          <dt>信誉分</dt><dd>${creditDots(u.credit)} ${u.credit.credit}/3 ${creditBadge(u.credit)}${u.credit.ban_count ? ` · 已限制 ${u.credit.ban_count} 次` : ''}
            <div class="actions" style="margin-top:6px">
              ${u.credit.credit < 3 || u.credit.ban_count || u.credit.blacklisted ? '<button class="btn sm" data-credit="reset">重置信誉（解除限制/黑名单）</button>' : ''}
              ${u.credit.blacklisted || u.is_self ? '' : '<button class="btn sm danger" data-credit="blacklist">拉入黑名单</button>'}
            </div></dd>
          <dt>车辆</dt><dd>${v ? `${esc(v.make_model)}${v.color ? ` · ${esc(v.color)}` : ''} · ${v.seats} 座 · ${esc(v.plate)}` : '—'}</dd>
        </dl>
      </div>
      <div class="card" id="user-posts">
        <h2>发的帖子（${d.posts.length}）</h2>
        <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">删除所选帖子</button></div>
        ${d.posts.length ? `<div class="table-wrap"><table class="tbl">
          <thead><tr><th><input type="checkbox" data-all></th><th>路线</th><th>出发</th><th>状态</th><th>申请</th></tr></thead>
          <tbody>${postRows}</tbody></table></div>` : '<div class="muted">没有帖子</div>'}
      </div>
      <div class="card stack"><h2 style="margin:0">提交的申请（${d.requests.length}）</h2>${reqRows || '<div class="muted">没有申请</div>'}</div>
      <div class="card"><h2>相关举报（${d.reports.length}）</h2>
        ${d.reports.length ? `<div class="stack" id="user-reports">${d.reports.map((r) => adminReportCard(r, { selectable: false })).join('')}</div>` : '<div class="muted">没有举报</div>'}</div>
    </div>`;
  bindCreditButtons(u);
  bindReportDeletes();

  if (d.posts.length) {
    const byId = Object.fromEntries(d.posts.map((p) => [p.id, p]));
    bindBulk(document.getElementById('user-posts'), {
      noun: '帖子',
      describe: (ids) => `将删除 ${ids.length} 条帖子，连同它们的 ${ids.reduce((s, x) => s + byId[x].request_count, 0)} 条申请。`,
      onDelete: async (ids) => {
        const r = await api('/admin/posts/delete', { method: 'POST', body: { ids } });
        return `已删除 ${r.posts} 条帖子`;
      },
    });
  }
  document.getElementById('force-logout').addEventListener('click', async () => {
    if (!confirm(`让 ${u.name} 在所有设备上退出登录？（不会删除数据）`)) return;
    try { await api(`/admin/users/${u.id}/logout`, { method: 'POST' }); toast('已强制下线'); router(); }
    catch (err) { toast(err.message, true); }
  });
  document.getElementById('delete-user')?.addEventListener('click', async () => {
    if (!confirm(`将删除用户 ${u.name}（${u.email}），连同 ${d.posts.length} 条帖子、所有申请、车辆、登录状态和二维码图片。\n\n这是永久删除，无法撤销。确定吗？`)) return;
    try {
      await api('/admin/users/delete', { method: 'POST', body: { ids: [u.id] } });
      toast('用户已删除');
      location.hash = '#/admin?tab=users';
    } catch (err) { toast(err.message, true); }
  });
}

// ---------- admin: reports & credit ----------

const EFFECT_TEXT = { none: '未扣分（已是 0 分）', deduct: '扣 1 分', ban: '扣 1 分并限制使用', blacklist: '扣 1 分并拉黑' };

function adminReportCard(r, { selectable = true } = {}) {
  return `
    <div class="card report-card">
      <div class="row between">
        <span class="row" style="gap:8px">${selectable ? `<input type="checkbox" data-sel="${r.id}" style="width:auto">` : ''}
          <span><a href="#/admin/user/${r.reporter.id}">${esc(r.reporter.name || '?')}</a> 举报 <a href="#/admin/user/${r.reported.id}">${esc(r.reported.name || '?')}</a></span></span>
        ${r.status === 'appealed' ? '<span class="badge ok">已申诉</span>' : Date.parse(r.appeal_deadline) > Date.now() ? '<span class="badge warn">申诉期内</span>' : '<span class="badge bad">已生效</span>'}
      </div>
      <div class="small muted" style="margin-top:4px">${esc(r.reporter.email || '')} → ${esc(r.reported.email || '')} · ${esc(fmtTime(r.created_at))} · ${EFFECT_TEXT[r.effect] || esc(r.effect)}</div>
      <div style="margin-top:6px">${tripLine(r.trip)}</div>
      <div style="margin-top:6px;white-space:pre-wrap">“${esc(r.reason)}”</div>
      ${evidenceThumbs(r.evidence)}
      ${r.status === 'appealed' ? `<div class="appeal"><strong class="small">申诉（${esc(fmtTime(r.appealed_at))}）</strong><div style="white-space:pre-wrap">${esc(r.appeal_reason)}</div>${evidenceThumbs(r.appeal_evidence)}</div>` : ''}
      ${selectable ? '' : `<div class="actions" style="margin-top:8px"><button class="btn sm danger" data-del-report="${r.id}" data-active="${r.status === 'active' ? 1 : 0}">删除这条举报</button></div>`}
    </div>`;
}

const reportDeleteText = (n, active) => `将删除 ${n} 条举报和证据截图${active ? `，其中 ${active} 条还没申诉，删除后会给被举报人恢复 1 分` : ''}。`;

function bindReportDeletes() {
  app.querySelectorAll('[data-del-report]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`${reportDeleteText(1, Number(b.dataset.active))}\n\n这是永久删除，无法撤销。确定吗？`)) return;
    try {
      const r = await api('/admin/reports/delete', { method: 'POST', body: { ids: [b.dataset.delReport] } });
      toast(r.restored ? '已删除，并恢复了 1 分' : '已删除');
      router();
    } catch (err) { toast(err.message, true); }
  }));
}

function bindCreditButtons(u) {
  app.querySelectorAll('[data-credit]').forEach((b) => b.addEventListener('click', async () => {
    const action = b.dataset.credit;
    const text = action === 'reset'
      ? `把 ${u.name} 的信誉分重置为 3 分，并清除限制次数和黑名单？`
      : `把 ${u.name} 拉入黑名单？之后 TA 只能浏览，不能发帖或拼车，直到你重置信誉。`;
    if (!confirm(text)) return;
    try {
      await api(`/admin/users/${u.id}/credit`, { method: 'POST', body: { action } });
      toast(action === 'reset' ? '已重置' : '已拉黑');
      router();
    } catch (err) { toast(err.message, true); }
  }));
}

async function adminReports(head, query) {
  const status = query.get('status') || '';
  const { reports } = await api(`/admin/reports${status ? `?status=${status}` : ''}`);
  const opt = (v, l) => `<option value="${v}" ${v === status ? 'selected' : ''}>${l}</option>`;
  app.innerHTML = `${head}
    <div class="pickers" style="margin-bottom:12px">
      <select class="pick" id="report-status">${opt('', '全部举报')}${opt('active', '未申诉')}${opt('appealed', '已申诉')}</select>
      <span class="small muted">共 ${reports.length} 条（最多显示 300）</span>
    </div>
    <div id="report-list">
      <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">删除所选举报</button></div>
      ${reports.length ? `<label class="check small" style="margin-bottom:8px"><input type="checkbox" data-all> 全选</label>
        <div class="stack">${reports.map((r) => adminReportCard(r)).join('')}</div>` : '<div class="card empty">没有举报。</div>'}
    </div>`;
  document.getElementById('report-status').addEventListener('change', (e) => {
    location.hash = `#/admin?tab=reports${e.target.value ? `&status=${e.target.value}` : ''}`;
  });
  const byId = Object.fromEntries(reports.map((r) => [r.id, r]));
  bindBulk(document.getElementById('report-list'), {
    noun: '举报',
    describe: (ids) => reportDeleteText(ids.length, ids.filter((id) => byId[id].status === 'active').length),
    onDelete: async (ids) => {
      const r = await api('/admin/reports/delete', { method: 'POST', body: { ids } });
      return `已删除 ${r.deleted} 条举报${r.restored ? `，恢复了 ${r.restored} 人次的分数` : ''}`;
    },
  });
}

async function adminBlacklist(head) {
  const { users } = await api('/admin/blacklist');
  const rows = users.map((u) => `
    <tr>
      <td><a href="#/admin/user/${u.id}" class="row" style="gap:8px;flex-wrap:nowrap">${avatar(u.avatar, u.name)}<span>${esc(u.name)}${devTag(u.is_dev, u.is_password)}<br><span class="small muted">${esc(u.email)}</span></span></a></td>
      <td class="nowrap">${creditDots(u.credit)} ${u.credit.credit}/3</td>
      <td>${creditBadge(u.credit)}</td>
      <td>${u.credit.ban_count}</td>
      <td>${u.report_count}</td>
      <td class="nowrap small muted">${u.credit.next_recover_at && !u.credit.blacklisted ? esc(fmtTime(u.credit.next_recover_at)) : '—'}</td>
      <td><button class="btn sm" data-reset="${u.id}" data-name="${esc(u.name)}">重置</button></td>
    </tr>`).join('');
  app.innerHTML = `${head}
    <p class="small muted" style="margin-top:0">信誉分不满、被限制使用过或在黑名单里的用户。「重置」会恢复 3 分，并清除限制次数和黑名单。要拉黑某人，到用户详情页操作。</p>
    <div class="card"><div class="table-wrap"><table class="tbl">
      <thead><tr><th>用户</th><th>信誉分</th><th>状态</th><th>限制次数</th><th>被举报</th><th>下次恢复</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="7" class="muted">没有信誉异常的用户 🎉</td></tr>'}</tbody>
    </table></div></div>`;
  app.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`把 ${b.dataset.name} 的信誉分重置为 3 分，并清除限制次数和黑名单？`)) return;
    try { await api(`/admin/users/${b.dataset.reset}/credit`, { method: 'POST', body: { action: 'reset' } }); toast('已重置'); router(); }
    catch (err) { toast(err.message, true); }
  }));
}

// ---------- boot ----------

window.addEventListener('hashchange', router);
(async () => {
  try { await loadMe(); } catch { /* offline or server error: continue as guest */ }
  router();
})();
