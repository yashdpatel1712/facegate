// Fills a running FaceGate with made-up organisations, then plays the part of their gate devices until stopped.
// Run: npm run demo   Safe to run again: organisations that already exist are left as they are.
import zlib from 'node:zlib';
if (process.env.DEMO_MODE !== '1') throw new Error('DEMO_MODE is not 1, so this looks like a live server. Demo data was not added.');
const B = `http://127.0.0.1:${process.env.PORT || 4000}/api`, PW = 'Demo@12345';
const pick = a => a[Math.floor(Math.random() * a.length)], sleep = ms => new Promise(r => setTimeout(r, ms));
const client = () => { let cookie = ''; return async (method, path, body, headers = {}) => {
  const form = body instanceof FormData, r = await fetch(B + path, { method, headers: { cookie, ...(body && !form && { 'content-type': 'application/json' }), ...headers }, body: body && (form ? body : JSON.stringify(body)) });
  const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(`${method} ${path}: ${j.error}`), { status: r.status }); return j; }; };
const login = async (email, password = PW) => { const c = client(); await c('POST', '/auth/login', { email, password }); return c; };

// a simple cartoon face as PNG, so no real person's photo is used
function face(seed) {
  const N = 240, skin = [[241, 194, 150], [224, 172, 125], [198, 134, 88], [160, 102, 66]][seed % 4], bg = [[205, 226, 220], [250, 225, 160], [214, 218, 240], [240, 210, 200], [215, 232, 196]][seed % 5], hair = [[35, 28, 26], [62, 42, 30], [120, 120, 120]][seed % 3], shirt = [[29, 90, 86], [150, 60, 60], [60, 80, 150], [120, 90, 40]][(seed * 7) % 4];
  const rows = []; const el = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
  for (let y = 0; y < N; y++) { const row = Buffer.alloc(1 + N * 3); for (let x = 0; x < N; x++) {
    let c = bg; if (el(x, y, 120, 250, 92, 70)) c = shirt; if (el(x, y, 120, 98, 66, 72)) c = hair; if (seed % 2 && el(x, y, 120, 135, 72, 75)) c = hair; if (x > 102 && x < 138 && y > 160 && y < 196) c = skin; if (el(x, y, 120, 122, 54, 64)) c = skin;
    if (el(x, y, 100, 114, 6, 7) || el(x, y, 140, 114, 6, 7)) c = [30, 30, 30]; if (el(x, y, 120, 150, 20, 10) && y > 150) c = [150, 50, 50]; row.set(c, 1 + x * 3); } rows.push(row); }
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8 + b.length); o.writeUInt32BE(d.length); b.copy(o, 4); o.writeUInt32BE(zlib.crc32(b), 4 + b.length); return o; };
  const h = Buffer.alloc(13); h.writeUInt32BE(N); h.writeUInt32BE(N, 4); h[8] = 8; h[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', h), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
// people: name, category, site number, status, from, to, days
const WEEK = [1, 2, 3, 4, 5, 6], OFFICE = [1, 2, 3, 4, 5], ALL = [0, 1, 2, 3, 4, 5, 6];
const ORGS = [
  { key: 'society', org: 'Shanti Society', type: 'society', plan: 'basic', admin: 'Asha Patel', sites: [['A Wing', ['Main Gate', 'Back Gate']], ['B Wing', ['B Wing Gate']]], members: ['Meena Shah', 'Kiran Desai'],
    people: [['Ramesh Kumar', 'staff', 0, 'active', '06:00', '20:00', WEEK], ['Sunita Devi', 'domestic help', 0, 'active', '07:00', '12:00', ALL], ['Harish Patel', 'resident', 0, 'active'], ['Jyoti Patel', 'resident', 0, 'active'], ['Imran Sheikh', 'driver', 0, 'active', '08:00', '21:00', WEEK], ['Lata Ben', 'domestic help', 1, 'active', '08:00', '14:00', ALL], ['Nilesh Joshi', 'resident', 1, 'active'], ['Pooja Joshi', 'resident', 1, 'active'], ['Vikram Solanki', 'vendor', 0, 'blocked'], ['Mahesh Night Watch', 'staff', 0, 'active', '21:00', '07:00', ALL]],
    asks: [['Kamla Ben', 'domestic help'], ['Raju Driver', 'driver']] },
  { key: 'hospital', org: 'City Care Hospital', type: 'hospital', plan: 'pro', admin: 'Dr Neha Mehta', sites: [['OPD Building', ['OPD Entrance', 'Emergency Gate']], ['Staff Block', ['Staff Gate']]], members: ['Dr Rohan Iyer'],
    people: [['Dr Rohan Iyer', 'staff', 0, 'active'], ['Dr Kavita Rao', 'staff', 0, 'active', '09:00', '18:00', WEEK], ['Nurse Anita', 'staff', 0, 'active', '08:00', '20:00', ALL], ['Nurse Joseph', 'staff', 1, 'active', '20:00', '08:00', ALL], ['Deepak Ward Boy', 'staff', 1, 'active', '07:00', '19:00', WEEK], ['Sanjay Lab', 'staff', 1, 'active', '09:00', '17:00', WEEK], ['MedSupply Vendor', 'vendor', 0, 'active', '10:00', '16:00', OFFICE], ['Old Contractor', 'vendor', 0, 'blocked']],
    asks: [['Visiting Physio', 'visitor']] },
  { key: 'office', org: 'Vertex Office', type: 'office', plan: 'trial', admin: 'Arjun Nair', sites: [['Head Office', ['Reception', 'Parking Gate']]], members: ['Priya Menon'],
    people: [['Priya Menon', 'staff', 0, 'active', '08:00', '21:00', OFFICE], ['Rahul Verma', 'staff', 0, 'active', '08:00', '21:00', OFFICE], ['Fatima Khan', 'staff', 0, 'active', '08:00', '21:00', OFFICE], ['Suresh Housekeeping', 'staff', 0, 'active', '06:00', '11:00', WEEK], ['Pantry Vendor', 'vendor', 0, 'active', '09:00', '15:00', OFFICE], ['Former Intern', 'staff', 0, 'blocked']],
    asks: [['Interview Guest', 'visitor']] },
];
const ist = d => new Date(+d + 330 * 60_000), hhmm = d => d.toISOString().slice(11, 16);
const allowed = (p, at) => { const t = ist(at), h = hhmm(t), [a, b] = [p.time_from, p.time_to]; return p.days.split(',').includes(String(t.getUTCDay())) && (a <= b ? h >= a && h <= b : h >= a || h <= b); };
function entry(people, at) {
  const out = (p, ok, reason) => ({ uid: crypto.randomUUID(), person_id: p?.id ?? null, result: ok ? 'allowed' : 'denied', reason, at: at.toISOString() }), n = Math.random();
  if (n < 0.07) return out(null, false, 'face not recognised');
  const p = pick(people.filter(x => (n < 0.12 ? x.status === 'blocked' : x.status === 'active' && (n < 0.18 || allowed(x, at)))));
  if (!p) return null; if (p.status === 'blocked') return out(p, false, 'blocked');
  return allowed(p, at) ? out(p, true, 'ok') : out(p, false, p.days.split(',').includes(String(ist(at).getUTCDay())) ? 'outside allowed time' : 'day not allowed');
}
async function build(o, sup) {
  const { id } = await sup('POST', '/super/tenants', { org: o.org, type: o.type, name: o.admin, email: `${o.key}@demo.test`, password: PW }); await sup('PATCH', `/super/tenants/${id}`, { plan: o.plan });
  const a = await login(`${o.key}@demo.test`), sites = [];
  for (const [name, gates] of o.sites) { const s = (await a('POST', '/sites', { name })).id; sites.push(s); for (const g of gates) await sup('POST', '/gates', { name: g, site_id: s }, { 'x-tenant': String(id) }); }
  const user = (name, role, email, site = 0) => a('POST', '/users', { name, role, email: `${email}@demo.test`, password: PW, site_id: sites[site] });
  await user(`${o.org.split(' ')[0]} Manager`, 'manager', `${o.key}.manager`); await user('Gopal Guard', 'guard', `${o.key}.guard`);
  for (const [i, m] of o.members.entries()) await user(m, 'member', `${o.key}.member${i ? i + 1 : ''}`);
  for (const [i, [name, category, site, status, time_from, time_to, days]] of o.people.entries()) {
    const p = (await a('POST', '/people', { name, category, site_id: sites[site], mobile: `90000000${String(i + 10)}`, time_from, time_to, days })).id, f = new FormData();
    await a('POST', `/people/${p}/consent`); f.append('photo', new Blob([face(i + o.org.length)]), 'face.png'); await a('POST', `/people/${p}/photos`, f); await a('POST', `/people/${p}/status`, { status });
  }
  const m = await login(`${o.key}.member@demo.test`); for (const [name, category] of o.asks) await m('POST', '/people', { name, category });
  await approveHelper(a, m);
}
// the member's first helper is approved, so the member has a history to look at
async function approveHelper(a, m) {
  const p = (await m('GET', '/people')).at(-1), f = new FormData(); if (!p || p.status !== 'pending') return null;
  await a('POST', `/people/${p.id}/consent`); f.append('photo', new Blob([face(p.id)]), 'face.png'); await a('POST', `/people/${p.id}/photos`, f); await a('POST', `/people/${p.id}/status`, { status: 'active' });
  return p;
}
const sup = await login(process.env.SUPER_EMAIL, process.env.SUPER_PASSWORD).catch(e => { throw new Error(`Super admin login failed (${e.message}). If you changed the password, put the new one in api/.env as SUPER_PASSWORD.`); });
const have = new Set((await sup('GET', '/super/users')).map(u => u.email)), devices = [];
for (const o of ORGS) {
  const fresh = !have.has(`${o.key}@demo.test`); if (fresh) await build(o, sup);
  let a; try { a = await login(`${o.key}@demo.test`); } catch (e) { console.log(`${o.org}: skipped, ${e.message}`); continue; }
  const org = { 'x-tenant': String((await a('GET', '/me')).tenant_id) }; // only FaceGate itself may add and pair gates
  const people = await a('GET', '/people'), gates = (await a('GET', '/gates')).filter(g => g.name !== 'Mobile Camera Gate' && !g.paused); // that one belongs to phone-camera.sh
  for (const g of gates) {
    const d = client(), h = { 'x-device-key': (await d('POST', '/device/pair', { code: (await sup('POST', `/gates/${g.id}/pair`, {}, org)).code })).key }, mine = people.filter(p => p.site_id === g.site_id);
    if (fresh) { const logs = []; for (let i = 0; i < 160; i++) { const at = new Date(Date.now() - Math.random() * 7 * 86400_000), hr = ist(at).getUTCHours(); if ((hr < 6 || hr > 21) && Math.random() < 0.8) continue; const l = entry(mine, at); if (l) logs.push(l); } await d('POST', '/device/logs', { logs }, h); }
    devices.push({ d, h, g, mine, org: o.org });
  }
  console.log(`${o.org}: ${fresh ? 'added' : 'already there'}, ${gates.length} gates`);
}
if (!have.has('greenpark@demo.test')) await client()('POST', '/auth/signup', { org: 'Green Park Society', type: 'society', name: 'Bhavna Trivedi', email: 'greenpark@demo.test', password: PW });
console.log(`Demo logins (password ${PW}): ${ORGS.map(o => `${o.key}@demo.test`).join(', ')}, and .manager .guard .member, such as society.guard@demo.test`);
if (process.argv.includes('--once')) process.exit();
console.log('Pretending to be the gate devices. Press Ctrl+C to stop; the gates then show as offline.');
let next = Date.now() + 5000;
for (;;) {
  await Promise.all(devices.map(async x => { try { if ((await x.d('GET', '/device/commands', undefined, x.h)).open) console.log(`${x.org}, ${x.g.name}: OPENED by staff (simulated)`); } catch (e) { if (e.status === 401) x.gone = true; } }));
  for (let i = devices.length; i--;) if (devices[i].gone) devices.splice(i, 1); // deleted or paired with something else
  if (Date.now() > next && devices.length) { next = Date.now() + 25_000 + Math.random() * 35_000; const x = pick(devices), l = entry(x.mine, new Date()); if (l) await x.d('POST', '/device/logs', { logs: [l] }, x.h).catch(() => {}); }
  await sleep(1000);
}
