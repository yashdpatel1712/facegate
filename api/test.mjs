// Runs the real server against a separate *_test database. That database is wiped on every run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mysql from 'mysql2/promise';

const DB = process.env.TEST_DB_NAME || `${process.env.DB_NAME}_test`;
if (!DB.endsWith('_test')) throw new Error('Test database name must end in _test');
const PORT = 4999, B = `http://127.0.0.1:${PORT}/api`, PW = 'password1234', SUPER = 'superpassword1';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facegate-test-'));
const env = { ...process.env, DB_NAME: DB, PORT: String(PORT), PHOTO_DIR: dir, DEMO_MODE: '1', COOKIE_SECURE: '0', SUPER_EMAIL: 'super@example.com', SUPER_PASSWORD: SUPER };
let server, db;
const JPG = Buffer.from([0xff, 0xd8, 1, 2, 3, 4]);

const client = () => {
  let cookie = '';
  return async (method, p, body, headers = {}) => {
    const form = body instanceof FormData;
    const r = await fetch(B + p, { method, headers: { ...(cookie && { cookie }), ...(body && !form && { 'content-type': 'application/json' }), ...headers }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
    const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const buf = Buffer.from(await r.arrayBuffer()); let j; try { j = JSON.parse(buf); } catch { j = buf; }
    return { s: r.status, j };
  };
};
const login = async (email, password = PW) => { const c = client(), r = await c('POST', '/auth/login', { email, password }); assert.equal(r.s, 200, `login ${email}: ${JSON.stringify(r.j)}`); return c; };
const photo = (b = JPG, angle) => { const f = new FormData(); if (angle) f.append('angle', angle); f.append('photo', new Blob([b]), 'a.jpg'); return f; };
const is = (r, s) => assert.equal(r.s, s, JSON.stringify(r.j));
const S = {}; // shared fixtures

before(async () => {
  const c = { host: env.DB_HOST, port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD, database: DB, allowPublicKeyRetrieval: true, multipleStatements: true };
  db = await mysql.createConnection(c);
  const [t] = await db.query('SHOW TABLES');
  await db.query('SET FOREIGN_KEY_CHECKS=0');
  for (const r of t) await db.query('DROP TABLE ??', [Object.values(r)[0]]);
  await db.query('SET FOREIGN_KEY_CHECKS=1');
  execFileSync(process.execPath, ['--import', 'tsx', 'src/setup.ts'], { env, stdio: 'pipe' });
  server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/me'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  for (const [org, email] of [['Org A', 'a@example.com'], ['Org B', 'b@example.com']])
    is(await client()('POST', '/auth/signup', { org, name: 'Admin', email, password: PW, type: 'society' }), 200);
  is(await client()('POST', '/auth/login', { email: 'a@example.com', password: PW }), 403); // pending
  S.sup = await login('super@example.com', SUPER);
  S.tenants = (await S.sup('GET', '/super/tenants')).j;
  for (const t of S.tenants) is(await S.sup('PATCH', `/super/tenants/${t.id}`, { status: 'active' }), 200);
  S.orgA = String(S.tenants.find(t => t.name === 'Org A').id);
  S.fg = (m, p, body) => S.sup(m, p, body, { 'x-tenant': S.orgA }); // FaceGate working inside org A: the only way to change gates
  S.a = await login('a@example.com'); S.b = await login('b@example.com');
  S.s1 = (await S.a('POST', '/sites', { name: 'North' })).j.id; S.s2 = (await S.a('POST', '/sites', { name: 'South' })).j.id;
  S.g1 = (await S.fg('POST', '/gates', { name: 'G1', site_id: S.s1 })).j.id; S.g2 = (await S.fg('POST', '/gates', { name: 'G2', site_id: S.s2 })).j.id;
  for (const [role, site, n] of [['manager', S.s1, 'mgr'], ['guard', S.s1, 'guard'], ['member', S.s1, 'mem'], ['member', S.s1, 'mem2']]) {
    is(await S.a('POST', '/users', { name: n, email: `${n}@example.com`, password: PW, role, site_id: site }), 200); S[n] = await login(`${n}@example.com`);
  }
  S.p1 = (await S.a('POST', '/people', { name: 'Ramesh', site_id: S.s1 })).j.id; S.p2 = (await S.a('POST', '/people', { name: 'Suresh', site_id: S.s2 })).j.id;
});
after(async () => { server?.kill(); await db?.end(); fs.rmSync(dir, { recursive: true, force: true }); });

test('no login, no data', async () => { for (const p of ['/me', '/people', '/logs', '/users', '/photos/1', '/super/tenants', '/audit']) is(await client()('GET', p), 401); });
test('empty and malformed login is refused cleanly', async () => {
  is(await client()('POST', '/auth/login'), 401); is(await client()('POST', '/auth/login', { email: { a: 1 }, password: [] }), 401);
});
test('org B cannot touch anything in org A', async () => {
  const { b, p1, g1, s1 } = S;
  for (const [m, p, body] of [['POST', `/people/${p1}/consent`], ['POST', `/people/${p1}/consent/withdraw`], ['POST', `/people/${p1}/status`, { status: 'blocked' }], ['PUT', `/people/${p1}/rules`, {}],
    ['GET', `/people/${p1}/photos`], ['POST', `/people/${p1}/photos`, photo()], ['DELETE', `/people/${p1}`], ['POST', `/gates/${g1}/open`, { reason: 'x' }],
    ['PATCH', `/sites/${s1}`, { name: 'x' }], ['POST', '/people', { name: 'x', site_id: s1 }], ['POST', '/users', { name: 'x', email: 'x@example.com', password: PW, role: 'guard', site_id: s1 }],
    ['POST', '/demo/recognize', { gate_id: g1, person_id: p1 }]]) { const r = await b(m, p, body); assert.equal(r.s, 404, `${m} ${p} gave ${r.s}`); }
  for (const p of ['/people', '/gates', '/sites', '/logs']) assert.deepEqual((await b('GET', p)).j, [], p);
  const uid = (await S.a('GET', '/users')).j.find(u => u.role === 'guard').id;
  is(await b('POST', `/users/${uid}/password`, { password: PW }), 404);
  await b('POST', `/users/${uid}/active`, { active: false }); is(await S.guard('GET', '/me'), 200);
});
test('manager is limited to own site and lower roles', async () => {
  const m = S.mgr;
  assert.deepEqual((await m('GET', '/people')).j.map(p => p.id), [S.p1]); assert.deepEqual((await m('GET', '/gates')).j.map(g => g.id), [S.g1]);
  is(await m('POST', `/people/${S.p2}/consent`), 404); is(await m('POST', `/gates/${S.g2}/open`, { reason: 'x' }), 404);
  is(await m('POST', '/users', { name: 'x', email: 'x1@example.com', password: PW, role: 'manager', site_id: S.s1 }), 403);
  is(await m('POST', '/users', { name: 'x', email: 'x1@example.com', password: PW, role: 'guard', site_id: S.s2 }), 404);
  for (const [me, p] of [['POST', '/sites'], ['GET', '/audit'], ['GET', '/super/tenants']]) is(await m(me, p, me === 'POST' ? { name: 'x' } : undefined), 403);
});
test('guard and member permissions', async () => {
  for (const p of ['/people', '/users', '/logs.csv', '/audit']) is(await S.guard('GET', p), 403);
  is(await S.guard('GET', '/logs'), 200); is(await S.guard('GET', '/overview'), 200);
  is(await S.mem('GET', '/gates'), 403); is(await S.mem('POST', `/gates/${S.g1}/open`, { reason: 'x' }), 403);
  const id = (await S.mem('POST', '/people', { name: 'Maid', site_id: S.s2, valid_until: '2099-01-01' })).j.id;
  const [h] = (await S.mem('GET', '/people')).j; assert.equal(h.id, id); assert.equal(h.site_id, S.s1); assert.equal(h.status, 'pending');
  assert.deepEqual((await S.mem2('GET', '/people')).j, []);
  is(await S.mem('POST', `/people/${id}/consent`), 403); is(await S.mem('POST', `/people/${id}/status`, { status: 'active' }), 403);
});
test('guard sees only 24 hours of logs', async () => {
  await db.query("INSERT INTO access_logs(uid,tenant_id,gate_id,result,reason,method,at) VALUES(UUID(),?,?,'denied','old one','face',UTC_TIMESTAMP() - INTERVAL 30 HOUR)", [S.orgA, S.g1]);
  assert.ok((await S.a('GET', '/logs')).j.some(l => l.reason === 'old one')); assert.ok(!(await S.guard('GET', '/logs')).j.some(l => l.reason === 'old one'));
});
test('super admin can work in any organisation, and it is recorded', async () => {
  const h = { 'x-tenant': S.orgA }, users = (await S.sup('GET', '/super/users')).j, id = n => String(users.find(u => u.name === n).id);
  is(await S.sup('GET', '/people'), 403); // no organisation chosen
  assert.equal((await S.sup('GET', '/people', null, h)).j.length, 3);
  is(await S.sup('GET', '/people', null, { 'x-tenant': '999999' }), 410);
  is(await S.sup('POST', `/super/tenants/${S.orgA}/enter`), 200);
  const site = await S.sup('POST', '/sites', { name: 'By super' }, h); is(site, 200); is(await S.sup('DELETE', `/sites/${site.j.id}`, null, h), 200);
  const au = (await S.a('GET', '/audit')).j; assert.ok(au.some(x => x.user === 'FaceGate super admin' && x.action.includes('opened the dashboard'))); assert.ok(au.some(x => x.action.includes('POST /sites')));
  // through the eyes of a user: that user's limits apply
  is(await S.sup('GET', '/people', null, { ...h, 'x-as-user': id('guard') }), 403); is(await S.sup('GET', '/logs', null, { ...h, 'x-as-user': id('guard') }), 200);
  assert.deepEqual((await S.sup('GET', '/people', null, { ...h, 'x-as-user': id('mem') })).j.map(p => p.name), ['Maid']);
  assert.deepEqual((await S.sup('GET', '/gates', null, { ...h, 'x-as-user': id('mgr') })).j.map(g => g.id), [S.g1]);
  const orgB = String(S.tenants.find(t => t.name === 'Org B').id); is(await S.sup('GET', '/logs', null, { 'x-tenant': orgB, 'x-as-user': id('guard') }), 410);
  // these headers and routes do nothing for anybody else
  assert.deepEqual((await S.b('GET', '/people', null, { ...h, 'x-as-user': id('mgr') })).j, []);
  for (const c of [S.a, S.mgr, S.guard, S.mem]) for (const [m, p] of [['GET', '/super/users'], ['GET', '/super/setup'], ['POST', '/super/tenants'], ['PATCH', `/super/tenants/${orgB}`], ['DELETE', `/super/tenants/${orgB}`], ['POST', `/super/tenants/${orgB}/enter`]]) is(await c(m, p, m === 'GET' ? undefined : { name: 'Org B' }), 403);
});
test('super admin creates, edits and deletes an organisation with all its data', async () => {
  const r = await S.sup('POST', '/super/tenants', { org: 'City Hospital', type: 'hospital', name: 'Dr', email: 'city@example.com', password: PW }); is(r, 200); const id = r.j.id, h = { 'x-tenant': String(id) };
  const c = await login('city@example.com'); is(await S.sup('POST', '/super/tenants', { org: 'X', type: 'office', name: 'x', email: 'city@example.com', password: PW }), 409);
  is(await S.sup('PATCH', `/super/tenants/${id}`, { name: 'City Care', type: 'office' }), 200); const t = (await S.sup('GET', '/super/tenants')).j.find(x => x.id === id); assert.equal(t.name, 'City Care'); assert.equal(t.status, 'active');
  const site = (await c('POST', '/sites', { name: 'Main' })).j.id, gate = (await S.sup('POST', '/gates', { name: 'G', site_id: site }, h)).j.id, p = (await c('POST', '/people', { name: 'P', site_id: site })).j.id;
  await c('POST', `/people/${p}/consent`); await c('POST', `/people/${p}/photos`, photo()); await S.sup('POST', `/gates/${gate}/pair`, {}, h); await c('POST', `/gates/${gate}/open`, { reason: 'x' });
  const before = (await S.a('GET', '/people')).j.length, files = fs.readdirSync(dir).length;
  is(await S.sup('DELETE', `/super/tenants/${id}`, { name: 'wrong' }), 400); is(await S.sup('DELETE', `/super/tenants/${id}`, { name: 'City Care' }), 200);
  assert.equal(fs.readdirSync(dir).length, files - 1); is(await c('GET', '/me'), 401); is(await S.sup('GET', '/people', null, h), 410); assert.equal((await S.a('GET', '/people')).j.length, before);
  for (const x of ['users', 'sites', 'gates', 'devices', 'persons', 'photos', 'access_logs']) assert.equal((await db.query('SELECT COUNT(*) n FROM ?? WHERE tenant_id=?', [x, id]))[0][0].n, 0, x);
});
test('setup guide lists every gate', async () => { const r = await S.sup('GET', '/super/setup'); is(r, 200); assert.ok(r.j.dir.startsWith('/')); assert.ok(r.j.gates.some(g => g.id === S.g1 && g.org === 'Org A')); });
test('edit and delete people, users, gates and sites', async () => {
  const { a, b } = S, site = (await a('POST', '/sites', { name: 'Temp' })).j.id, gate = (await S.fg('POST', '/gates', { name: 'Old gate', site_id: site })).j.id;
  await a('POST', `/gates/${gate}/open`, { reason: 'x' });
  is(await a('POST', '/users', { name: 'T', email: 't@example.com', password: PW, role: 'member', site_id: site }), 200); const u = (await a('GET', '/users')).j.find(x => x.email === 't@example.com').id, t = await login('t@example.com');
  const p = (await t('POST', '/people', { name: 'Cook' })).j.id;
  for (const [m, path, body] of [['PATCH', `/users/${u}`, { name: 'x', email: 'z@example.com', role: 'org_admin' }], ['DELETE', `/users/${u}`], ['PATCH', `/people/${p}`, { name: 'x' }], ['DELETE', `/sites/${site}`]]) is(await b(m, path, body), 404);
  is(await S.mgr('DELETE', `/users/${u}`), 403); is(await S.mgr('PATCH', `/users/${u}`, {}), 403); is(await S.mgr('PATCH', `/people/${p}`, { name: 'x' }), 404); is(await S.mgr('PATCH', `/people/${S.p1}`, { name: 'Ramesh', site_id: S.s2 }), 404);
  is(await a('PATCH', `/people/${p}`, { name: 'Cook 2', mobile: '1', category: 'staff' }), 200); assert.equal((await a('GET', '/people')).j.find(x => x.id === p).name, 'Cook 2');
  is(await a('PATCH', `/users/${u}`, { name: 'T2', email: 'a@example.com', role: 'guard', site_id: site }), 409); is(await a('PATCH', `/users/${u}`, { name: 'T2', email: 't2@example.com', role: 'guard', site_id: site }), 200); is(await t('GET', '/people'), 403);
  const me = (await a('GET', '/me')).j.id; is(await a('DELETE', `/users/${me}`), 400); is(await a('PATCH', `/users/${me}`, { name: 'x', email: 'a@example.com', role: 'guard', site_id: site }), 400);
  is(await a('DELETE', `/sites/${site}`), 409); is(await a('DELETE', `/users/${u}`), 200); is(await t('GET', '/me'), 401); assert.equal((await a('GET', '/people')).j.find(x => x.id === p).member_id, null);
  is(await a('DELETE', `/people/${p}`), 200); is(await S.fg('DELETE', `/gates/${gate}`), 200); is(await a('POST', `/gates/${gate}/open`, { reason: 'x' }), 404); assert.ok(!(await a('GET', '/gates')).j.some(g => g.id === gate)); assert.ok((await a('GET', '/logs')).j.some(l => l.gate === 'Old gate'));
  is(await a('DELETE', `/sites/${site}`), 200); assert.ok(!(await a('GET', '/sites')).j.some(x => x.id === site)); is(await S.fg('POST', '/gates', { name: 'x', site_id: site }), 404);
});
test('consent, photos, withdraw, delete', async () => {
  const { a, p1 } = S;
  is(await a('POST', `/people/${p1}/photos`, photo()), 400); is(await a('POST', `/people/${p1}/status`, { status: 'active' }), 400);
  is(await a('POST', `/people/${p1}/consent`), 200); is(await a('POST', `/people/${p1}/photos`, photo(Buffer.from('<script>'))), 400);
  for (let i = 0; i < 5; i++) is(await a('POST', `/people/${p1}/photos`, photo()), 200);
  is(await a('POST', `/people/${p1}/photos`, photo()), 400);
  const ids = (await a('GET', `/people/${p1}/photos`)).j.map(x => x.id); assert.equal(ids.length, 5);
  assert.deepEqual((await a('GET', `/photos/${ids[0]}`)).j, JPG);
  is(await S.b('GET', `/photos/${ids[0]}`), 404); is(await S.b('DELETE', `/photos/${ids[0]}`), 404); is(await S.guard('GET', `/photos/${ids[0]}`), 403);
  for (const f of fs.readdirSync(dir)) assert.ok(!fs.readFileSync(path.join(dir, f)).includes(JPG), 'photo is encrypted on disk');
  is(await a('DELETE', `/photos/${ids[0]}`), 200); assert.equal(fs.readdirSync(dir).length, 4);
  is(await a('POST', `/people/${p1}/status`, { status: 'active' }), 200);
  is(await a('POST', `/people/${p1}/consent/withdraw`), 200); assert.equal(fs.readdirSync(dir).length, 0);
  const p = (await a('GET', '/people')).j.find(x => x.id === p1); assert.equal(p.status, 'pending'); assert.equal(p.consent, 0);
  await a('POST', `/people/${p1}/consent`); await a('POST', `/people/${p1}/photos`, photo()); await a('POST', `/people/${p1}/status`, { status: 'active' });
  const tmp = (await a('POST', '/people', { name: 'Tmp', site_id: S.s1 })).j.id;
  await a('POST', `/people/${tmp}/consent`); await a('POST', `/people/${tmp}/photos`, photo()); is(await a('DELETE', `/people/${tmp}`), 200); assert.equal(fs.readdirSync(dir).length, 1);
});
test('a photo from the same angle replaces the earlier one', async () => {
  const { a } = S, p = (await a('POST', '/people', { name: 'Angles', site_id: S.s1 })).j.id, u = `/people/${p}/photos`, list = async () => (await a('GET', u)).j, files = () => fs.readdirSync(dir).length, before = files();
  is(await a('POST', u, photo(JPG, 'front')), 400); await a('POST', `/people/${p}/consent`); is(await a('POST', u, photo(JPG, 'back')), 400);
  for (const x of ['front', 'right', 'left']) is(await a('POST', u, photo(JPG, x)), 200); const first = (await list())[0].id; is(await a('POST', u, photo(JPG, 'front')), 200);
  assert.deepEqual((await list()).map(x => x.angle).sort(), ['front', 'left', 'right']); assert.ok(!(await list()).some(x => x.id === first)); assert.equal(files(), before + 3);
  is(await a('POST', u, photo()), 200); is(await a('POST', u, photo()), 200); is(await a('POST', u, photo()), 400); is(await a('POST', u, photo(JPG, 'left')), 200); assert.equal((await list()).length, 5); is(await a('DELETE', `/people/${p}`), 200); assert.equal(files(), before);
});
test('rules input is validated', async () => {
  const u = `/people/${S.p1}/rules`;
  is(await S.a('PUT', u, { time_from: '25:00' }), 400); is(await S.a('PUT', u, { valid_until: 'soon' }), 400); is(await S.a('PUT', u, { days: [1, 2], time_from: '09:00', time_to: '18:00' }), 200);
  const p = (await S.a('GET', '/people')).j.find(x => x.id === S.p1); assert.equal(p.days, '1,2'); assert.equal(p.time_to, '18:00');
  is(await S.a('PUT', u, {}), 200);
});
test('device, manual open and demo', async () => {
  const { a, g1, p1 } = S, d = client();
  let r = await a('POST', `/gates/${g1}/open`, { reason: 'courier' }); assert.equal(r.j.sent, false);
  let log = (await a('GET', '/logs')).j[0]; assert.equal(log.result, 'denied'); assert.match(log.reason, /gate offline/);
  is(await a('POST', `/gates/${g1}/open`, {}), 400);
  const { code } = (await S.fg('POST', `/gates/${g1}/pair`)).j; r = await d('POST', '/device/pair', { code }); is(r, 200); const h = { 'x-device-key': r.j.key };
  is(await d('POST', '/device/pair', { code }), 400); is(await d('GET', '/device/sync', null, { 'x-device-key': 'nope' }), 401);
  r = await d('GET', '/device/sync', null, h); assert.deepEqual(r.j.persons.map(p => p.id), [p1]);
  assert.deepEqual((await d('GET', `/device/photo/${r.j.persons[0].photos[0]}`, null, h)).j, JPG);
  r = await a('POST', '/demo/recognize', { gate_id: g1, person_id: p1 }); assert.equal(r.j.allowed, true); assert.equal((await d('GET', '/device/commands', null, h)).j.open, false, 'demo must not open a gate');
  assert.equal((await S.guard('POST', `/gates/${g1}/open`, { reason: 'courier' })).j.sent, true);
  assert.equal((await d('GET', '/device/commands', null, h)).j.open, true); assert.equal((await d('GET', '/device/commands', null, h)).j.open, false);
  await a('POST', `/gates/${g1}/open`, { reason: 'late' }); await db.query('UPDATE commands SET created_at=UTC_TIMESTAMP() - INTERVAL 20 SECOND WHERE done_at IS NULL'); assert.equal((await d('GET', '/device/commands', null, h)).j.open, false, 'late command dropped');
  const l = { uid: crypto.randomUUID(), person_id: p1, result: 'allowed', reason: 'from edge', at: new Date().toISOString() };
  await d('POST', '/device/logs', { logs: [l, l, { uid: 'bad' }] }, h); await d('POST', '/device/logs', { logs: [l] }, h);
  assert.equal((await a('GET', '/logs')).j.filter(x => x.reason === 'from edge').length, 1);
  const o = (await a('GET', '/overview')).j; assert.equal(o.online, 1); assert.equal(o.hours.reduce((n, x) => n + x.allowed, 0), o.allowed);
  assert.ok((await a('GET', '/logs?result=denied')).j.every(x => x.result === 'denied')); assert.deepEqual((await a('GET', '/logs?from=2099-01-01')).j, []); is(await a('GET', '/logs?from=zzz'), 400);
  await S.sup('PATCH', `/super/tenants/${S.orgA}`, { status: 'suspended' });
  is(await a('GET', '/me'), 401); r = await d('GET', '/device/sync', null, h); assert.deepEqual(r.j.persons, []); assert.equal(r.j.active, false);
  await S.sup('PATCH', `/super/tenants/${S.orgA}`, { status: 'active' }); is(await a('GET', '/me'), 200);
  await S.fg('POST', `/gates/${g1}/pair`); is(await d('GET', '/device/sync', null, h), 401); assert.ok(!(await a('GET', '/gates')).j.find(g => g.id === g1).online, 'offline at once');
});
test('in and out alternate for each person', async () => {
  const { a, g1 } = S, d = client(), h = { 'x-device-key': (await d('POST', '/device/pair', { code: (await S.fg('POST', `/gates/${g1}/pair`)).j.code })).j.key };
  const p = (await a('POST', '/people', { name: 'Walker', site_id: S.s1 })).j.id; await a('POST', `/people/${p}/consent`); await a('POST', `/people/${p}/status`, { status: 'active' });
  const log = (hoursAgo, result = 'allowed') => ({ uid: crypto.randomUUID(), person_id: p, result, reason: 'walk', at: new Date(Date.now() - hoursAgo * 3600_000).toISOString() }), send = (...logs) => d('POST', '/device/logs', { logs }, h);
  const ways = async () => (await a('GET', '/logs')).j.filter(l => l.person === 'Walker').reverse().map(l => l.direction), inside = async c => (await c('GET', '/inside')).j.some(x => x.id === p);
  await send(log(29), log(30)); // sent out of order
  assert.deepEqual(await ways(), ['in', 'out']); assert.equal(await inside(a), false);
  await send(log(20), log(3), log(2.5, 'denied')); // 20h ago never left, so 3h ago is "in" again
  assert.deepEqual(await ways(), ['in', 'out', 'in', 'in', null]); assert.equal(await inside(a), true); assert.equal(await inside(S.b), false); assert.equal(await inside(S.guard), true); is(await S.mem('GET', '/inside'), 403);
  assert.equal((await d('GET', '/device/sync', null, h)).j.persons.find(x => x.id === p).inside, true); assert.ok((await a('GET', '/overview')).j.inside >= 1);
  const l = log(1); await send(l, l); await send(l); assert.equal((await ways()).at(-1), 'out'); assert.equal(await inside(a), false);
  assert.ok((await a('GET', '/logs?direction=out')).j.every(x => x.direction === 'out')); is(await a('DELETE', `/people/${p}`), 200);
});
test('csv neutralises spreadsheet formulas', async () => {
  await db.query("INSERT INTO access_logs(uid,tenant_id,gate_id,result,reason,method,at) VALUES(UUID(),?,?,'denied','=1+1','face',UTC_TIMESTAMP())", [S.orgA, S.g1]);
  assert.match(String((await S.a('GET', '/logs.csv')).j), /"'=1\+1"/);
});
test('passwords: reset, change, lockout, disable', async () => {
  const users = (await S.a('GET', '/users')).j, id = r => users.find(u => u.role === r).id;
  is(await S.mgr('POST', `/users/${id('guard')}/password`, { password: 'short' }), 400); is(await S.mgr('POST', `/users/${id('org_admin')}/password`, { password: PW }), 404);
  is(await S.mgr('POST', `/users/${id('guard')}/password`, { password: 'newpassword99' }), 200); is(await S.guard('GET', '/me'), 401);
  const g = await login('guard@example.com', 'newpassword99');
  is(await g('POST', '/me/password', { current: 'wrong', next: PW }), 400); is(await g('POST', '/me/password', { current: 'newpassword99', next: PW }), 200); is(await g('GET', '/me'), 401);
  is(await S.a('POST', `/users/${id('org_admin')}/active`, { active: false }), 400);
  const g2 = await login('guard@example.com'); is(await S.a('POST', `/users/${id('guard')}/active`, { active: false }), 200); is(await g2('GET', '/me'), 401);
  for (let i = 0; i < 5; i++) is(await client()('POST', '/auth/login', { email: 'mem2@example.com', password: 'wrong' }), 401);
  is(await client()('POST', '/auth/login', { email: 'mem2@example.com', password: PW }), 429);
});
test('access rules match the shared cases', async () => {
  const { register } = await import('tsx/esm/api'); register();
  const { decide } = await import('./src/rules.ts'), c = JSON.parse(fs.readFileSync(new URL('./rules-cases.json', import.meta.url)));
  for (const x of c.cases) assert.equal(decide({ ...c.base, ...x.p }, new Date(x.now), c.tz).reason, x.reason, x.name);
});
test('only FaceGate can change gates and cameras, organisations just see them', async () => {
  const { g1, s1 } = S, orgB = String(S.tenants.find(t => t.name === 'Org B').id), users = (await S.sup('GET', '/super/users')).j, admin = String(users.find(u => u.email === 'a@example.com').id);
  const guard = client(); await db.query("UPDATE users SET active=1, failed=0, locked_until=NULL WHERE email='guard@example.com'"); is(await guard('POST', '/auth/login', { email: 'guard@example.com', password: PW }), 200);
  const changes = [['POST', '/gates', { name: 'x', site_id: s1 }], ['PATCH', `/gates/${g1}`, { name: 'x' }], ['DELETE', `/gates/${g1}`], ['POST', `/gates/${g1}/pause`, { paused: true }], ['POST', `/gates/${g1}/pair`], ['PUT', `/gates/${g1}/camera`, { kind: 'webcam', number: 0 }], ['DELETE', `/gates/${g1}/camera`]];
  for (const c of [S.a, S.b, S.mgr, guard, S.mem]) for (const [m, p, b] of changes) is(await c(m, p, b), 403);
  for (const [m, p, b] of changes) { is(await S.a(m, p, b, { 'x-tenant': S.orgA }), 403); is(await S.sup(m, p, b, { 'x-tenant': S.orgA, 'x-as-user': admin }), 403); is(await S.sup(m, p, b, { 'x-tenant': orgB }), 404); is(await S.sup(m, p, b), 404); }
  assert.equal((await S.a('GET', '/gates')).j.find(g => g.id === g1).paused, 0);
});
test('team member: gates and cameras everywhere, nothing else', async () => {
  const { g1, s1 } = S, h = { 'x-tenant': S.orgA }, me = { name: 'Tina', email: 'tina@example.com', password: PW };
  for (const c of [S.a, S.mgr]) is(await c('POST', '/super/team', me), 403);
  is(await S.sup('POST', '/super/team', me), 200); is(await S.sup('POST', '/super/team', me), 409);
  const t = await login(me.email), id = (await S.sup('GET', '/super/team')).j[0].id; assert.ok(!(await S.sup('GET', '/super/users')).j.some(u => u.id === id));
  const all = (await t('GET', '/super/setup')).j; assert.ok(all.gates.some(g => g.id === g1)); assert.ok(all.sites.some(x => x.id === s1));
  const g = await t('POST', '/gates', { name: 'By team', site_id: s1 }, h); is(g, 200); is(await t('PATCH', `/gates/${g.j.id}`, { name: 'Team gate' }, h), 200); is(await t('POST', `/gates/${g.j.id}/pair`, {}, h), 200); is(await t('DELETE', `/gates/${g.j.id}`, undefined, h), 200);
  is(await t('POST', '/gates', { name: 'x', site_id: s1 }), 404); is(await t('POST', '/gates', { name: 'x', site_id: s1 }, { 'x-tenant': '999999' }), 410);
  for (const hd of [{}, h, { ...h, 'x-as-user': '1' }]) for (const [m, p] of [['GET', '/people'], ['GET', '/logs'], ['GET', '/logs.csv'], ['GET', '/users'], ['GET', '/audit'], ['GET', '/inside'], ['GET', '/overview'], ['GET', '/photos/1'], ['GET', `/people/${S.p1}/photos`], ['GET', '/super/tenants'], ['GET', '/super/users'], ['GET', '/super/team'],
    ['POST', '/super/team'], ['POST', `/super/tenants/${S.orgA}/enter`], ['DELETE', `/super/tenants/${S.orgA}`], ['POST', `/people/${S.p1}/consent`], ['POST', `/gates/${g1}/open`], ['POST', '/sites'], ['POST', '/users']]) is(await t(m, p, m === 'GET' ? undefined : {}, hd), 403);
  const au = (await S.a('GET', '/audit')).j; assert.ok(au.some(x => x.user === 'FaceGate team, Tina' && x.action.includes('created')));
  is(await S.sup('POST', `/super/team/${id}/password`, { password: 'anotherpass1' }), 200); is(await t('GET', '/me'), 401); const t2 = await login(me.email, 'anotherpass1');
  is(await S.sup('POST', `/super/team/${id}/active`, { active: false }), 200); is(await t2('GET', '/me'), 401);
  const boss = (await S.sup('GET', '/me')).j.id; is(await S.sup('DELETE', `/super/team/${boss}`), 404); is(await S.sup('DELETE', `/super/team/${id}`), 200); assert.deepEqual((await S.sup('GET', '/super/team')).j, []);
});
test('camera choice and pause reach the gate', async () => {
  const { fg, g1, a } = S, d = client(), h = { 'x-device-key': (await d('POST', '/device/pair', { code: (await fg('POST', `/gates/${g1}/pair`)).j.code })).j.key };
  const sync = async () => (await d('GET', '/device/sync', null, h)).j, set = b => fg('PUT', `/gates/${g1}/camera`, b), seen = async c => (await c('GET', '/gates')).j.find(g => g.id === g1);
  assert.equal((await sync()).camera, null);
  for (const b of [{}, { kind: 'rgb_ir' }, { kind: 'depth' }, { kind: 'webcam', number: 10 }, { kind: 'webcam', number: -1 }, { kind: 'webcam', distance: 99 }, { kind: 'webcam', distance: 301 }, { kind: 'webcam', distance: 'far' }, { kind: 'webcam', number: '/dev/x' }, { kind: 'cctv' }, { kind: 'cctv', address: 'file:///etc/passwd' }, { kind: 'mobile', address: 'http://a b' }, { kind: 'mobile', address: 'javascript://x' }]) is(await set(b), 400);
  assert.equal((await sync()).distance, 150); is(await set({ kind: 'webcam', number: '1', distance: 200 }), 200); assert.equal((await sync()).distance, 200); assert.equal((await seen(a)).distance_cm, 200); assert.deepEqual((await sync()).camera, { kind: 'webcam', source: '1' });
  is(await set({ kind: 'mobile', address: '192.168.1.5:8080' }), 200); assert.equal((await sync()).camera.source, 'http://192.168.1.5:8080/video');
  const url = 'rtsp://cam:S3cret@10.0.0.9:554/live?pw=S3cret'; is(await set({ kind: 'cctv', address: url }), 200); assert.equal((await sync()).camera.source, url);
  is(await set({ kind: 'cctv', address: '' }), 200); assert.equal((await sync()).camera.source, url, 'empty address keeps the saved one'); is(await set({ kind: 'mobile', address: '' }), 400);
  const row = (await db.query('SELECT camera_source FROM gates WHERE id=?', [g1]))[0][0]; assert.ok(!row.camera_source.includes('S3cret') && !Buffer.from(row.camera_source, 'base64').includes('S3cret'), 'encrypted');
  assert.equal((await seen(fg)).camera_at, '10.0.0.9:554'); for (const r of [(await fg('GET', '/gates')).j, (await S.sup('GET', '/super/setup')).j, (await a('GET', '/gates')).j, (await a('GET', '/audit')).j]) assert.ok(!JSON.stringify(r).includes('S3cret'));
  assert.equal((await seen(a)).camera_kind, 'cctv'); assert.ok(!('camera_at' in (await seen(a))) && !('camera_source' in (await seen(a))), 'an organisation does not see the address');
  is(await d('POST', '/device/camera', { state: 'ok' }), 401); is(await d('POST', '/device/camera', { state: 'zzz' }, h), 400); is(await d('POST', '/device/camera', { state: 'ok', reach: 167 }, h), 200); assert.equal((await seen(a)).camera_reach, 167); is(await d('POST', '/device/camera', { state: 'missing', reach: 'x' }, h), 200); assert.equal((await seen(a)).camera_reach, null); assert.equal((await seen(a)).camera_state, 'missing');
  await a('PUT', `/people/${S.p1}/rules`, {}); assert.ok((await sync()).persons.length); is(await fg('POST', `/gates/${g1}/pause`, { paused: true }), 200);
  let r = await sync(); assert.equal(r.paused, true); assert.deepEqual(r.persons, []); assert.equal((await seen(a)).paused, 1);
  assert.equal((await a('POST', '/demo/recognize', { gate_id: g1, person_id: S.p1 })).j.reason, 'gate is paused'); assert.equal((await a('POST', `/gates/${g1}/open`, { reason: 'by hand' })).j.sent, true, 'staff can still open a paused gate');
  is(await fg('POST', `/gates/${g1}/pause`, { paused: false }), 200); r = await sync(); assert.equal(r.paused, false); assert.ok(r.persons.length);
  is(await fg('DELETE', `/gates/${g1}/camera`), 200); assert.deepEqual((await sync()).camera, { kind: 'none', source: null });
  const au = (await a('GET', '/audit')).j.map(x => x.action); for (const x of ['paused', 'resumed', 'set to cctv', 'removed']) assert.ok(au.some(y => y.includes(x)), x);
});
test('an older database gets the new columns and keeps its data', async () => {
  const n = async () => (await db.query('SELECT COUNT(*) n FROM gates'))[0][0].n, before = await n();
  await db.query('ALTER TABLE gates DROP COLUMN paused, DROP COLUMN camera_kind, DROP COLUMN camera_source, DROP COLUMN distance_cm'); await db.query('ALTER TABLE devices DROP COLUMN camera_state, DROP COLUMN camera_reach'); await db.query('ALTER TABLE photos DROP COLUMN angle');
  for (let i = 0; i < 2; i++) execFileSync(process.execPath, ['--import', 'tsx', 'src/setup.ts'], { env, stdio: 'pipe' });
  assert.equal(await n(), before); is(await S.fg('GET', '/gates'), 200);
});
