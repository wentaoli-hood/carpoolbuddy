// Put the test accounts (from create-test-users.mjs) into different credit states, purely by
// confirming rides and reporting each other after departure — the same way real users would:
//   testuser1, testuser2  → banned (3 reports each, from testuser7/8/9 on their driver trips)
//   testuser5, testuser6  → 1 point (2 reports each, from the drivers testuser3 and testuser1)
// Every trip departs ~70 s after it's posted; the script waits for departure, then reports
// with a generated "screenshot" as evidence.
//
// Usage:
//   TEST_PASSWORD='…' node scripts/seed-credit-demo.mjs https://carpoolbuddy.<subdomain>.workers.dev
// Run it once: running again files more reports (and will push testuser5/6 to a ban).

import zlib from 'node:zlib';

const base = new URL(process.argv[2] || 'http://localhost:8787').origin;
const password = process.env.TEST_PASSWORD;
if (!password) { console.error('Set TEST_PASSWORD first.'); process.exit(1); }

// A small solid-colour PNG to stand in for a chat screenshot.
function png(w, h, [r, g, b]) {
  const row = Buffer.alloc(w * 3 + 1);
  for (let x = 0; x < w; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}
const SHOT = png(240, 420, [159, 232, 112]);

async function req(sid, method, path, body) {
  const headers = { origin: base, cookie: sid || '' };
  let payload = body;
  if (body && !(body instanceof FormData)) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  const res = await fetch(`${base}${path}`, { method, headers, body: payload });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${data.error || res.status}`);
  return { data, res };
}

const users = {};
async function login(n) {
  const { res } = await req(null, 'POST', '/auth/login', { email: `testuser${n}@example.com`, password });
  users[n] = res.headers.getSetCookie().find((c) => c.startsWith('sid=')).split(';')[0];
}

// [driver, passengers, who reports whom]
const trips = [
  { driver: 1, riders: [7, 8, 9], reports: [[7, 1], [8, 1], [9, 1]], resort: 'blue-mountain', origin: 'Finch Station' },
  { driver: 2, riders: [7, 8, 9], reports: [[7, 2], [8, 2], [9, 2]], resort: 'mount-st-louis', origin: 'Union Station' },
  { driver: 3, riders: [5, 6], reports: [[3, 5], [3, 6]], resort: 'horseshoe', origin: 'Kennedy Station' },
  { driver: 1, riders: [5, 6], reports: [[1, 5], [1, 6]], resort: 'blue-mountain', origin: 'Don Mills' },
];
const REASONS = [
  '出发前半小时突然说不去了，微信也不回。',
  '到了约定时间没出现，电话打了三次都没接。',
  '临时取消，害我们整车人等了 40 分钟。',
];

for (const n of new Set(trips.flatMap((t) => [t.driver, ...t.riders, ...t.reports.flat()]))) await login(n);
console.log('Logged in:', Object.keys(users).map((n) => `testuser${n}`).join(', '));

const departAt = new Date(Date.now() + 70_000).toISOString();
for (const t of trips) {
  const { data } = await req(users[t.driver], 'POST', '/api/posts', {
    kind: 'driver', city: 'toronto', category: 'ski', resort: t.resort, origin: t.origin,
    depart_at: departAt, seats: t.riders.length, notes: '信誉分测试行程',
  });
  t.post = data.id;
  t.requestOf = {};
  for (const r of t.riders) {
    const { data: rq } = await req(users[r], 'POST', `/api/posts/${t.post}/requests`, { seats: 1 });
    t.requestOf[r] = rq.id;
    await req(users[t.driver], 'POST', `/api/requests/${rq.id}/accept`);
  }
  console.log(`Trip by testuser${t.driver}: confirmed ${t.riders.map((r) => `testuser${r}`).join(', ')}`);
}

const wait = Date.parse(departAt) - Date.now() + 5000;
console.log(`Waiting ${Math.ceil(wait / 1000)} s for departure…`);
await new Promise((ok) => setTimeout(ok, wait));

let k = 0;
for (const t of trips) {
  for (const [from, against] of t.reports) {
    const requestId = from === t.driver ? t.requestOf[against] : t.requestOf[from];
    const fd = new FormData();
    fd.append('request_id', requestId);
    fd.append('reason', REASONS[k++ % REASONS.length]);
    fd.append('evidence', new Blob([SHOT], { type: 'image/png' }), 'chat.png');
    const { data } = await req(users[from], 'POST', '/api/reports', fd);
    console.log(`testuser${from} reported testuser${against} → ${data.effect}`);
  }
}

console.log('\nResult:');
for (const n of [1, 2, 5, 6]) {
  const { data } = await req(users[n] || (await login(n), users[n]), 'GET', '/api/me');
  const c = data.user.credit;
  console.log(`testuser${n}: ${c.credit}/3${c.banned_until ? `, banned until ${c.banned_until}` : ''}${c.warning ? ', ⚠️' : ''}`);
}
