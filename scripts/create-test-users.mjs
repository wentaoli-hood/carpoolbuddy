// Create email+password test accounts: testuser1@example.com … testuserN@example.com.
// Each gets a nickname, city (Toronto) and WeChat ID so it can post and request right away;
// the first 3 also get a car so they can post as drivers.
//
// Usage (the password comes from an env var so it never lands in the repo or shell history files):
//   read -s TEST_PASSWORD && export TEST_PASSWORD
//   node scripts/create-test-users.mjs https://carpoolbuddy.<subdomain>.workers.dev 10
//
// Re-running is safe: existing accounts are logged into and their profile is refreshed.

const [base = 'http://localhost:8787', countArg = '10'] = process.argv.slice(2);
const count = Number(countArg);
const password = process.env.TEST_PASSWORD;
if (!password || password.length < 8) {
  console.error('Set TEST_PASSWORD (at least 8 characters) first.');
  process.exit(1);
}
const origin = new URL(base).origin;

async function post(path, body, cookie) {
  const res = await fetch(`${origin}${path}`, {
    method: path.startsWith('/api/') ? 'PUT' : 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const sid = res.headers.getSetCookie?.().find((c) => c.startsWith('sid='))?.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => ({})), sid };
}

for (let i = 1; i <= count; i++) {
  const email = `testuser${i}@example.com`;
  const name = `testuser${i}`;
  let r = await post('/auth/register', { email, password, display_name: name });
  let how = 'created';
  if (r.status === 409) {
    r = await post('/auth/login', { email, password });
    how = 'exists';
  }
  if (!r.sid) {
    console.log(`✗ ${email}: ${r.data.error || r.status}`);
    continue;
  }
  const profile = await post('/api/me', { display_name: name, city: 'toronto', wechat_id: `${name}_wx` }, r.sid);
  let car = '';
  if (i <= 3) {
    const v = await post('/api/me/vehicle', { make_model: 'Toyota RAV4', color: '白', seats: 4, plate: `TEST${i}` }, r.sid);
    car = v.status === 200 ? ' + car' : ` (car failed: ${v.data.error})`;
  }
  console.log(`✓ ${email} ${how}${profile.status === 200 ? '' : ` (profile failed: ${profile.data.error})`}${car}`);
}
