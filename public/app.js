// CarpoolBuddy front end: a small hash-routed single page app, no build step.
// UI text is bilingual: L('中文', 'English') picks the current language (see i18n.js).

import { L, lang, setLang, trMsg, MONTHS } from './i18n.js';

const app = document.getElementById('app');
const nav = document.getElementById('nav');
const langToggle = document.getElementById('lang-toggle');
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
    const err = new Error(trMsg(data.error) || L(`请求失败（${res.status}）`, `Request failed (${res.status})`));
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
const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function fmtTime(iso) {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const same = (a, b) => a.toDateString() === b.toDateString();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const otherYear = d.getFullYear() !== today.getFullYear();
  if (lang === 'en') {
    let day = `${WEEK_EN[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}${otherYear ? `, ${d.getFullYear()}` : ''}`;
    if (same(d, today)) day = `Today, ${day}`;
    else if (same(d, tomorrow)) day = `Tomorrow, ${day}`;
    return `${day} ${hm}`;
  }
  let day = `${d.getMonth() + 1}月${d.getDate()}日 周${WEEK[d.getDay()]}`;
  if (same(d, today)) day = `今天 ${day}`;
  else if (same(d, tomorrow)) day = `明天 ${day}`;
  if (otherYear) day = `${d.getFullYear()}年${day}`;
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
  ? `<span class="badge driver">${L('🚗 车主 · 找乘客', '🚗 Driver · seeking riders')}</span>`
  : `<span class="badge rider">${L('🙋 乘客 · 找车', '🙋 Rider · needs a ride')}</span>`);

const peopleText = (n) => L(`${n} 人`, `${n} ${n === 1 ? 'person' : 'people'}`);

function seatsText(p) {
  if (p.kind === 'driver') {
    return p.seats_left > 0
      ? L(`剩 ${p.seats_left} 座（共 ${p.seats}）`, `${p.seats_left} of ${p.seats} seats left`)
      : L('已满座', 'Full');
  }
  return peopleText(p.seats);
}

function postStatusBadge(p) {
  if (p.status === 'closed') return `<span class="badge gray">${L('已关闭', 'Closed')}</span>`;
  if (isPast(p.depart_at)) return `<span class="badge gray">${L('已过期', 'Expired')}</span>`;
  if (p.kind === 'driver' && p.seats_left === 0) return `<span class="badge warn">${L('已满座', 'Full')}</span>`;
  return `<span class="badge ok">${L('进行中', 'Open')}</span>`;
}

const reqStatus = (s) => ({
  pending: `<span class="badge warn">${L('等待确认', 'Pending')}</span>`,
  accepted: `<span class="badge ok">${L('已确认', 'Confirmed')}</span>`,
  declined: `<span class="badge bad">${L('已婉拒', 'Declined')}</span>`,
  cancelled: `<span class="badge gray">${L('已取消', 'Cancelled')}</span>`,
}[s] || '');

function contactBlock(c, title = L('联系方式', 'Contact')) {
  if (!c) return '';
  const parts = [];
  if (c.phone) parts.push(`<div>📞 ${L('电话：', 'Phone: ')}<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a></div>`);
  if (c.wechat_id) {
    parts.push(`<div>💬 ${L('微信：', 'WeChat: ')}<strong>${esc(c.wechat_id)}</strong>
      <button class="btn sm" data-copy="${esc(c.wechat_id)}">${L('复制', 'Copy')}</button></div>`);
  }
  if (c.qr_url) parts.push(`<div><img class="qr" src="${esc(c.qr_url)}" alt="${L('微信二维码', 'WeChat QR code')}"></div>`);
  if (!parts.length) parts.push(`<div class="muted">${L('对方还没填写联系方式', 'No contact info yet')}</div>`);
  return `<div class="contact"><strong>${esc(title)}</strong>${parts.join('')}</div>`;
}

// ---------- credit ----------

const warnText = () => L('⚠️ 该用户有多次违约记录，拼车前请多确认', '⚠️ This user has several no-show reports. Double-check before riding together.');
const REPORT_WINDOW_MS = 3 * 86400_000;

/** Small warning icon next to a low-credit user's name; hover, focus or tap shows why. */
function warnFlag(flag) {
  if (!flag) return '';
  return `<span class="warn-flag" tabindex="0" role="img" aria-label="${warnText()}" data-tip="${warnText()}">⚠️</span>`;
}

function creditDots(c) {
  return `<span class="dots" aria-label="${L('信誉分', 'Credit')} ${c.credit}/${c.max}">${'●'.repeat(c.credit)}<span class="off">${'●'.repeat(c.max - c.credit)}</span></span>`;
}

function creditBadge(c) {
  if (c.blacklisted) return `<span class="badge bad">${L('黑名单', 'Blacklisted')}</span>`;
  if (c.banned_until) return `<span class="badge bad">${L(`限制使用至 ${esc(fmtTime(c.banned_until))}`, `Restricted until ${esc(fmtTime(c.banned_until))}`)}</span>`;
  if (c.credit <= 1) return `<span class="badge warn">${L('信誉偏低', 'Low credit')}</span>`;
  return `<span class="badge ok">${L('正常', 'Good')}</span>`;
}

const isRestricted = () => !!state.me?.credit?.restricted;

function restrictedNotice() {
  const c = state.me.credit;
  const more = `<a href="#/credit">${L('查看详情', 'Details')}</a>`;
  return c.blacklisted
    ? `<div class="notice bad">${L('⛔ 你的账号因多次违约已被拉入黑名单，只能浏览，不能发帖或拼车。', '⛔ Your account is blacklisted for repeated no-shows. You can browse, but not post or carpool.')}${more}</div>`
    : `<div class="notice bad">${L(`⛔ 你的信誉分已扣完，${esc(fmtTime(c.banned_until))} 前只能浏览，不能发帖或拼车。`, `⛔ Your credit score is 0. Until ${esc(fmtTime(c.banned_until))} you can browse, but not post or carpool.`)}${more}</div>`;
}

/** Site-wide banner: restricted account, or reports waiting for an appeal. */
function renderBanner() {
  const el = document.getElementById('banner');
  if (!el) return;
  let html = '';
  if (state.me && isRestricted()) html = restrictedNotice();
  else if (state.me?.open_appeals) {
    const n = state.me.open_appeals;
    html = `<div class="notice">${L(
      `⚠️ 你被举报违约 ${n} 次，信誉分已扣除。举报后 2 天内可以上传截图申诉，申诉后马上恢复。`,
      `⚠️ You were reported for ${n === 1 ? 'a no-show' : `${n} no-shows`} and lost credit. You have 2 days to appeal with screenshots; an appeal restores the point right away.`,
    )}<a href="#/credit">${L('去申诉 →', 'Appeal →')}</a></div>`;
  }
  el.innerHTML = html;
  el.hidden = !html;
}

// ---------- cities ----------

const CITY_KEY = 'cb_city';
const cities = () => state.config.cities || [];
const cityName = (code) => {
  const c = cities().find((x) => x.code === code);
  return c ? L(c.name, c.en || c.name) : '';
};

function cityOptions(selected, placeholder) {
  return (placeholder !== undefined ? `<option value="">${esc(placeholder)}</option>` : '')
    + cities().map((c) => `<option value="${c.code}" ${c.code === selected ? 'selected' : ''}>${esc(cityName(c.code))}</option>`).join('');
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
const categoryName = (c) => L(c.name, c.en || c.name);
const resortByCode = (code) => (state.config.resorts || []).find((r) => r.code === code);
const resortName = (r) => (r.zh && lang !== 'en' ? `${r.name} ${r.zh}` : r.name);

function driveText(min) {
  if (min < 60) return L(`约 ${min} 分钟`, `~${min} min`);
  const h = Math.round((min / 60) * 2) / 2;
  return L(`约 ${h} 小时`, `~${h} h`);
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
    + (withOther ? `<option value="${OTHER_RESORT}" ${selected === OTHER_RESORT ? 'selected' : ''}>${L('其他雪场（手动填写）', 'Other resort (type it in)')}</option>` : '');
}

/** Destination label for a post: the resort's full name if it has one. */
function destText(p) {
  const r = p.resort && resortByCode(p.resort);
  return r ? resortName(r) : p.destination;
}

function categoryBadge(p) {
  const c = category(p.category);
  return c ? `<span class="badge gray">${c.icon} ${esc(categoryName(c))}</span>` : '';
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
  document.title = L('CarpoolBuddy 拼车', 'CarpoolBuddy');
  const link = (href, label, match) =>
    `<a href="${href}" class="${match ? 'active' : ''}">${label}</a>`;
  if (langToggle) {
    langToggle.textContent = L('EN', '中');
    langToggle.title = L('Switch to English', '切换到中文');
    langToggle.setAttribute('aria-label', langToggle.title);
  }
  if (!state.me) {
    nav.innerHTML = link('#/', L('找车 / 找人', 'Browse'), path === '/')
      + link('#/login', L('登录', 'Log in'), path === '/login');
    return;
  }
  nav.innerHTML = link('#/', L('找车 / 找人', 'Browse'), path === '/')
    + link('#/new', L('发布', 'Post'), path === '/new')
    + link('#/trips', L('我的行程', 'Trips'), path === '/trips')
    + link('#/mine', L('我的帖子', 'My posts'), path === '/mine')
    + (state.me.is_admin ? link('#/admin', L('管理', 'Admin'), path.startsWith('/admin')) : '')
    + `<a href="#/me" class="${path === '/me' ? 'active' : ''}" title="${L('我的资料', 'My profile')}">${avatar(state.me.avatar_url, state.me.display_name)}</a>`;
}

langToggle?.addEventListener('click', () => {
  setLang(lang === 'en' ? 'zh' : 'en');
  router();
});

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
    app.innerHTML = `<div class="empty">${L('加载中…', 'Loading…')}</div>`;
    try {
      const html = await fn(m);
      if (seq !== renderSeq) return; // a newer navigation happened
      if (typeof html === 'string') app.innerHTML = html;
      window.scrollTo(0, 0);
    } catch (err) {
      if (seq !== renderSeq) return;
      if (err.status === 401) { location.hash = '#/login'; return; }
      app.innerHTML = `<div class="card empty">😕 ${esc(err.message)}<br><br><a href="#/">${L('回首页', 'Back to home')}</a></div>`;
    }
    return;
  }
  app.innerHTML = `<div class="card empty">${L('页面不存在。', 'Page not found.')}<a href="#/">${L('回首页', 'Back to home')}</a></div>`;
}

function requireLogin() {
  if (!state.me) {
    location.hash = '#/login';
    const e = new Error(L('请先登录', 'Please log in first')); e.status = 401; throw e;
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
    try { await navigator.clipboard.writeText(copy.dataset.copy); toast(L('已复制', 'Copied')); }
    catch { toast(L('复制失败，请手动选择', "Couldn't copy, please select it manually"), true); }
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

  const empty = city
    ? L(`${esc(cityName(city))}暂时没有符合条件的行程。<br>要不你先发一个？`, `No matching trips in ${esc(cityName(city))} yet.<br>Why not post one?`)
    : L('暂时没有符合条件的行程。<br>要不你先发一个？', 'No matching trips yet.<br>Why not post one?');

  app.innerHTML = `
    <section class="hero">
      <h1>${L('一起拼车，省钱又热闹', 'Share the ride, split the cost')}</h1>
      <div class="muted">${L('车主发布空座，乘客发布行程，双方互相选择，确认后交换联系方式。', 'Drivers post free seats, riders post trips. Pick each other, and contact details are shared once both sides confirm.')}</div>
    </section>
    <form class="filters" id="filters">
      <div class="pickers">
        <label class="city-pick">📍
          <select name="city" id="city-select" aria-label="${L('城市', 'City')}">${cityOptions(city, L('全部城市', 'All cities'))}</select>
        </label>
        <select name="category" class="pick" aria-label="${L('类别', 'Category')}">
          <option value="">${L('全部类别', 'All categories')}</option>
          ${categories().map((c) => `<option value="${c.code}" ${c.code === cat ? 'selected' : ''}>${c.icon} ${esc(categoryName(c))}</option>`).join('')}
        </select>
        ${city ? `<select name="resort" class="pick" aria-label="${L('雪场', 'Resort')}">
          ${resortOptions(city, resort, { placeholder: L('全部雪场', 'All resorts'), withOther: true })}
        </select>` : ''}
      </div>
      <div class="row between">
        <div class="seg" role="tablist">
          ${segBtn('', L('全部', 'All'))}${segBtn('driver', L('🚗 车主发布', '🚗 Drivers'))}${segBtn('rider', L('🙋 乘客发布', '🙋 Riders'))}
        </div>
        ${state.me ? `<a class="btn primary" href="#/new">${L('＋ 发布行程', '+ Post a trip')}</a>` : `<a class="btn primary" href="#/login">${L('登录后发布', 'Log in to post')}</a>`}
      </div>
      <div class="inputs">
        <input name="from" placeholder="${L('出发地关键词', 'From (keyword)')}" value="${esc(from)}">
        <input name="to" placeholder="${L('目的地关键词', 'To (keyword)')}" value="${esc(to)}">
        <input name="date" type="date" value="${esc(date)}" aria-label="${L('日期', 'Date')}">
        <button class="btn" type="submit">${L('搜索', 'Search')}</button>
      </div>
    </form>
    <div class="stack">
      ${cards || `<div class="card empty">${empty}</div>`}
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
      <strong>${L('本地开发登录', 'Local dev login')}</strong>${L('（只在 localhost 且 DEV_LOGIN=1 时出现）', ' (only on localhost with DEV_LOGIN=1)')}
      <div class="actions" style="margin-top:8px">
        ${['Alice', 'Bob', 'Carol'].map((n) => `<a class="btn sm" href="/auth/dev?name=${n}">${L(`以 ${n} 登录`, `Log in as ${n}`)}</a>`).join('')}
      </div>
    </div>` : '';
  const google = state.config.googleConfigured === false ? '' : `
    <div class="divider"><span>${L('或者', 'or')}</span></div>
    <a class="btn block google-btn" href="${loginUrl()}">
      <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
      ${L('使用 Google 登录', 'Sign in with Google')}
    </a>`;
  const reg = mode === 'register';
  app.innerHTML = `
    <div class="card login-box">
      <img src="/icon.svg" alt="" style="width:96px;height:83px;margin:0 auto 4px;display:block">
      <h1>${reg ? L('注册 CarpoolBuddy', 'Join CarpoolBuddy') : L('登录 CarpoolBuddy', 'Log in to CarpoolBuddy')}</h1>
      <div class="seg" style="margin-bottom:14px">
        <button type="button" class="${reg ? '' : 'on'}" onclick="location.hash='#/login'">${L('邮箱登录', 'Log in')}</button>
        <button type="button" class="${reg ? 'on' : ''}" onclick="location.hash='#/login?mode=register'">${L('注册新账号', 'Sign up')}</button>
      </div>
      <form class="form" id="pw-form" style="text-align:left">
        ${reg ? `<label class="field">${L('昵称', 'Nickname')} <span class="hint">${L('可选，之后也能改', 'Optional, you can change it later')}</span><input name="display_name" maxlength="40" autocomplete="nickname"></label>` : ''}
        <label class="field">${L('邮箱', 'Email')}<input name="email" type="email" required maxlength="120" autocomplete="email"></label>
        <label class="field">${L('密码', 'Password')}${reg ? ` <span class="hint">${L('至少 8 位', 'At least 8 characters')}</span>` : ''}
          <input name="password" type="password" required minlength="${reg ? 8 : 1}" maxlength="128"
            autocomplete="${reg ? 'new-password' : 'current-password'}"></label>
        <button class="btn primary block" type="submit">${reg ? L('注册并登录', 'Sign up and log in') : L('登录', 'Log in')}</button>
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
      if (!res.ok) throw new Error(trMsg(data.error) || L('登录失败', 'Login failed'));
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
  const cat = category(p.category);
  const drive = p.resort && resortByCode(p.resort)?.drive[p.city];

  const info = `
    <div class="card">
      <div class="row between">${kindBadge(p.kind)}${postStatusBadge(p)}</div>
      <h1 style="margin:10px 0 14px">${esc(p.origin)}<span class="arrow">→</span>${esc(destText(p))}</h1>
      <dl class="kv">
        ${cat ? `<dt>${L('类别', 'Category')}</dt><dd>${cat.icon} ${esc(categoryName(cat))}</dd>` : ''}
        ${p.city ? `<dt>${L('城市', 'City')}</dt><dd>📍 ${esc(cityName(p.city))}</dd>` : ''}
        ${drive ? `<dt>${L('车程', 'Drive')}</dt><dd>${driveText(drive)}${L(`（从${esc(cityName(p.city))}市区出发）`, ` (from downtown ${esc(cityName(p.city))})`)}</dd>` : ''}
        <dt>${L('出发时间', 'Departs')}</dt><dd>${esc(fmtTime(p.depart_at))}</dd>
        <dt>${p.kind === 'driver' ? L('座位', 'Seats') : L('人数', 'People')}</dt><dd>${esc(seatsText(p))}</dd>
        ${p.price ? `<dt>${L('价格', 'Price')}</dt><dd>${esc(p.price)}</dd>` : ''}
        ${p.vehicle ? `<dt>${L('车辆', 'Car')}</dt><dd>${esc(p.vehicle.model)}${p.vehicle.color ? ` · ${esc(p.vehicle.color)}` : ''}${p.vehicle.plate ? ` · ${L('车牌', 'Plate')} <strong>${esc(p.vehicle.plate)}</strong>` : ''}</dd>` : ''}
        ${p.notes ? `<dt>${L('备注', 'Notes')}</dt><dd style="white-space:pre-wrap">${esc(p.notes)}</dd>` : ''}
        <dt>${L('发布人', 'Posted by')}</dt><dd class="row" style="gap:8px">${avatar(p.owner.avatar, p.owner.name)} ${esc(p.owner.name)}${warnFlag(p.owner.warning)}</dd>
      </dl>
    </div>`;

  let side = '';
  if (!v) {
    side = `<div class="card"><p>${p.kind === 'driver' ? L('登录后可以申请搭车。', 'Log in to request a seat.') : L('登录后可以提供顺路车。', 'Log in to offer a ride.')}</p><a class="btn primary" href="#/login">${L('登录', 'Log in')}</a></div>`;
  } else if (v.is_owner) {
    side = ownerPanel(p, data.requests || []);
  } else {
    side = visitorPanel(p, data, past);
  }

  app.innerHTML = `<div class="stack">${info}${side}</div>`;
  bindPostPage(p, data);
}

const contactTitle = (name) => L(`${name} 的联系方式`, `${name}'s contact`);

function ownerPanel(p, requests) {
  const closed = p.status === 'closed';
  const past = isPast(p.depart_at);
  const reqHtml = requests.length ? requests.map((r) => `
    <div class="req">
      <div class="row between">
        <div class="row" style="gap:8px">${avatar(r.user.avatar, r.user.name)}<strong>${esc(r.user.name)}</strong>${warnFlag(r.user.warning)}
          ${p.kind === 'driver' ? `<span class="muted small">${peopleText(r.seats)}</span>` : ''}</div>
        ${reqStatus(r.status)}
      </div>
      ${r.vehicle ? `<div class="small muted" style="margin-top:6px">🚙 ${esc(r.vehicle.model)}${r.vehicle.color ? ` · ${esc(r.vehicle.color)}` : ''}${r.vehicle.plate ? ` · ${L('车牌', 'Plate')} ${esc(r.vehicle.plate)}` : ''}</div>` : ''}
      ${r.user.bio ? `<div class="small muted" style="margin-top:4px">${esc(r.user.bio)}</div>` : ''}
      ${r.message ? `<div style="margin-top:6px">“${esc(r.message)}”</div>` : ''}
      ${r.contact ? `<div style="margin-top:8px">${contactBlock(r.contact, contactTitle(r.user.name))}</div>` : ''}
      <div class="actions" style="margin-top:8px">
        ${r.status === 'pending' ? `
          <button class="btn sm primary" data-req="${r.id}" data-act="accept">${L('接受', 'Accept')}</button>
          <button class="btn sm danger" data-req="${r.id}" data-act="decline">${L('婉拒', 'Decline')}</button>` : ''}
        ${r.status === 'accepted' ? `<button class="btn sm danger" data-req="${r.id}" data-act="decline">${L('取消这位', 'Remove')}</button>` : ''}
      </div>
    </div>`).join('') : `<div class="muted">${L('还没有人申请。', 'No requests yet.')}</div>`;

  return `
    <div class="card">
      <h2>${L('管理我的帖子', 'Manage my post')}</h2>
      ${past ? `<div class="notice" style="margin-bottom:10px">${L('出发时间已过。可以「再发一次」，换个时间重新发布。', 'The departure time has passed. Use "Post again" to repost with a new time.')}</div>` : ''}
      <div class="actions">
        <a class="btn" href="#/edit/${p.id}">${L('✏️ 编辑', '✏️ Edit')}</a>
        <a class="btn" href="#/new?from=${p.id}">${L('🔁 再发一次', '🔁 Post again')}</a>
        ${closed
          ? (!past ? `<button class="btn" id="reopen">${L('重新开放', 'Reopen')}</button>` : '')
          : `<button class="btn" id="close">${L('关闭帖子', 'Close post')}</button>`}
        <button class="btn danger" id="delete">${L('删除', 'Delete')}</button>
      </div>
    </div>
    <div class="card">
      <h2>${p.kind === 'driver' ? L('搭车申请', 'Seat requests') : L('愿意载你的车主', 'Drivers offering a ride')}${L(`（${requests.length}）`, ` (${requests.length})`)}</h2>
      ${reqHtml}
    </div>`;
}

function visitorPanel(p, data, past) {
  const r = data.my_request;
  const driverPost = p.kind === 'driver';
  const actionWord = driverPost ? L('申请搭车', 'Request a seat') : L('我可以载你', 'Offer a ride');
  if (r && (r.status === 'pending' || r.status === 'accepted')) {
    return `
      <div class="card">
        <div class="row between"><h2 style="margin:0">${driverPost ? L('我的申请', 'My request') : L('我的邀约', 'My offer')}</h2>${reqStatus(r.status)}</div>
        ${r.message ? `<p>“${esc(r.message)}”</p>` : ''}
        ${r.status === 'pending' ? `<p class="muted">${L('等对方确认后，你们就能看到彼此的联系方式。', "Once they confirm, you'll both see each other's contact details.")}</p>` : ''}
        ${r.status === 'accepted' ? contactBlock(data.owner_contact, contactTitle(p.owner.name)) : ''}
        <div class="actions" style="margin-top:10px">
          <button class="btn danger sm" data-req="${r.id}" data-act="cancel">${driverPost ? L('取消申请', 'Cancel request') : L('取消邀约', 'Cancel offer')}</button>
        </div>
      </div>`;
  }
  if (r && r.status === 'declined') {
    return `<div class="card"><div class="row between"><span>${L('对方婉拒了你的申请。', 'Your request was declined.')}</span>${reqStatus('declined')}</div></div>`;
  }
  if (p.status !== 'open' || past) {
    return `<div class="card muted">${L('这个帖子已经关闭或过期了。', 'This post is closed or expired.')}</div>`;
  }
  if (driverPost && p.seats_left === 0) {
    return `<div class="card muted">${L('已经满座了。', 'This ride is full.')}</div>`;
  }
  if (isRestricted()) return `<div class="card">${restrictedNotice()}</div>`;
  const profileLink = `<a href="#/me">${L('我的资料', 'My profile')}</a>`;
  if (!profileComplete()) {
    return `<div class="card"><div class="notice">${L(`先在 ${profileLink} 里填写电话或微信号，再来${actionWord}。`, `Add a phone number or WeChat ID in ${profileLink} first.`)}</div></div>`;
  }
  if (p.kind === 'rider' && !data.viewer.has_vehicle) {
    return `<div class="card"><div class="notice">${L(`要载这位乘客，请先在 ${profileLink} 里添加车辆信息。`, `To give this rider a lift, add your car in ${profileLink} first.`)}</div></div>`;
  }
  const seatOptions = driverPost
    ? Array.from({ length: p.seats_left }, (_, i) => `<option value="${i + 1}">${peopleText(i + 1)}</option>`).join('')
    : '';
  return `
    <form class="card form" id="request-form">
      <h2 style="margin:0">${actionWord}</h2>
      ${driverPost ? `<label class="field">${L('人数', 'People')}<select name="seats">${seatOptions}</select></label>` : ''}
      <label class="field">${L('给对方留言', 'Message')} <span class="hint">${L('可选，比如具体上车点、行李多少', 'Optional, e.g. pickup spot, how much luggage')}</span>
        <textarea name="message" maxlength="300" placeholder="${L('你好，我想...', 'Hi, I would like to...')}"></textarea></label>
      <div><button class="btn primary" type="submit">${actionWord}</button></div>
      <div class="small muted">${L('对方接受后，双方可以看到彼此的电话、微信和二维码。', "Once accepted, you'll both see each other's phone, WeChat and QR code.")}</div>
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
        toast(L('已发送，等对方确认', 'Sent — waiting for them to confirm'));
        reload();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    });
  }
  app.querySelectorAll('[data-req]').forEach((b) => b.addEventListener('click', async () => {
    const act = b.dataset.act;
    const confirmText = {
      decline: L('确定婉拒/取消这位吗？', 'Decline / remove this person?'),
      cancel: L('确定取消吗？', 'Cancel it?'),
    }[act];
    if (confirmText && !confirm(confirmText)) return;
    b.disabled = true;
    try {
      await api(`/requests/${b.dataset.req}/${act}`, { method: 'POST' });
      toast({
        accept: L('已接受，可以联系对方了', 'Accepted — you can contact them now'),
        decline: L('已处理', 'Done'),
        cancel: L('已取消', 'Cancelled'),
      }[act]);
      reload();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  }));
  const on = (id, fn) => document.getElementById(id)?.addEventListener('click', fn);
  const setStatus = async (status) => {
    try {
      await api(`/posts/${p.id}/status`, { method: 'POST', body: { status } });
      toast(status === 'open' ? L('已重新开放', 'Reopened') : L('已关闭', 'Closed'));
      reload();
    } catch (err) { toast(err.message, true); }
  };
  on('close', () => setStatus('closed'));
  on('reopen', () => setStatus('open'));
  on('delete', async () => {
    if (!confirm(L('删除后无法恢复，相关申请也会一起删除。确定删除？', 'This permanently deletes the post and its requests. Delete it?'))) return;
    try { await api(`/posts/${p.id}`, { method: 'DELETE' }); toast(L('已删除', 'Deleted')); location.hash = '#/mine'; }
    catch (err) { toast(err.message, true); }
  });
}

async function formPage({ editId, query }) {
  requireLogin();
  let base = null;
  let mode = 'new';
  if (editId) {
    const d = await api(`/posts/${editId}`);
    if (!d.viewer?.is_owner) throw new Error(L('只能编辑自己的帖子', 'You can only edit your own posts'));
    base = d.post; mode = 'edit';
  } else if (query?.get('from')) {
    const d = await api(`/posts/${query.get('from')}`);
    base = d.post; mode = 'repost';
  }
  if (isRestricted()) return `<h1>${L('发布行程', 'Post a trip')}</h1>${restrictedNotice()}`;
  const hasVehicle = !!state.vehicle;
  let kind = base?.kind || query?.get('kind') || (hasVehicle ? 'driver' : 'rider');
  if (kind === 'driver' && !hasVehicle && mode !== 'edit') kind = 'rider';

  const title = {
    new: L('发布行程', 'Post a trip'), edit: L('编辑帖子', 'Edit post'), repost: L('再发一次', 'Post again'),
  }[mode];
  const departValue = mode === 'edit' && base ? toLocalInput(base.depart_at) : '';
  const minValue = toLocalInput(new Date().toISOString());
  const defaultCity = base?.city || currentCity(new URLSearchParams()) || state.me.city || '';
  const defaultCategory = base?.category || categories()[0]?.code;
  // An existing post without a resort code used a typed destination ("other").
  let selectedResort = base ? (base.resort || (base.category === 'ski' ? OTHER_RESORT : '')) : '';
  const profileLink = `<a href="#/me">${L('我的资料', 'My profile')}</a>`;

  app.innerHTML = `
    <h1>${title}</h1>
    ${!profileComplete() ? `<div class="notice" style="margin-bottom:12px">${L(`发布前请先在 ${profileLink} 里填写电话或微信号。`, `Add a phone number or WeChat ID in ${profileLink} before posting.`)}</div>` : ''}
    ${mode === 'repost' ? `<div class="notice info" style="margin-bottom:12px">${L(`已帮你填好上次的内容（上次出发：${esc(fmtTime(base.depart_at))}），改一下时间就能发布。`, `Filled in from your last post (departed ${esc(fmtTime(base.depart_at))}). Just change the time and post.`)}</div>` : ''}
    ${mode === 'edit' && isPast(base.depart_at) ? `<div class="notice" style="margin-bottom:12px">${L('原出发时间已过，请改成新的时间。', 'The original departure time has passed. Please pick a new time.')}</div>` : ''}
    <form class="card form" id="post-form">
      <div>
        <div class="field" style="margin-bottom:6px;font-weight:500">${L('我是', 'I am a')}</div>
        <div class="seg" id="kind-seg">
          <button type="button" data-kind="driver" ${!hasVehicle || mode === 'edit' ? 'disabled' : ''} class="${kind === 'driver' ? 'on' : ''}">${L('🚗 车主，找乘客', '🚗 Driver, seeking riders')}</button>
          <button type="button" data-kind="rider" ${mode === 'edit' ? 'disabled' : ''} class="${kind === 'rider' ? 'on' : ''}">${L('🙋 乘客，找车', '🙋 Rider, need a ride')}</button>
        </div>
        ${!hasVehicle && mode !== 'edit' ? `<div class="small muted" style="margin-top:6px">${L(`想以车主身份发布？先去 ${profileLink} 添加车辆。`, `Want to post as a driver? Add your car in ${profileLink} first.`)}</div>` : ''}
      </div>
      <div class="two">
        <label class="field">${L('类别', 'Category')}
          <select name="category" required>${categories().map((c) => `<option value="${c.code}" ${c.code === defaultCategory ? 'selected' : ''}>${c.icon} ${esc(categoryName(c))}</option>`).join('')}</select></label>
        <label class="field">${L('城市', 'City')} <span class="hint">${L('按出发城市选', 'The city you leave from')}</span>
          <select name="city" required>${cityOptions(defaultCity, L('请选择城市', 'Choose a city'))}</select></label>
      </div>
      <label class="field" id="resort-field">${L('雪场', 'Resort')} <span class="hint">${L('按车程从近到远排列', 'Sorted by driving time')}</span>
        <select name="resort" required></select></label>
      <div class="two">
        <label class="field">${L('出发地', 'From')}<input name="origin" required maxlength="80" placeholder="${L('例如：UofT 圣乔治校区', 'e.g. UofT St. George campus')}" value="${esc(base?.origin)}"></label>
        <label class="field" id="dest-field"><span id="dest-label">${L('目的地', 'To')}</span><input name="destination" maxlength="80" value="${esc(base && !base.resort ? base.destination : '')}"></label>
      </div>
      <div class="two">
        <label class="field">${L('出发时间', 'Departure time')}<input name="depart_at" type="datetime-local" required min="${minValue}" value="${departValue}"></label>
        <label class="field"><span id="seats-label"></span><input name="seats" type="number" required min="1" value="${esc(base?.seats ?? 1)}"></label>
      </div>
      <label class="field">${L('价格', 'Price')} <span class="hint">${L('可选，例如「$20/人」「AA 油费」「面议」', 'Optional, e.g. "$20 each", "split gas", "negotiable"')}</span>
        <input name="price" maxlength="40" value="${esc(base?.price)}"></label>
      <label class="field">${L('备注', 'Notes')} <span class="hint">${L('可选，上车点、行李、是否可以中途停靠等', 'Optional: pickup spot, luggage, stops on the way…')}</span>
        <textarea name="notes" maxlength="500">${esc(base?.notes)}</textarea></label>
      <div class="actions">
        <button class="btn primary" type="submit">${mode === 'edit' ? L('保存修改', 'Save changes') : L('发布', 'Post')}</button>
        <a class="btn" href="${mode === 'edit' ? `#/post/${base.id}` : '#/'}">${L('取消', 'Cancel')}</a>
      </div>
    </form>`;

  const form = document.getElementById('post-form');
  const seatsInput = form.elements.seats;
  const applyKind = () => {
    form.querySelectorAll('#kind-seg button').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));
    const max = kind === 'driver' ? (state.vehicle?.seats || 8) : 8;
    document.getElementById('seats-label').innerHTML = kind === 'driver'
      ? `${L('空座数', 'Free seats')} <span class="hint">${L(`最多 ${max}（按你的车辆设置）`, `Up to ${max} (from your car settings)`)}</span>`
      : `${L('人数', 'People')} <span class="hint">${L('一共几个人坐车', 'How many of you are riding')}</span>`;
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
        placeholder: city ? L('请选择雪场', 'Choose a resort') : L('请先选城市', 'Choose a city first'), withOther: !!city,
      });
    }
    const typed = !isSki || selectedResort === OTHER_RESORT;
    destField.classList.toggle('hidden', !typed);
    destInput.required = typed;
    document.getElementById('dest-label').textContent = isSki ? L('雪场名称', 'Resort name') : L('目的地', 'To');
    destInput.placeholder = isSki ? L('例如：Searchmont', 'e.g. Searchmont') : L('例如：皮尔逊机场 YYZ', 'e.g. Pearson Airport YYZ');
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
        toast(L('已保存', 'Saved'));
        location.hash = `#/post/${base.id}`;
      } else {
        const { id } = await api('/posts', { method: 'POST', body });
        toast(L('发布成功', 'Posted'));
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
    <h1>${L('我的资料', 'My profile')}</h1>
    ${query.get('welcome') ? `<div class="notice info" style="margin-bottom:12px">${L('👋 欢迎！先选一下所在城市、填一下联系方式，别人接受你的申请后才能联系到你。有车的话顺便加上车辆信息。', '👋 Welcome! Pick your city and add a way to reach you, so people can contact you once they accept. If you have a car, add it too.')}</div>` : ''}
    <div class="stack">
      <div class="card row">
        ${avatar(me.avatar_url, me.display_name, 'lg')}
        <div class="grow"><strong>${esc(me.display_name)}</strong><div class="muted small">${esc(me.email)}（${me.login === 'password' ? L('邮箱密码登录', 'email & password') : L('Google 账号', 'Google account')}）</div></div>
        <button class="btn sm" id="logout">${L('退出登录', 'Log out')}</button>
      </div>
      <a class="card row credit-link" href="#/credit">
        <div class="grow"><strong>${L('信誉分', 'Credit score')}</strong> ${creditDots(me.credit)} <span class="small muted">${me.credit.credit}/${me.credit.max}</span> ${creditBadge(me.credit)}</div>
        <span class="small">${L('举报 / 申诉 →', 'Reports / appeals →')}</span>
      </a>

      <form class="card form" id="profile-form">
        <h2 style="margin:0">${L('基本信息', 'Basics')}</h2>
        <div class="two">
          <label class="field">${L('昵称', 'Nickname')}<input name="display_name" required maxlength="40" value="${esc(me.display_name)}"></label>
          <label class="field">${L('所在城市', 'City')} <span class="hint">${L('首页默认显示这个城市', 'Shown first on the home page')}</span>
            <select name="city" required>${cityOptions(me.city, L('请选择城市', 'Choose a city'))}</select></label>
        </div>
        <div class="two">
          <label class="field">${L('电话', 'Phone')}<input name="phone" type="tel" maxlength="30" placeholder="+1 416 555 0123" value="${esc(me.phone)}"></label>
          <label class="field">${L('微信号', 'WeChat ID')}<input name="wechat_id" maxlength="50" value="${esc(me.wechat_id)}"></label>
        </div>
        <label class="field">${L('一句话介绍', 'About you')} <span class="hint">${L('可选，比如学校/专业、是否抽烟、喜欢安静', 'Optional, e.g. school, smoker or not, prefer a quiet ride')}</span>
          <textarea name="bio" maxlength="300">${esc(me.bio)}</textarea></label>
        <div class="small muted">${L('🔒 电话、微信和二维码只有在你和对方互相确认之后，对方才能看到。', '🔒 Your phone, WeChat and QR code are only shown to people after you both confirm a ride.')}</div>
        <div><button class="btn primary" type="submit">${L('保存', 'Save')}</button></div>
      </form>

      <div class="card">
        <h2>${L('微信二维码', 'WeChat QR code')}</h2>
        <div class="row" style="align-items:flex-start">
          ${me.qr_url ? `<img class="qr-preview" src="${esc(me.qr_url)}" alt="${L('我的微信二维码', 'My WeChat QR code')}">` : `<div class="qr-preview row" style="justify-content:center;color:var(--muted)">${L('未上传', 'None yet')}</div>`}
          <div class="stack grow">
            <label class="btn" style="width:max-content">${me.qr_url ? L('更换图片', 'Replace image') : L('上传图片', 'Upload image')}
              <input type="file" id="qr-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label>
            ${me.qr_url ? `<button class="btn danger sm" id="qr-delete" style="width:max-content">${L('删除二维码', 'Remove QR code')}</button>` : ''}
            <div class="small muted">${L('PNG / JPG / WebP，2MB 以内。', 'PNG / JPG / WebP, up to 2 MB.')}</div>
          </div>
        </div>
      </div>

      <form class="card form" id="vehicle-form">
        <label class="check"><input type="checkbox" id="has-car" ${v ? 'checked' : ''}> ${L('我有车，可以当车主', 'I have a car and can drive')}</label>
        <div id="vehicle-fields" class="form ${v ? '' : 'hidden'}">
          <div class="two">
            <label class="field">${L('车型', 'Car model')}<input name="make_model" maxlength="60" placeholder="${L('例如：Toyota Camry 2020', 'e.g. Toyota Camry 2020')}" value="${esc(v?.make_model)}"></label>
            <label class="field">${L('颜色', 'Colour')}<input name="color" maxlength="20" placeholder="${L('例如：白色', 'e.g. White')}" value="${esc(v?.color)}"></label>
          </div>
          <div class="two">
            <label class="field">${L('可载乘客数', 'Passenger seats')} <span class="hint">${L('不含司机', 'Not counting the driver')}</span><input name="seats" type="number" min="1" max="12" value="${esc(v?.seats ?? 4)}"></label>
            <label class="field">${L('车牌号', 'Licence plate')} <span class="hint">${L('确认后才对乘客显示', 'Only shown to confirmed riders')}</span><input name="plate" maxlength="20" value="${esc(v?.plate)}"></label>
          </div>
          <div class="actions">
            <button class="btn primary" type="submit">${L('保存车辆', 'Save car')}</button>
            ${v ? `<button class="btn danger" type="button" id="vehicle-delete">${L('删除车辆', 'Delete car')}</button>` : ''}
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
      toast(L('已保存', 'Saved'));
    } catch (err) { toast(err.message, true); }
  });

  document.getElementById('qr-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast(L('图片不能超过 2MB', 'Image must be under 2 MB'), true); return; }
    try { await api('/me/qr', { method: 'PUT', raw: file }); toast(L('二维码已上传', 'QR code uploaded')); router(); }
    catch (err) { toast(err.message, true); }
  });
  document.getElementById('qr-delete')?.addEventListener('click', async () => {
    if (!confirm(L('确定删除二维码？', 'Remove your QR code?'))) return;
    try { await api('/me/qr', { method: 'DELETE' }); toast(L('已删除', 'Deleted')); router(); }
    catch (err) { toast(err.message, true); }
  });

  const vf = document.getElementById('vehicle-form');
  const fields = document.getElementById('vehicle-fields');
  document.getElementById('has-car').addEventListener('change', (e) => {
    fields.classList.toggle('hidden', !e.target.checked);
    if (!e.target.checked && v) toast(L('取消勾选不会删除车辆，如需删除请点「删除车辆」', 'Unticking doesn\'t delete your car — use "Delete car" for that'));
  });
  vf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(vf);
    try {
      await api('/me/vehicle', { method: 'PUT', body: { ...Object.fromEntries(fd), seats: Number(fd.get('seats')) } });
      toast(L('车辆已保存', 'Car saved'));
      router();
    } catch (err) { toast(err.message, true); }
  });
  document.getElementById('vehicle-delete')?.addEventListener('click', async () => {
    if (!confirm(L('确定删除车辆信息？', 'Delete your car details?'))) return;
    try { await api('/me/vehicle', { method: 'DELETE' }); toast(L('已删除', 'Deleted')); router(); }
    catch (err) { toast(err.message, true); }
  });
}

async function minePage(query) {
  requireLogin();
  const tab = query.get('tab') === 'requests' ? 'requests' : 'posts';
  const tabs = `
    <div class="seg" style="margin-bottom:14px">
      <button type="button" class="${tab === 'posts' ? 'on' : ''}" onclick="location.hash='#/mine'">${L('我发布的', 'Posted by me')}</button>
      <button type="button" class="${tab === 'requests' ? 'on' : ''}" onclick="location.hash='#/mine?tab=requests'">${L('我申请的', 'My requests')}</button>
    </div>`;
  const title = `<h1>${L('我的帖子', 'My posts')}</h1>`;

  if (tab === 'posts') {
    const { posts } = await api('/my/posts');
    const list = posts.map((p) => `
      <div class="card">
        <div class="row between">${kindBadge(p.kind)}${postStatusBadge(p)}</div>
        <a href="#/post/${p.id}" style="color:inherit"><div class="post-card"><div class="route">${esc(p.origin)}<span class="arrow">→</span>${esc(destText(p))}</div></div></a>
        <div class="meta row small muted" style="gap:4px 14px">
          ${cityTag(p.city)}<span>🕐 ${esc(fmtTime(p.depart_at))}</span><span>👥 ${esc(seatsText(p))}</span>
          ${p.pending_count ? `<span class="badge warn">${L(`${p.pending_count} 条新申请`, `${p.pending_count} new ${p.pending_count === 1 ? 'request' : 'requests'}`)}</span>` : ''}
        </div>
        <div class="actions" style="margin-top:10px">
          <a class="btn sm" href="#/post/${p.id}">${L('查看', 'View')}</a>
          <a class="btn sm" href="#/edit/${p.id}">${L('编辑', 'Edit')}</a>
          <a class="btn sm" href="#/new?from=${p.id}">${L('🔁 再发一次', '🔁 Post again')}</a>
        </div>
      </div>`).join('');
    return `${title}${tabs}<div class="stack">${list || `<div class="card empty">${L('还没有发布过。', "You haven't posted anything yet.")}<br><br><a class="btn primary" href="#/new">${L('发布第一条', 'Post your first trip')}</a></div>`}</div>`;
  }

  const { requests } = await api('/my/requests');
  const list = requests.map((r) => `
    <div class="card">
      <div class="row between">${kindBadge(r.post.kind)}${reqStatus(r.status)}</div>
      <a href="#/post/${r.post.id}" style="color:inherit"><div class="post-card"><div class="route">${esc(r.post.origin)}<span class="arrow">→</span>${esc(destText(r.post))}</div></div></a>
      <div class="meta row small muted" style="gap:4px 14px">
        <span>🕐 ${esc(fmtTime(r.post.depart_at))}</span>
        <span class="row" style="gap:6px">${avatar(r.post.owner.avatar, r.post.owner.name)}${esc(r.post.owner.name)}</span>
      </div>
      ${r.owner_contact ? `<div style="margin-top:10px">${contactBlock(r.owner_contact, contactTitle(r.post.owner.name))}</div>` : ''}
    </div>`).join('');
  return `${title}${tabs}<div class="stack">${list || `<div class="card empty">${L('还没有申请过别人的行程。', "You haven't requested any trips yet.")}<br><br><a href="#/">${L('去看看', 'Browse trips')}</a></div>`}</div>`;
}

// ---------- trips ----------

function untilText(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms < 0) return '';
  const h = Math.floor(ms / 3600_000);
  if (h < 1) return L('马上出发', 'Leaving soon');
  if (h < 24) return L(`${h} 小时后出发`, `Leaves in ${h} h`);
  const d = Math.floor(h / 24);
  return L(`${d} 天后出发`, `Leaves in ${d} ${d === 1 ? 'day' : 'days'}`);
}

/** One person on a trip, with their contact (only ever returned for confirmed companions). */
function companionRow(c, t) {
  // Reports open once the departure time has passed, for 3 days.
  const departed = t ? Date.parse(t.post.depart_at) : NaN;
  const canReport = c.request_id && departed <= Date.now() && departed + REPORT_WINDOW_MS > Date.now();
  const roleText = c.role === 'driver'
    ? L('车主', 'Driver')
    : `${L('乘客', 'Rider')}${c.seats ? ` · ${peopleText(c.seats)}` : ''}`;
  const car = c.vehicle
    ? `<div class="small muted">🚙 ${esc(c.vehicle.model)}${c.vehicle.color ? ` · ${esc(c.vehicle.color)}` : ''}${c.vehicle.plate ? ` · ${L('车牌', 'Plate')} <strong>${esc(c.vehicle.plate)}</strong>` : ''}</div>` : '';
  const ct = c.contact || {};
  const links = [
    ct.phone ? `<a class="btn sm" href="tel:${esc(ct.phone)}">📞 ${esc(ct.phone)}</a>` : '',
    ct.wechat_id ? `<button class="btn sm" data-copy="${esc(ct.wechat_id)}">💬 ${esc(ct.wechat_id)}${L('（复制）', ' (copy)')}</button>` : '',
  ].join('');
  return `
    <div class="companion">
      <div class="row" style="gap:10px;align-items:flex-start">
        ${avatar(c.avatar, c.name)}
        <div class="grow">
          <div><strong>${esc(c.name)}</strong>${warnFlag(c.warning)} <span class="small muted">${roleText}</span></div>
          ${car}
          <div class="actions" style="margin-top:6px">${links || `<span class="small muted">${L('对方没填联系方式', 'No contact info')}</span>`}</div>
          ${canReport ? `<div class="small" style="margin-top:6px"><a class="muted" href="#/credit?report=${c.request_id}">${L('对方临时违约？举报', 'They bailed? Report a no-show')}</a></div>` : ''}
          ${ct.qr_url ? `<details class="small" style="margin-top:6px"><summary>${L('微信二维码', 'WeChat QR code')}</summary><img class="qr-preview" src="${esc(ct.qr_url)}" alt="${L('微信二维码', 'WeChat QR code')}" loading="lazy"></details>` : ''}
        </div>
      </div>
    </div>`;
}

function tripCard(t) {
  const p = t.post;
  const r = p.resort && resortByCode(p.resort);
  const roleBadge = t.role === 'driver'
    ? `<span class="badge driver">${L('🚗 我开车', "🚗 I'm driving")}</span>`
    : `<span class="badge rider">${L('🙋 我搭车', "🙋 I'm riding")}</span>`;
  let state = '';
  if (t.past) state = `<span class="badge gray">${L('已结束', 'Done')}</span>`;
  else if (p.status === 'closed') state = `<span class="badge gray">${L('已关闭', 'Closed')}</span>`;
  else state = `<span class="badge ok">${esc(untilText(p.depart_at))}</span>`;

  let people;
  if (t.role === 'driver' && t.is_owner) {
    const taken = p.accepted_seats;
    const pending = p.pending_count
      ? ` · <a href="#/post/${p.id}">${L(`${p.pending_count} 条申请待处理`, `${p.pending_count} pending ${p.pending_count === 1 ? 'request' : 'requests'}`)}</a>` : '';
    people = `<div class="small muted">${L(`乘客：已确认 ${taken} / ${p.seats} 座`, `Riders: ${taken} of ${p.seats} seats confirmed`)}${pending}</div>`
      + (t.companions.length ? t.companions.map((c) => companionRow(c, t)).join('') : `<div class="muted small" style="margin-top:6px">${L('还没有确认的乘客。', 'No confirmed riders yet.')}</div>`);
  } else {
    const n = t.other_passengers;
    people = t.companions.map((c) => companionRow(c, t)).join('')
      + (n ? `<div class="small muted" style="margin-top:6px">${L(`同车还有 ${n} 位乘客`, `${n} other ${n === 1 ? 'rider' : 'riders'} in the car`)}</div>` : '');
  }

  return `
    <div class="card trip">
      <div class="row between"><span class="row" style="gap:6px">${roleBadge}${categoryBadge(p)}</span>${state}</div>
      <a href="#/post/${p.id}" style="color:inherit"><div class="route" style="font-size:17px;font-weight:600;margin:8px 0 2px">${esc(p.origin)}<span class="arrow">→</span>${esc(destText(p))}</div></a>
      <div class="meta row small muted" style="gap:4px 14px">
        <span>🕐 ${esc(fmtTime(p.depart_at))}</span>
        ${cityTag(p.city)}
        ${r && r.drive[p.city] ? `<span>🛣 ${driveText(r.drive[p.city])}</span>` : ''}
        ${t.seats ? `<span>👥 ${peopleText(t.seats)}</span>` : ''}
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
      <button type="button" class="${tab === 'upcoming' ? 'on' : ''}" onclick="location.hash='#/trips'">${L(`即将出发（${upcoming.length}）`, `Upcoming (${upcoming.length})`)}</button>
      <button type="button" class="${tab === 'past' ? 'on' : ''}" onclick="location.hash='#/trips?tab=past'">${L(`已结束（${past.length}）`, `Past (${past.length})`)}</button>
    </div>`;
  const empty = tab === 'past'
    ? `<div class="card empty">${L('还没有已结束的行程。', 'No past trips yet.')}</div>`
    : `<div class="card empty">${L('还没有行程。', 'No trips yet.')}<br><br>${L('车主发布行程，或者你的拼车申请被确认后，都会出现在这里。', 'Trips you post as a driver, and rides where you were confirmed, show up here.')}<br><br><a class="btn primary" href="#/">${L('去找车 / 找人', 'Browse trips')}</a></div>`;
  return `
    <h1>${L('我的行程', 'My trips')}</h1>
    <p class="muted small" style="margin-top:-8px">${L('你发布的车主行程，以及已经确认的拼车，都在这里。联系方式只对确认的同行人可见。', 'Your driver trips and confirmed rides. Contact details are only visible to confirmed travel companions.')}</p>
    ${tabs}
    <div class="stack">${list.length ? list.map(tripCard).join('') : empty}</div>`;
}

// ---------- credit page ----------

const EVIDENCE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const MAX_SHOTS = 4;
const deletedUser = () => L('已注销用户', 'Deleted user');

function evidenceThumbs(urls) {
  if (!urls?.length) return '';
  return `<div class="evidence-row">${urls.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img class="evidence" src="${esc(u)}" alt="${L('证据截图', 'Evidence screenshot')}" loading="lazy"></a>`).join('')}</div>`;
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
  if (h >= 1) return L(`还剩 ${h} 小时`, `${h} h left`);
  const m = Math.max(1, Math.floor(ms / 60_000));
  return L(`还剩 ${m} 分钟`, `${m} min left`);
}

/** Screenshot picker + reason; used for both reports and appeals. */
function evidenceForm({ id, reasonLabel, placeholder, submit, hidden = {} }) {
  return `
    <form class="form evidence-form" id="${id}">
      ${Object.entries(hidden).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}
      <label class="field">${reasonLabel}<textarea name="reason" required maxlength="500" placeholder="${esc(placeholder)}"></textarea></label>
      <label class="field">${L('证据截图', 'Evidence screenshots')} <span class="hint">${L(`必填，1–${MAX_SHOTS} 张，比如短信、微信聊天记录、通话记录截图，每张不超过 5MB`, `Required, 1–${MAX_SHOTS} images such as texts, WeChat chats or call logs, up to 5 MB each`)}</span>
        <input name="evidence" type="file" accept="${EVIDENCE_ACCEPT}" multiple required></label>
      <div><button class="btn primary" type="submit">${submit}</button></div>
    </form>`;
}

function bindEvidenceForm(form, { path, confirmText, done }) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const files = fd.getAll('evidence').filter((f) => f.size > 0);
    if (!files.length) { toast(L('请至少上传一张截图', 'Please add at least one screenshot'), true); return; }
    if (files.length > MAX_SHOTS) { toast(L(`最多上传 ${MAX_SHOTS} 张截图`, `Upload at most ${MAX_SHOTS} screenshots`), true); return; }
    if (files.some((f) => f.size > 5 * 1024 * 1024)) { toast(L('每张截图不能超过 5MB', 'Each screenshot must be under 5 MB'), true); return; }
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
  if (c.blacklisted) status = L('你的账号因多次违约已被拉入黑名单，只能浏览，不能发帖或拼车。', 'Your account is blacklisted for repeated no-shows. You can browse, but not post or carpool.');
  else if (c.banned_until) status = L(`信誉分已扣完，${esc(fmtTime(c.banned_until))} 前只能浏览，不能发帖或拼车。到时会恢复 1 分。`, `Your credit is 0. Until ${esc(fmtTime(c.banned_until))} you can browse but not post or carpool. You'll get 1 point back then.`);
  else if (c.credit < c.max) status = L(`下一次恢复 1 分：${esc(fmtTime(c.next_recover_at))}`, `Next point back: ${esc(fmtTime(c.next_recover_at))}`);
  else status = L('信誉良好 👍', 'All good 👍');

  const scoreCard = `
    <div class="card">
      <div class="row between">
        <div><div class="muted small">${L('我的信誉分', 'My credit score')}</div><div class="credit-big">${creditDots(c)} <span>${c.credit} / ${c.max}</span></div></div>
        ${creditBadge(c)}
      </div>
      <p style="margin:10px 0 0">${status}</p>
      ${c.ban_count ? `<p class="small muted" style="margin:4px 0 0">${L(`已被限制使用 ${c.ban_count} 次。`, `Restricted ${c.ban_count} ${c.ban_count === 1 ? 'time' : 'times'} so far.`)}</p>` : ''}
      <details class="small" style="margin-top:10px">
        <summary>${L('信誉分规则', 'How credit works')}</summary>
        <ul class="rules">
          <li>${L('每人 3 分。确认拼车后对方临时违约（放鸽子、临时取消），等出发时间过了之后，可以在 3 天内举报，必须附上截图证据。出发前不能举报。', 'Everyone starts with 3 points. If someone you confirmed a ride with is a no-show or cancels last minute, you can report them after the departure time, within 3 days, with screenshots as evidence. Reports are not possible before departure.')}</li>
          <li>${L('举报成立就扣被举报人 1 分。被举报人可以在 2 天内上传截图申诉，申诉后分数马上恢复。', 'A report takes 1 point from the reported person. They have 2 days to appeal with screenshots, and an appeal restores the point right away.')}</li>
          <li>${L('信誉分扣完后，账号只能浏览，不能发帖或拼车，发的帖子也会暂时隐藏。', "At 0 points the account can only browse — no posting or carpooling — and its posts are hidden for the time being.")}</li>
          <li>${L(`扣分后每 ${c.interval_days} 天恢复 1 分。第一次限制使用 14 天，之后每多一次，限制时间和恢复间隔都多一周。`, `After losing a point you get 1 back every ${c.interval_days} days. The first restriction lasts 14 days; each later one adds a week to both the restriction and the recovery interval.`)}</li>
          <li>${L('被限制使用超过 3 次，会被拉入黑名单。', 'More than 3 restrictions means the blacklist.')}</li>
          <li>${L('信誉分 1 分及以下的用户，名字旁边会显示 ⚠️ 提醒其他人。', 'Users with 1 point or less get a ⚠️ next to their name to warn others.')}</li>
        </ul>
      </details>
    </div>`;

  const against = d.against.map((r) => `
    <div class="card">
      <div class="row between"><strong>${L(`${esc(r.reporter.name || deletedUser())} 举报你违约`, `${esc(r.reporter.name || deletedUser())} reported you`)}</strong>
        ${r.status === 'appealed' ? `<span class="badge ok">${L('已申诉，分数已恢复', 'Appealed — point restored')}</span>` : r.can_appeal ? `<span class="badge bad">${L('待申诉', 'Appeal open')} · ${timeLeft(r.appeal_deadline)}</span>` : `<span class="badge gray">${L('申诉期已过', 'Appeal window closed')}</span>`}</div>
      <div style="margin-top:6px">${tripLine(r.trip)}</div>
      <div class="small muted" style="margin-top:4px">${esc(fmtTime(r.created_at))}</div>
      <div style="margin-top:8px;white-space:pre-wrap">“${esc(r.reason)}”</div>
      ${evidenceThumbs(r.evidence)}
      ${r.status === 'appealed' ? `<div class="appeal"><strong class="small">${L('你的申诉', 'Your appeal')}</strong><div style="white-space:pre-wrap">${esc(r.appeal_reason)}</div>${evidenceThumbs(r.appeal_evidence)}</div>` : ''}
      ${r.can_appeal ? `<details class="appeal-box" ${d.against.filter((x) => x.can_appeal).length === 1 ? 'open' : ''}><summary class="btn sm">${L('我要申诉', 'Appeal')}</summary>
        ${evidenceForm({ id: `appeal-${r.id}`, reasonLabel: L('申诉理由', 'Why this is wrong'), placeholder: L('比如：是对方先取消的 / 我准时到了，对方没出现', 'e.g. They cancelled first / I was there on time and they never showed'), submit: L('提交申诉', 'Submit appeal'), hidden: { report_id: r.id } })}
      </details>` : ''}
    </div>`).join('');

  const reportable = d.reportable.map((x) => `
    <div class="card" id="rp-${x.request_id}">
      <div class="row between">
        <div class="row" style="gap:8px">${avatar(x.other.avatar, x.other.name)}<span><strong>${esc(x.other.name)}</strong> <span class="small muted">${x.other.role === 'driver' ? L('车主', 'Driver') : L('乘客', 'Rider')}</span></span></div>
        ${reqStatus(x.status)}
      </div>
      <div style="margin-top:6px">${tripLine(x.post)}</div>
      <details class="report-box" ${preselect === x.request_id ? 'open' : ''}><summary class="btn sm danger">${L('举报违约', 'Report no-show')}</summary>
        ${evidenceForm({ id: `report-${x.request_id}`, reasonLabel: L('发生了什么', 'What happened'), placeholder: L('比如：出发前 1 小时说不去了 / 到了约定时间没出现，电话微信都联系不上', "e.g. Cancelled an hour before / didn't show up at the meeting time and couldn't be reached"), submit: L('提交举报', 'Submit report'), hidden: { request_id: x.request_id } })}
      </details>
    </div>`).join('');

  const filed = d.filed.map((r) => `
    <div class="card">
      <div class="row between"><span>${L('举报', 'You reported')} <strong>${esc(r.reported.name || deletedUser())}</strong></span>
        ${r.status === 'appealed' ? `<span class="badge gray">${L('对方已申诉', 'They appealed')}</span>` : `<span class="badge ok">${L('已扣分', 'Point deducted')}</span>`}</div>
      <div style="margin-top:6px">${tripLine(r.trip)}</div>
      <div style="margin-top:6px;white-space:pre-wrap" class="small">“${esc(r.reason)}”</div>
      ${r.status === 'appealed' ? `<div class="appeal"><strong class="small">${L('对方的申诉', 'Their appeal')}</strong><div style="white-space:pre-wrap" class="small">${esc(r.appeal_reason)}</div>${evidenceThumbs(r.appeal_evidence)}</div>` : ''}
    </div>`).join('');

  const upcomingNote = d.upcoming_confirmed
    ? `<br><span class="small">${L(`你有 ${d.upcoming_confirmed} 个确认的行程还没出发，出发时间过了之后才能举报。`, `You have ${d.upcoming_confirmed} confirmed ${d.upcoming_confirmed === 1 ? "trip that hasn't" : "trips that haven't"} departed yet; you can report once the departure time has passed.`)}</span>` : '';

  app.innerHTML = `
    <h1>${L('信誉分', 'Credit score')}</h1>
    <div class="stack">
      ${scoreCard}
      ${against ? `<h2 style="margin-top:22px">${L('别人对我的举报', 'Reports against me')}</h2>${against}` : ''}
      <h2 style="margin-top:22px">${L('举报违约', 'Report a no-show')}</h2>
      <p class="small muted" style="margin:-6px 0 0">${L('只能举报和你确认过拼车的人，行程出发时间过了之后才能举报，3 天内有效。举报会立刻扣对方 1 分，请如实填写并附上截图。', "You can only report people you had a confirmed ride with, after the departure time and within 3 days. A report takes 1 point right away, so please be honest and attach screenshots.")}</p>
      ${reportable || `<div class="card empty">${L('目前没有可以举报的拼车。', 'Nothing to report right now.')}${upcomingNote}</div>`}
      ${filed ? `<h2 style="margin-top:22px">${L('我提交的举报', 'Reports I filed')}</h2>${filed}` : ''}
    </div>`;

  app.querySelectorAll('form[id^="report-"]').forEach((f) => bindEvidenceForm(f, {
    path: () => '/reports',
    confirmText: L('举报会立刻扣对方 1 分，对方可以申诉。确定提交吗？', 'This takes 1 point from them right away (they can appeal). Submit the report?'),
    done: L('已举报', 'Reported'),
  }));
  app.querySelectorAll('form[id^="appeal-"]').forEach((f) => bindEvidenceForm(f, {
    path: (fd) => `/reports/${fd.get('report_id')}/appeal`,
    done: L('申诉成功，信誉分已恢复', 'Appeal submitted — point restored'),
  }));
  // After the router's scroll-to-top.
  if (preselect) setTimeout(() => document.getElementById(`rp-${preselect}`)?.scrollIntoView({ block: 'center' }), 0);
  return undefined;
}

// ---------- admin ----------

function requireAdmin() {
  requireLogin();
  if (!state.me.is_admin) throw new Error(L('页面不存在', 'Page not found'));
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
const postStatusTag = (s) => ({
  open: `<span class="badge ok">${L('进行中', 'Open')}</span>`,
  past: `<span class="badge gray">${L('已过期', 'Expired')}</span>`,
  closed: `<span class="badge gray">${L('已关闭', 'Closed')}</span>`,
}[s] || '');
const devTag = (isDevUser, isPassword) => (isDevUser ? ` <span class="badge warn">${L('测试账号', 'Test account')}</span>` : '')
  + (isPassword ? ` <span class="badge gray">${L('密码', 'Password')}</span>` : '');
const kindText = (k) => (k === 'driver' ? L('🚗 车主', '🚗 Driver') : L('🙋 乘客', '🙋 Rider'));
const PERMANENT = () => L('这是永久删除，无法撤销。确定吗？', 'This is permanent and cannot be undone. Continue?');

function adminTabs(tab) {
  const t = (k, label) => `<button type="button" class="${tab === k ? 'on' : ''}" onclick="location.hash='#/admin?tab=${k}'">${label}</button>`;
  return `<div class="seg" style="margin-bottom:14px">${t('overview', L('总览', 'Overview'))}${t('users', L('用户', 'Users'))}${t('posts', L('帖子', 'Posts'))}${t('reports', L('举报', 'Reports'))}${t('blacklist', L('信誉/黑名单', 'Credit / blacklist'))}${t('logs', L('日志', 'Logs'))}</div>`;
}

async function adminPage(query) {
  requireAdmin();
  const tab = ['overview', 'users', 'posts', 'reports', 'blacklist', 'logs'].includes(query.get('tab')) ? query.get('tab') : 'overview';
  const head = `<h1>${L('管理后台', 'Admin')}</h1>${adminTabs(tab)}`;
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
      <div class="row between"><h3 style="margin:0">${esc(title)}</h3><span class="small muted">${L(`30 天共 ${total}`, `${total} in 30 days`)}</span></div>
      <div class="bars">${days.map((d) => `<div class="bar" title="${d}: ${map[d] || 0}" style="height:${((map[d] || 0) / max) * 100}%"></div>`).join('')}</div>
      <div class="row between small muted"><span>${days[0].slice(5)}</span><span>${L('今天', 'Today')}</span></div>
    </div>`;
}

async function adminOverview() {
  const s = await api('/admin/stats');
  const stat = (label, value, sub = '') => `<div class="stat"><div class="stat-v">${esc(value)}</div><div class="stat-l">${esc(label)}</div>${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}</div>`;
  const r = s.requests;
  const list = (rows, label) => rows.length
    ? rows.map((x) => `<div class="row between"><span>${esc(label(x))}</span><strong>${x.n}</strong></div>`).join('')
    : `<div class="muted">${L('暂无数据', 'No data yet')}</div>`;
  const growth = (x) => L(`近 7 天 +${x.d7} · 30 天 +${x.d30}`, `+${x.d7} in 7 days · +${x.d30} in 30 days`);
  return `
    <div class="stats">
      ${stat(L('用户', 'Users'), s.users.total, growth(s.users))}
      ${stat(L('帖子', 'Posts'), s.posts.total, growth(s.posts))}
      ${stat(L('进行中', 'Open'), s.posts.open, L(`已过期 ${s.posts.past} · 已关闭 ${s.posts.closed}`, `${s.posts.past} expired · ${s.posts.closed} closed`))}
      ${stat(L('车主 / 乘客帖', 'Driver / rider posts'), `${s.posts.driver} / ${s.posts.rider}`)}
      ${stat(L('申请', 'Requests'), Object.values(r).reduce((a, b) => a + b, 0), L(`等待 ${r.pending || 0} · 确认 ${r.accepted || 0} · 婉拒 ${r.declined || 0} · 取消 ${r.cancelled || 0}`, `${r.pending || 0} pending · ${r.accepted || 0} confirmed · ${r.declined || 0} declined · ${r.cancelled || 0} cancelled`))}
      ${stat(L('有车用户', 'Users with a car'), s.vehicles, L(`登录中的用户 ${s.active_users}`, `${s.active_users} signed in`))}
      ${stat(L('违约举报', 'No-show reports'), s.reports.total, L(`待申诉 ${s.reports.active} · 已申诉 ${s.reports.appealed}`, `${s.reports.active} not appealed · ${s.reports.appealed} appealed`))}
      ${stat(L('限制使用中', 'Restricted'), s.restricted.banned, L(`黑名单 ${s.restricted.blacklisted}`, `${s.restricted.blacklisted} blacklisted`))}
    </div>
    <div class="stack" style="margin-top:12px">
      ${barChart(L('每天新增用户', 'New users per day'), s.daily_users)}
      ${barChart(L('每天新增帖子', 'New posts per day'), s.daily_posts)}
      <div class="two-col">
        <div class="card stack"><h3 style="margin:0">${L('各城市帖子', 'Posts by city')}</h3>${list(s.by_city, (x) => cityName(x.city) || L('未设置', 'Not set'))}</div>
        <div class="card stack"><h3 style="margin:0">${L('热门雪场 Top 10', 'Top 10 resorts')}</h3>${list(s.by_resort, (x) => x.name)}</div>
      </div>
      <div class="card">
        <h3>${L('存储用量（免费额度）', 'Storage (free tier)')}</h3>
        <dl class="kv">
          <dt>${L('D1 数据库', 'D1 database')}</dt><dd>${fmtBytes(s.storage.db_bytes)} / 500 MB</dd>
          <dt>${L('R2 二维码', 'R2 QR codes')}</dt><dd>${L(`${s.storage.qr_count} 张`, `${s.storage.qr_count} images`)}, ${fmtBytes(s.storage.qr_bytes)} / 10 GB</dd>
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
    bar.querySelector('.bulk-count').textContent = L(`已选 ${sel.length} 个${noun[0]}`, `${sel.length} ${noun[1]} selected`);
  };
  container.querySelector('input[data-all]')?.addEventListener('change', (e) => {
    boxes().forEach((b) => { if (!b.disabled) b.checked = e.target.checked; });
    update();
  });
  boxes().forEach((b) => b.addEventListener('change', update));
  bar.querySelector('.bulk-delete').addEventListener('click', async () => {
    const ids = boxes().filter((b) => b.checked).map((b) => b.dataset.sel);
    if (!ids.length) return;
    if (!confirm(`${describe(ids)}\n\n${PERMANENT()}`)) return;
    try { const msg = await onDelete(ids); toast(msg); router(); }
    catch (err) { toast(err.message, true); }
  });
}

async function adminUsers(head, query) {
  const q = query.get('q') || '';
  const { users } = await api(`/admin/users?q=${encodeURIComponent(q)}`);
  const rows = users.map((u) => `
    <tr>
      <td><input type="checkbox" data-sel="${u.id}" ${u.is_self ? `disabled title="${L('不能删除自己', "You can't delete yourself")}"` : ''}></td>
      <td><a href="#/admin/user/${u.id}" class="row" style="gap:8px;flex-wrap:nowrap">${avatar(u.avatar, u.name)}<span>${esc(u.name)}${devTag(u.is_dev, u.is_password)}${warnFlag(u.credit.warning)}${u.is_self ? ` <span class="badge ok">${L('我', 'Me')}</span>` : ''}<br><span class="small muted">${esc(u.email)}</span></span></a></td>
      <td>${esc(cityName(u.city) || '—')}</td>
      <td>${u.has_vehicle ? '🚗' : ''}</td>
      <td class="nowrap">${u.credit.blacklisted ? `<span class="badge bad">${L('黑名单', 'Blacklisted')}</span>` : `${u.credit.credit}/3${u.credit.restricted ? ` <span class="badge bad">${L('限制', 'Restricted')}</span>` : ''}`}</td>
      <td>${u.post_count}</td>
      <td>${u.request_count}</td>
      <td class="small muted">${fmtDate(u.created_at)}</td>
    </tr>`).join('');
  app.innerHTML = `${head}
    <form class="row" id="user-search" style="margin-bottom:12px">
      <input name="q" class="grow" placeholder="${L('搜昵称或邮箱', 'Search name or email')}" value="${esc(q)}"><button class="btn" type="submit">${L('搜索', 'Search')}</button>
    </form>
    <div class="card" id="user-table">
      <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">${L('删除所选用户', 'Delete selected users')}</button></div>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th><input type="checkbox" data-all></th><th>${L('用户', 'User')}</th><th>${L('城市', 'City')}</th><th>${L('车', 'Car')}</th><th>${L('信誉', 'Credit')}</th><th>${L('帖子', 'Posts')}</th><th>${L('申请', 'Requests')}</th><th>${L('注册', 'Joined')}</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="8" class="muted">${L('没有用户', 'No users')}</td></tr>`}</tbody>
      </table></div>
      <div class="small muted" style="margin-top:8px">${L(`共 ${users.length} 人（最多显示 300）`, `${users.length} users (showing up to 300)`)}</div>
    </div>`;
  document.getElementById('user-search').addEventListener('submit', (e) => {
    e.preventDefault();
    location.hash = `#/admin?tab=users&q=${encodeURIComponent(new FormData(e.target).get('q'))}`;
  });
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  bindBulk(document.getElementById('user-table'), {
    noun: ['用户', 'users'],
    describe: (ids) => {
      const posts = ids.reduce((s, id) => s + byId[id].post_count, 0);
      return L(`将删除 ${ids.length} 个用户，连同他们的 ${posts} 条帖子、所有申请、车辆、登录状态和二维码图片。`,
        `This deletes ${ids.length} users along with their ${posts} posts, all requests, cars, sessions and QR images.`);
    },
    onDelete: async (ids) => {
      const r = await api('/admin/users/delete', { method: 'POST', body: { ids } });
      return L(`已删除 ${r.deleted.length} 个用户`, `Deleted ${r.deleted.length} users`);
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
      <td><a href="#/post/${p.id}">${esc(p.origin)} → ${esc(p.destination)}</a><br><span class="small muted">${kindText(p.kind)} · ${esc(cityName(p.city) || '—')}</span></td>
      <td><a href="#/admin/user/${p.owner.id}">${esc(p.owner.name)}</a>${devTag(p.owner.is_dev)}<br><span class="small muted">${esc(p.owner.email)}</span></td>
      <td class="small">${esc(fmtTime(p.depart_at))}</td>
      <td>${postStatusTag(p.status)}</td>
      <td>${p.request_count}</td>
    </tr>`).join('');
  const sel = (name, opts, cur) => `<select name="${name}" class="pick">${opts.map(([v, l]) => `<option value="${v}" ${v === (cur || '') ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  app.innerHTML = `${head}
    <form class="pickers" id="post-filter" style="margin-bottom:12px">
      ${sel('status', [['', L('全部状态', 'All statuses')], ['open', L('进行中', 'Open')], ['past', L('已过期', 'Expired')], ['closed', L('已关闭', 'Closed')]], query.get('status'))}
      ${sel('city', [['', L('全部城市', 'All cities')], ...cities().map((c) => [c.code, cityName(c.code)])], query.get('city'))}
      <input name="q" placeholder="${L('搜路线 / 发帖人', 'Search route / poster')}" value="${esc(query.get('q'))}" style="width:auto;flex:1;min-width:140px">
      ${query.get('user') ? `<input type="hidden" name="user" value="${esc(query.get('user'))}">` : ''}
      <button class="btn" type="submit">${L('筛选', 'Filter')}</button>
    </form>
    <div class="card" id="post-table">
      <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">${L('删除所选帖子', 'Delete selected posts')}</button></div>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th><input type="checkbox" data-all></th><th>${L('路线', 'Route')}</th><th>${L('发帖人', 'Poster')}</th><th>${L('出发', 'Departs')}</th><th>${L('状态', 'Status')}</th><th>${L('申请', 'Requests')}</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="6" class="muted">${L('没有帖子', 'No posts')}</td></tr>`}</tbody>
      </table></div>
      <div class="small muted" style="margin-top:8px">${L(`共 ${posts.length} 条（最多显示 300）`, `${posts.length} posts (showing up to 300)`)}</div>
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
    noun: ['帖子', 'posts'],
    describe: (ids) => postDeleteText(ids.length, ids.reduce((s, id) => s + byId[id].request_count, 0)),
    onDelete: async (ids) => {
      const r = await api('/admin/posts/delete', { method: 'POST', body: { ids } });
      return L(`已删除 ${r.posts} 条帖子、${r.requests} 条申请`, `Deleted ${r.posts} posts and ${r.requests} requests`);
    },
  });
}

const postDeleteText = (n, reqs) => L(`将删除 ${n} 条帖子，连同它们的 ${reqs} 条申请。`, `This deletes ${n} posts along with their ${reqs} requests.`);

const logAction = (a) => ({
  delete_user: L('删除用户', 'Deleted user'), delete_post: L('删除帖子', 'Deleted post'), force_logout: L('强制下线', 'Forced logout'),
  delete_report: L('删除举报', 'Deleted report'), reset_credit: L('重置信誉 / 解除黑名单', 'Reset credit / unblacklisted'), blacklist_user: L('拉入黑名单', 'Blacklisted user'),
}[a] || esc(a));

async function adminLogs() {
  const { logs } = await api('/admin/logs');
  if (!logs.length) return `<div class="card empty">${L('还没有操作记录。', 'No admin actions yet.')}</div>`;
  return `<div class="stack">${logs.map((l) => {
    const s = l.summary || {};
    const detail = l.action === 'delete_post'
      ? `${esc(s.route)} · ${esc(s.owner_email)} · ${L(`${s.requests} 条申请`, `${s.requests} requests`)}`
      : l.action === 'delete_report'
      ? `${L(`${esc(s.reporter)} 举报 ${esc(s.reported)}`, `${esc(s.reporter)} reported ${esc(s.reported)}`)} · ${s.restored ? L('已恢复被举报人 1 分', 'restored 1 point') : L('未改动分数', 'score unchanged')}`
      : `${esc(s.name)} (${esc(s.email)})${l.action === 'delete_user' ? ` · ${L(`${s.posts} 条帖子 · ${s.requests} 条申请`, `${s.posts} posts · ${s.requests} requests`)}` : ''}`;
    return `<div class="card"><div class="row between"><strong>${logAction(l.action)}</strong><span class="small muted">${esc(fmtTime(l.created_at))}</span></div>
      <div class="small" style="margin-top:4px">${detail}</div>
      <div class="small muted">${L('操作人：', 'By: ')}${esc(l.admin_email)}</div></div>`;
  }).join('')}</div>`;
}

async function adminUserPage(id) {
  requireAdmin();
  const d = await api(`/admin/users/${id}`);
  const u = d.user;
  const v = d.vehicle;
  const postRows = d.posts.map((p) => `
    <tr><td><input type="checkbox" data-sel="${p.id}"></td>
      <td><a href="#/post/${p.id}">${esc(p.origin)} → ${esc(p.destination)}</a><br><span class="small muted">${kindText(p.kind)} · ${esc(cityName(p.city) || '—')}</span></td>
      <td class="small">${esc(fmtTime(p.depart_at))}</td><td>${postStatusTag(p.status)}</td><td>${p.request_count}</td></tr>`).join('');
  const reqRows = d.requests.map((r) => `
    <div class="row between"><span><a href="#/post/${r.post.id}">${esc(r.post.origin)} → ${esc(r.post.destination)}</a>
      <span class="small muted">· ${esc(r.post.owner_name)} · ${esc(fmtTime(r.post.depart_at))}</span></span>${reqStatus(r.status)}</div>`).join('');

  app.innerHTML = `
    <p><a href="#/admin?tab=users">${L('← 返回用户列表', '← Back to users')}</a></p>
    <div class="stack">
      <div class="card row" style="align-items:flex-start">
        ${avatar(u.avatar, u.name, 'lg')}
        <div class="grow">
          <h1 style="margin:0">${esc(u.name)}${devTag(u.is_dev, u.is_password)}${warnFlag(u.credit.warning)}</h1>
          <div class="muted small">${esc(u.email)} · ${L(`注册于 ${fmtDate(u.created_at)} · 登录中的设备 ${u.active_sessions}`, `joined ${fmtDate(u.created_at)} · ${u.active_sessions} active sessions`)}</div>
        </div>
        <div class="actions">
          <button class="btn sm" id="force-logout" ${u.active_sessions ? '' : 'disabled'}>${L('强制下线', 'Force logout')}</button>
          ${u.is_self ? '' : `<button class="btn sm danger" id="delete-user">${L('删除用户', 'Delete user')}</button>`}
        </div>
      </div>
      <div class="card">
        <dl class="kv">
          <dt>${L('城市', 'City')}</dt><dd>${esc(cityName(u.city) || '—')}</dd>
          <dt>${L('电话', 'Phone')}</dt><dd>${esc(u.phone || '—')}</dd>
          <dt>${L('微信', 'WeChat')}</dt><dd>${esc(u.wechat_id || '—')}${u.has_qr ? L(' · 已上传二维码', ' · QR uploaded') : ''}</dd>
          <dt>${L('简介', 'Bio')}</dt><dd>${esc(u.bio || '—')}</dd>
          <dt>${L('信誉分', 'Credit')}</dt><dd>${creditDots(u.credit)} ${u.credit.credit}/3 ${creditBadge(u.credit)}${u.credit.ban_count ? L(` · 已限制 ${u.credit.ban_count} 次`, ` · restricted ${u.credit.ban_count}×`) : ''}
            <div class="actions" style="margin-top:6px">
              ${u.credit.credit < 3 || u.credit.ban_count || u.credit.blacklisted ? `<button class="btn sm" data-credit="reset">${L('重置信誉（解除限制/黑名单）', 'Reset credit (lift restriction/blacklist)')}</button>` : ''}
              ${u.credit.blacklisted || u.is_self ? '' : `<button class="btn sm danger" data-credit="blacklist">${L('拉入黑名单', 'Blacklist')}</button>`}
            </div></dd>
          <dt>${L('车辆', 'Car')}</dt><dd>${v ? `${esc(v.make_model)}${v.color ? ` · ${esc(v.color)}` : ''} · ${L(`${v.seats} 座`, `${v.seats} seats`)} · ${esc(v.plate)}` : '—'}</dd>
        </dl>
      </div>
      <div class="card" id="user-posts">
        <h2>${L('发的帖子', 'Posts')} (${d.posts.length})</h2>
        <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">${L('删除所选帖子', 'Delete selected posts')}</button></div>
        ${d.posts.length ? `<div class="table-wrap"><table class="tbl">
          <thead><tr><th><input type="checkbox" data-all></th><th>${L('路线', 'Route')}</th><th>${L('出发', 'Departs')}</th><th>${L('状态', 'Status')}</th><th>${L('申请', 'Requests')}</th></tr></thead>
          <tbody>${postRows}</tbody></table></div>` : `<div class="muted">${L('没有帖子', 'No posts')}</div>`}
      </div>
      <div class="card stack"><h2 style="margin:0">${L('提交的申请', 'Requests sent')} (${d.requests.length})</h2>${reqRows || `<div class="muted">${L('没有申请', 'No requests')}</div>`}</div>
      <div class="card"><h2>${L('相关举报', 'Reports')} (${d.reports.length})</h2>
        ${d.reports.length ? `<div class="stack" id="user-reports">${d.reports.map((r) => adminReportCard(r, { selectable: false })).join('')}</div>` : `<div class="muted">${L('没有举报', 'No reports')}</div>`}</div>
    </div>`;
  bindCreditButtons(u);
  bindReportDeletes();

  if (d.posts.length) {
    const byId = Object.fromEntries(d.posts.map((p) => [p.id, p]));
    bindBulk(document.getElementById('user-posts'), {
      noun: ['帖子', 'posts'],
      describe: (ids) => postDeleteText(ids.length, ids.reduce((s, x) => s + byId[x].request_count, 0)),
      onDelete: async (ids) => {
        const r = await api('/admin/posts/delete', { method: 'POST', body: { ids } });
        return L(`已删除 ${r.posts} 条帖子`, `Deleted ${r.posts} posts`);
      },
    });
  }
  document.getElementById('force-logout').addEventListener('click', async () => {
    if (!confirm(L(`让 ${u.name} 在所有设备上退出登录？（不会删除数据）`, `Sign ${u.name} out on all devices? (No data is deleted.)`))) return;
    try { await api(`/admin/users/${u.id}/logout`, { method: 'POST' }); toast(L('已强制下线', 'Signed out')); router(); }
    catch (err) { toast(err.message, true); }
  });
  document.getElementById('delete-user')?.addEventListener('click', async () => {
    if (!confirm(`${L(`将删除用户 ${u.name}（${u.email}），连同 ${d.posts.length} 条帖子、所有申请、车辆、登录状态和二维码图片。`, `This deletes ${u.name} (${u.email}) along with ${d.posts.length} posts, all requests, car, sessions and QR images.`)}\n\n${PERMANENT()}`)) return;
    try {
      await api('/admin/users/delete', { method: 'POST', body: { ids: [u.id] } });
      toast(L('用户已删除', 'User deleted'));
      location.hash = '#/admin?tab=users';
    } catch (err) { toast(err.message, true); }
  });
}

// ---------- admin: reports & credit ----------

const effectText = (e) => ({
  none: L('未扣分（已是 0 分）', 'No deduction (already 0)'),
  deduct: L('扣 1 分', '−1 point'),
  ban: L('扣 1 分并限制使用', '−1 point and restricted'),
  blacklist: L('扣 1 分并拉黑', '−1 point and blacklisted'),
}[e] || esc(e));

function adminReportCard(r, { selectable = true } = {}) {
  return `
    <div class="card report-card">
      <div class="row between">
        <span class="row" style="gap:8px">${selectable ? `<input type="checkbox" data-sel="${r.id}" style="width:auto">` : ''}
          <span><a href="#/admin/user/${r.reporter.id}">${esc(r.reporter.name || '?')}</a> ${L('举报', 'reported')} <a href="#/admin/user/${r.reported.id}">${esc(r.reported.name || '?')}</a></span></span>
        ${r.status === 'appealed' ? `<span class="badge ok">${L('已申诉', 'Appealed')}</span>` : Date.parse(r.appeal_deadline) > Date.now() ? `<span class="badge warn">${L('申诉期内', 'Appeal open')}</span>` : `<span class="badge bad">${L('已生效', 'Final')}</span>`}
      </div>
      <div class="small muted" style="margin-top:4px">${esc(r.reporter.email || '')} → ${esc(r.reported.email || '')} · ${esc(fmtTime(r.created_at))} · ${effectText(r.effect)}</div>
      <div style="margin-top:6px">${tripLine(r.trip)}</div>
      <div style="margin-top:6px;white-space:pre-wrap">“${esc(r.reason)}”</div>
      ${evidenceThumbs(r.evidence)}
      ${r.status === 'appealed' ? `<div class="appeal"><strong class="small">${L('申诉', 'Appeal')} (${esc(fmtTime(r.appealed_at))})</strong><div style="white-space:pre-wrap">${esc(r.appeal_reason)}</div>${evidenceThumbs(r.appeal_evidence)}</div>` : ''}
      ${selectable ? '' : `<div class="actions" style="margin-top:8px"><button class="btn sm danger" data-del-report="${r.id}" data-active="${r.status === 'active' ? 1 : 0}">${L('删除这条举报', 'Delete this report')}</button></div>`}
    </div>`;
}

const reportDeleteText = (n, active) => L(
  `将删除 ${n} 条举报和证据截图${active ? `，其中 ${active} 条还没申诉，删除后会给被举报人恢复 1 分` : ''}。`,
  `This deletes ${n} ${n === 1 ? 'report' : 'reports'} and the evidence${active ? `; ${active} not yet appealed, so the reported user gets 1 point back for each` : ''}.`,
);

function bindReportDeletes() {
  app.querySelectorAll('[data-del-report]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`${reportDeleteText(1, Number(b.dataset.active))}\n\n${PERMANENT()}`)) return;
    try {
      const r = await api('/admin/reports/delete', { method: 'POST', body: { ids: [b.dataset.delReport] } });
      toast(r.restored ? L('已删除，并恢复了 1 分', 'Deleted and 1 point restored') : L('已删除', 'Deleted'));
      router();
    } catch (err) { toast(err.message, true); }
  }));
}

const resetConfirm = (name) => L(`把 ${name} 的信誉分重置为 3 分，并清除限制次数和黑名单？`, `Reset ${name}'s credit to 3 and clear restrictions and blacklist?`);

function bindCreditButtons(u) {
  app.querySelectorAll('[data-credit]').forEach((b) => b.addEventListener('click', async () => {
    const action = b.dataset.credit;
    const text = action === 'reset'
      ? resetConfirm(u.name)
      : L(`把 ${u.name} 拉入黑名单？之后 TA 只能浏览，不能发帖或拼车，直到你重置信誉。`, `Blacklist ${u.name}? They'll only be able to browse — no posting or carpooling — until you reset their credit.`);
    if (!confirm(text)) return;
    try {
      await api(`/admin/users/${u.id}/credit`, { method: 'POST', body: { action } });
      toast(action === 'reset' ? L('已重置', 'Reset') : L('已拉黑', 'Blacklisted'));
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
      <select class="pick" id="report-status">${opt('', L('全部举报', 'All reports'))}${opt('active', L('未申诉', 'Not appealed'))}${opt('appealed', L('已申诉', 'Appealed'))}</select>
      <span class="small muted">${L(`共 ${reports.length} 条（最多显示 300）`, `${reports.length} reports (showing up to 300)`)}</span>
    </div>
    <div id="report-list">
      <div class="bulkbar hidden"><span class="bulk-count"></span><button class="btn sm danger bulk-delete" type="button">${L('删除所选举报', 'Delete selected reports')}</button></div>
      ${reports.length ? `<label class="check small" style="margin-bottom:8px"><input type="checkbox" data-all> ${L('全选', 'Select all')}</label>
        <div class="stack">${reports.map((r) => adminReportCard(r)).join('')}</div>` : `<div class="card empty">${L('没有举报。', 'No reports.')}</div>`}
    </div>`;
  document.getElementById('report-status').addEventListener('change', (e) => {
    location.hash = `#/admin?tab=reports${e.target.value ? `&status=${e.target.value}` : ''}`;
  });
  const byId = Object.fromEntries(reports.map((r) => [r.id, r]));
  bindBulk(document.getElementById('report-list'), {
    noun: ['举报', 'reports'],
    describe: (ids) => reportDeleteText(ids.length, ids.filter((id) => byId[id].status === 'active').length),
    onDelete: async (ids) => {
      const r = await api('/admin/reports/delete', { method: 'POST', body: { ids } });
      return L(`已删除 ${r.deleted} 条举报${r.restored ? `，恢复了 ${r.restored} 人次的分数` : ''}`,
        `Deleted ${r.deleted} reports${r.restored ? `, restored ${r.restored} points` : ''}`);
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
      <td><button class="btn sm" data-reset="${u.id}" data-name="${esc(u.name)}">${L('重置', 'Reset')}</button></td>
    </tr>`).join('');
  app.innerHTML = `${head}
    <p class="small muted" style="margin-top:0">${L('信誉分不满、被限制使用过或在黑名单里的用户。「重置」会恢复 3 分，并清除限制次数和黑名单。要拉黑某人，到用户详情页操作。', 'Users below full credit, restricted before, or blacklisted. "Reset" restores 3 points and clears restrictions and blacklist. To blacklist someone, open their user page.')}</p>
    <div class="card"><div class="table-wrap"><table class="tbl">
      <thead><tr><th>${L('用户', 'User')}</th><th>${L('信誉分', 'Credit')}</th><th>${L('状态', 'Status')}</th><th>${L('限制次数', 'Restrictions')}</th><th>${L('被举报', 'Reported')}</th><th>${L('下次恢复', 'Next point')}</th><th></th></tr></thead>
      <tbody>${rows || `<tr><td colspan="7" class="muted">${L('没有信誉异常的用户 🎉', 'Everyone is in good standing 🎉')}</td></tr>`}</tbody>
    </table></div></div>`;
  app.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(resetConfirm(b.dataset.name))) return;
    try { await api(`/admin/users/${b.dataset.reset}/credit`, { method: 'POST', body: { action: 'reset' } }); toast(L('已重置', 'Reset')); router(); }
    catch (err) { toast(err.message, true); }
  }));
}

// ---------- boot ----------

window.addEventListener('hashchange', router);
(async () => {
  try { await loadMe(); } catch { /* offline or server error: continue as guest */ }
  router();
})();
