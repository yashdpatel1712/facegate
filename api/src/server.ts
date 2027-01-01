import express, { Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, one, pool } from './db.ts';
import { decide } from './rules.ts';

const SECRET = process.env.JWT_SECRET || '', PHOTO_SECRET = process.env.PHOTO_KEY || '';
if (SECRET.length < 32 || PHOTO_SECRET.length < 32) throw new Error('JWT_SECRET and PHOTO_KEY must each be 32+ characters');
const photoKey = crypto.createHash('sha256').update(PHOTO_SECRET).digest();
const here = path.dirname(fileURLToPath(import.meta.url));
const PHOTOS = process.env.PHOTO_DIR || path.join(here, '../data/photos');
fs.mkdirSync(PHOTOS, { recursive: true, mode: 0o700 });

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
  next();
});
app.use(express.json({ limit: '200kb' }), cookieParser());
app.use((req, _res, next) => { if (!req.body || typeof req.body !== 'object') req.body = {}; next(); });
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });

class HttpError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
const fail = (status: number, msg: string): never => { throw new HttpError(status, msg); };
const text = (v: any, name: string, max = 120) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : fail(400, `${name} is required`));
const password = (v: any) => (typeof v === 'string' && v.length >= 10 && v.length <= 72 ? v : fail(400, 'Password needs 10 to 72 characters'));
// FaceGate's own people; they belong to no organisation
const ours = (role: string) => role === 'super' || role === 'team';
const audit = (req: any, action: string) => q('INSERT INTO audit_logs(tenant_id,user_id,action) VALUES(?,?,?)', [req.tid ?? null, req.user.id, action]);

// ---------- cameras ----------
// kind NULL: the camera is set in the gate computer's own config.json. kind 'none': removed, so the gate uses no camera.
// The address can hold the camera's password, so it is stored encrypted and only its host is ever shown again.
const seal = (s: string) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', photoKey, iv), enc = Buffer.concat([c.update(s, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64'); };
const unseal = (s: string) => { const b = Buffer.from(s, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', photoKey, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); };
const parseUrl = (s: string) => { try { return new URL(s); } catch { return fail(400, 'This camera address is not valid'); } };
function cameraSource(kind: string, b: any): string {
  if (kind === 'webcam') { const n = Number(b.number ?? 0); return Number.isInteger(n) && n >= 0 && n <= 9 ? String(n) : fail(400, 'Camera number must be 0 to 9'); }
  let s = text(b.address, 'Camera address', 500);
  if (/\s/.test(s)) fail(400, 'The camera address must not contain spaces');
  if (!s.includes('://')) s = (kind === 'cctv' ? 'rtsp://' : 'http://') + s;
  const u = parseUrl(s);
  if (!['http:', 'https:', 'rtsp:', 'rtsps:'].includes(u.protocol) || !u.hostname) fail(400, 'The camera address must start with rtsp:// or http://');
  return kind === 'mobile' && u.protocol.startsWith('http') && u.pathname === '/' && !u.search ? s.replace(/\/$/, '') + '/video' : s; // the IP Webcam app's video page
}
/** What the browser may know about a gate's camera. Only the FaceGate team sees where it is. */
const gateOut = ({ camera_source, ...g }: any, full: boolean) => {
  if (!full || !camera_source) return g;
  const s = unseal(camera_source);
  return { ...g, camera_at: g.camera_kind === 'webcam' ? s : parseUrl(s).host };
};

// ---------- auth ----------
const limiter = rateLimit({ windowMs: 15 * 60_000, limit: 100 });
app.post('/api/auth/signup', limiter, async (req, res) => {
  const b = req.body, name = text(b.org, 'Organisation'), admin = text(b.name, 'Your name'), email = text(b.email, 'Email', 190).toLowerCase();
  const type = ['society', 'office', 'hospital'].includes(b.type) ? b.type : fail(400, 'Choose a type');
  const hash = await bcrypt.hash(password(b.password), 12);
  if (await one('SELECT id FROM users WHERE email=?', [email])) fail(409, 'This email is already registered');
  const t = await q('INSERT INTO tenants(name,type) VALUES(?,?)', [name, type]);
  await q("INSERT INTO users(tenant_id,name,email,password_hash,role) VALUES(?,?,?,?,'org_admin')", [t.insertId, admin, email, hash]);
  res.json({ ok: true });
});
app.post('/api/auth/login', limiter, async (req, res) => {
  const u = await one('SELECT u.*, t.status tstatus FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id WHERE email=?', [String(req.body.email || '').toLowerCase()]);
  if (!u || !u.active) fail(401, 'Wrong email or password');
  if (u.locked_until && u.locked_until > new Date()) fail(429, 'Account locked for 15 minutes');
  if (!(await bcrypt.compare(String(req.body.password || ''), u.password_hash))) {
    const n = u.failed + 1;
    await q('UPDATE users SET failed=?, locked_until=? WHERE id=?', [n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 15 * 60_000) : null, u.id]);
    fail(401, 'Wrong email or password');
  }
  if (!ours(u.role) && u.tstatus !== 'active') fail(403, u.tstatus === 'pending' ? 'Organisation is waiting for approval' : 'Organisation is suspended');
  await q('UPDATE users SET failed=0, locked_until=NULL WHERE id=?', [u.id]);
  res.cookie('token', jwt.sign({ id: u.id, v: u.token_version }, SECRET, { expiresIn: '8h' }), { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === '1', maxAge: 8 * 3600_000 });
  res.json({ ok: true });
});
app.post('/api/auth/logout', (_req, res) => { res.clearCookie('token'); res.json({ ok: true }); });

// ---------- in and out ----------
// A recognised person alternates: in, out, in. Somebody "in" for longer than this forgot to be seen leaving, so they start again at "in".
const STAY = 16;
const nextDirection = async (person: number, at: Date) => {
  const l = await one(`SELECT direction, at > ? - INTERVAL ${STAY} HOUR recent FROM access_logs WHERE person_id=? AND direction IS NOT NULL AND at <= ? ORDER BY at DESC, id DESC LIMIT 1`, [at, person, at]);
  return l?.direction === 'in' && l.recent ? 'out' : 'in';
};
const insideNow = (tenant: number, extra: string, args: any[]) => q<any[]>(`SELECT p.id,p.name,p.category,s.name site,g.name gate,l.at FROM persons p JOIN sites s ON s.id=p.site_id
  JOIN access_logs l ON l.id=(SELECT x.id FROM access_logs x WHERE x.person_id=p.id AND x.direction IS NOT NULL ORDER BY x.at DESC, x.id DESC LIMIT 1) JOIN gates g ON g.id=l.gate_id
  WHERE p.tenant_id=?${extra} AND l.direction='in' AND l.at > UTC_TIMESTAMP() - INTERVAL ${STAY} HOUR ORDER BY l.at DESC`, [tenant, ...args]);

// ---------- device (edge box) ----------
app.post('/api/device/pair', limiter, async (req, res) => {
  const d = await one('SELECT id FROM devices WHERE pair_code=? AND pair_expires > UTC_TIMESTAMP()', [String(req.body.code || '')]);
  if (!d) fail(400, 'Wrong or expired pairing code');
  const key = crypto.randomBytes(32).toString('hex');
  await q('UPDATE devices SET key_hash=?, pair_code=NULL, pair_expires=NULL WHERE id=?', [sha(key), d.id]);
  res.json({ key });
});
const device = async (req: any, _res: Response, next: NextFunction) => {
  const d = await one('SELECT d.*, g.site_id, g.paused, g.camera_kind, g.camera_source, g.distance_cm, t.status tstatus FROM devices d JOIN gates g ON g.id=d.gate_id JOIN tenants t ON t.id=d.tenant_id WHERE key_hash=?', [sha(String(req.headers['x-device-key'] || ''))]);
  if (!d) fail(401, 'Unknown device');
  await q('UPDATE devices SET last_seen=UTC_TIMESTAMP() WHERE id=?', [d.id]);
  req.device = d; next();
};
app.get('/api/device/sync', device, async (req: any, res) => {
  const d = req.device;
  if (d.tstatus !== 'active') return res.json({ active: false, tz: process.env.APP_TZ || 'Asia/Kolkata', persons: [] });
  const setup = { paused: Boolean(d.paused), distance: d.distance_cm, camera: d.camera_kind ? { kind: d.camera_kind, source: d.camera_source ? unseal(d.camera_source) : null } : null };
  // a paused gate is told about nobody, so it cannot recognise anyone whatever the agent does
  if (d.paused) return res.json({ ...setup, tz: process.env.APP_TZ || 'Asia/Kolkata', persons: [] });
  const persons = await q<any[]>("SELECT id,name,status,consent_at IS NOT NULL consent,days,time_from,time_to,valid_until FROM persons WHERE tenant_id=? AND site_id=? AND status<>'pending' AND consent_at IS NOT NULL", [d.tenant_id, d.site_id]);
  const photos = await q<any[]>('SELECT id,person_id FROM photos WHERE tenant_id=?', [d.tenant_id]);
  const inside = new Set((await insideNow(d.tenant_id, ' AND p.site_id=?', [d.site_id])).map(p => p.id));
  res.json({ ...setup, tz: process.env.APP_TZ || 'Asia/Kolkata', persons: persons.map(p => ({ ...p, inside: inside.has(p.id), photos: photos.filter(f => f.person_id === p.id).map(f => f.id) })) });
});
function readPhoto(file: string) {
  const buf = fs.readFileSync(path.join(PHOTOS, file));
  const d = crypto.createDecipheriv('aes-256-gcm', photoKey, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]);
}
app.get('/api/device/photo/:id', device, async (req: any, res) => {
  const f = await one('SELECT f.file FROM photos f JOIN persons p ON p.id=f.person_id WHERE f.id=? AND p.tenant_id=? AND p.site_id=? AND p.consent_at IS NOT NULL', [req.params.id, req.device.tenant_id, req.device.site_id]);
  if (!f || req.device.tstatus !== 'active') fail(404, 'Not found');
  res.type('application/octet-stream').send(readPhoto(f.file));
});
app.post('/api/device/camera', device, async (req: any, res) => {
  if (!['ok', 'missing', 'covered', 'off'].includes(req.body.state)) fail(400, 'Bad state');
  const reach = Number(req.body.reach); // cm up to which this camera shows a face clearly enough
  await q('UPDATE devices SET camera_state=?, camera_reach=? WHERE id=?', [req.body.state, req.body.reach != null && reach > 0 && reach < 10_000 ? Math.round(reach) : null, req.device.id]);
  res.json({ ok: true });
});
app.get('/api/device/commands', device, async (req: any, res) => {
  // manual opens older than 15 seconds are dropped, so a gate never opens late
  const rows = await q<any[]>('SELECT id FROM commands WHERE device_id=? AND done_at IS NULL AND created_at > UTC_TIMESTAMP() - INTERVAL 15 SECOND', [req.device.id]);
  if (rows.length) await q('UPDATE commands SET done_at=UTC_TIMESTAMP() WHERE id IN (?)', [rows.map(r => r.id)]);
  res.json({ open: rows.length > 0 && req.device.tstatus === 'active' });
});
app.post('/api/device/logs', device, async (req: any, res) => {
  const d = req.device;
  const list = (Array.isArray(req.body.logs) ? req.body.logs.slice(0, 200) : []).filter((l: any) => l && typeof l === 'object').sort((a: any, b: any) => +new Date(a.at) - +new Date(b.at));
  for (const l of list) {
    const p = l.person_id ? await one('SELECT id FROM persons WHERE id=? AND tenant_id=?', [l.person_id, d.tenant_id]) : null;
    const at = new Date(l.at);
    if (typeof l.uid !== 'string' || l.uid.length !== 36 || isNaN(+at)) continue;
    await q('INSERT IGNORE INTO access_logs(uid,tenant_id,gate_id,person_id,result,reason,method,at,direction) VALUES(?,?,?,?,?,?,?,?,?)',
      [l.uid, d.tenant_id, d.gate_id, p?.id ?? null, l.result === 'allowed' ? 'allowed' : 'denied', String(l.reason).slice(0, 120), 'face', at, p && l.result === 'allowed' ? await nextDirection(p.id, at) : null]);
  }
  res.json({ ok: true });
});

// ---------- logged-in users ----------
const auth = async (req: any, _res: Response, next: NextFunction) => {
  let t: any;
  try { t = jwt.verify(req.cookies.token, SECRET); } catch { fail(401, 'Please log in'); }
  const u = await one('SELECT u.id,u.name,u.email,u.role,u.tenant_id,u.site_id,u.token_version,u.active,t.status tstatus,t.name org,t.type org_type FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id WHERE u.id=?', [t.id]);
  if (!u || !u.active || u.token_version !== t.v || (!ours(u.role) && u.tstatus !== 'active')) fail(401, 'Please log in');
  req.user = u; req.tid = u.tenant_id; req.role = u.role; req.view = u; // view = whose data limits apply; user = who is really acting
  // the super admin can work inside any organisation, as its admin or through the eyes of one of its users
  if (u.role === 'super' && req.headers['x-tenant']) {
    const org = await one('SELECT id FROM tenants WHERE id=?', [req.headers['x-tenant']]);
    if (!org) fail(410, 'This organisation no longer exists');
    req.tid = org.id; req.role = 'org_admin';
    if (req.headers['x-as-user']) {
      const v = await one('SELECT id,role,site_id FROM users WHERE id=? AND tenant_id=?', [req.headers['x-as-user'], org.id]);
      if (!v) fail(410, 'This user no longer exists');
      req.view = v; req.role = v.role;
    }
    if (req.method !== 'GET' || req.path.includes('photo')) await audit(req, `super admin: ${req.method} ${req.path}`);
  }
  // the team only sets up gates and cameras: it keeps its own role, which opens nothing else in the organisation
  if (u.role === 'team' && req.headers['x-tenant']) {
    const org = await one('SELECT id FROM tenants WHERE id=?', [req.headers['x-tenant']]);
    if (!org) fail(410, 'This organisation no longer exists');
    req.tid = org.id;
    if (req.method !== 'GET') await audit(req, `FaceGate team: ${req.method} ${req.path}`);
  }
  // gates and cameras are managed by FaceGate only; an organisation just sees them. Looking through a user's eyes gives that user's rights.
  req.installer = ours(u.role) && !req.headers['x-as-user'];
  next();
};
const installer = (req: any, _res: Response, next: NextFunction) => { req.installer ? next() : fail(403, 'Only the FaceGate team can change gates and cameras'); };
const allow = (...roles: string[]) => (req: any, _res: Response, next: NextFunction) => { roles.includes(req.role) ? next() : fail(403, 'Not allowed for your role'); };
const ADMIN = ['org_admin', 'manager'];
// managers, guards and members only see their own site
const wholeOrg = (req: any) => req.role === 'org_admin' || req.role === 'team';
const scope = (req: any, col = 'site_id') => (!wholeOrg(req) && req.view.site_id ? { sql: ` AND ${col}=?`, args: [req.view.site_id] } : { sql: '', args: [] as any[] });
const siteOf = async (req: any, id: any) => {
  const s = await one('SELECT id FROM sites WHERE id=? AND tenant_id=? AND deleted=0', [id, req.tid]);
  if (!s || (!wholeOrg(req) && req.view.site_id !== s.id)) fail(404, 'Site not found');
  return s.id as number;
};
const gateOf = async (req: any, id: any) => {
  const s = scope(req);
  return (await one(`SELECT * FROM gates WHERE id=? AND tenant_id=? AND deleted=0${s.sql}`, [id, req.tid, ...s.args])) || fail(404, 'Gate not found');
};
const personOf = async (req: any) => {
  const s = scope(req);
  return (await one(`SELECT * FROM persons WHERE id=? AND tenant_id=?${s.sql}`, [req.params.id, req.tid, ...s.args])) || fail(404, 'Person not found');
};

const api = express.Router();
app.use('/api', auth, api);
api.get('/me', (req: any, res) => res.json({ ...req.user, role: req.user.role, demo: process.env.DEMO_MODE === '1' }));
api.post('/me/password', async (req: any, res) => {
  const u = await one('SELECT password_hash FROM users WHERE id=?', [req.user.id]);
  if (!(await bcrypt.compare(String(req.body.current || ''), u.password_hash))) fail(400, 'Current password is wrong');
  await q('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?', [await bcrypt.hash(password(req.body.next), 12), req.user.id]);
  res.json({ ok: true });
});

// super admin
api.get('/super/overview', allow('super'), async (_req, res) => res.json(await one(`SELECT (SELECT COUNT(*) FROM tenants) organisations,
  (SELECT COUNT(*) FROM tenants WHERE status='pending') pending, (SELECT COUNT(*) FROM gates WHERE deleted=0) gates, (SELECT COUNT(*) FROM users WHERE tenant_id IS NOT NULL) users, (SELECT COUNT(*) FROM persons) people, (SELECT COUNT(*) FROM devices WHERE key_hash IS NOT NULL) devices,
  (SELECT COUNT(*) FROM devices WHERE last_seen > UTC_TIMESTAMP() - INTERVAL 2 MINUTE) online`)));
api.get('/super/tenants', allow('super'), async (_req, res) => res.json(await q(`SELECT t.id,t.name,t.type,t.status,t.plan,t.created_at,(SELECT COUNT(*) FROM persons p WHERE p.tenant_id=t.id) people,
  (SELECT COUNT(*) FROM users u WHERE u.tenant_id=t.id) users, (SELECT email FROM users u WHERE u.tenant_id=t.id AND u.role='org_admin' ORDER BY u.id LIMIT 1) contact,
  (SELECT COUNT(*) FROM gates g WHERE g.tenant_id=t.id AND g.deleted=0) gates FROM tenants t ORDER BY t.id DESC`)));
const TYPES = ['society', 'office', 'hospital'];
api.post('/super/tenants', allow('super'), async (req: any, res) => {
  const b = req.body, name = text(b.org, 'Organisation'), admin = text(b.name, 'Admin name'), email = text(b.email, 'Email', 190).toLowerCase();
  if (!TYPES.includes(b.type)) fail(400, 'Choose a type');
  const hash = await bcrypt.hash(password(b.password), 12);
  if (await one('SELECT id FROM users WHERE email=?', [email])) fail(409, 'This email is already registered');
  const t = await q("INSERT INTO tenants(name,type,status) VALUES(?,?,'active')", [name, b.type]);
  await q("INSERT INTO users(tenant_id,name,email,password_hash,role) VALUES(?,?,?,?,'org_admin')", [t.insertId, admin, email, hash]);
  await audit(req, `organisation created: ${name}`);
  res.json({ id: t.insertId });
});
const tenantOf = async (req: any) => (await one('SELECT id,name,status FROM tenants WHERE id=?', [req.params.id])) || fail(404, 'Organisation not found');
api.patch('/super/tenants/:id', allow('super'), async (req: any, res) => {
  const { status, plan, type } = req.body, t = await tenantOf(req);
  if (status && !['active', 'suspended'].includes(status)) fail(400, 'Bad status');
  if (plan && !['trial', 'basic', 'pro'].includes(plan)) fail(400, 'Bad plan');
  if (type && !TYPES.includes(type)) fail(400, 'Choose a type');
  const name = req.body.name === undefined ? null : text(req.body.name, 'Organisation');
  await q('UPDATE tenants SET status=COALESCE(?,status), plan=COALESCE(?,plan), type=COALESCE(?,type), name=COALESCE(?,name) WHERE id=?', [status || null, plan || null, type || null, name, t.id]);
  await audit(req, `organisation ${t.id} changed: ${[status, plan, type, name].filter(Boolean).join(', ')}`);
  res.json({ ok: true });
});
api.post('/super/tenants/:id/enter', allow('super'), async (req: any, res) => {
  const t = await tenantOf(req), u = req.body.user_id ? (await one('SELECT id,name,role FROM users WHERE id=? AND tenant_id=?', [req.body.user_id, t.id])) || fail(404, 'User not found') : null;
  await q('INSERT INTO audit_logs(tenant_id,user_id,action) VALUES(?,?,?)', [t.id, req.user.id, u ? `super admin opened the dashboard of user ${u.id}` : 'super admin opened the dashboard']);
  res.json({ id: t.id, name: t.name, status: t.status, user: u });
});
api.delete('/super/tenants/:id', allow('super'), async (req: any, res) => {
  const t = await tenantOf(req);
  if (req.body.name !== t.name) fail(400, 'Type the exact organisation name to delete it');
  const files = await q<any[]>('SELECT file FROM photos WHERE tenant_id=?', [t.id]), c = await pool.getConnection();
  try {
    await c.beginTransaction();
    await c.query('DELETE FROM commands WHERE device_id IN (SELECT id FROM devices WHERE tenant_id=?)', [t.id]);
    for (const table of ['photos', 'persons', 'devices', 'access_logs', 'gates', 'audit_logs', 'users', 'sites']) await c.query('DELETE FROM ?? WHERE tenant_id=?', [table, t.id]);
    await c.query('DELETE FROM tenants WHERE id=?', [t.id]);
    await c.commit();
  } catch (e) { await c.rollback(); throw e; } finally { c.release(); }
  for (const f of files) fs.rmSync(path.join(PHOTOS, f.file), { force: true });
  await audit(req, `organisation deleted: ${t.name}`);
  res.json({ ok: true });
});
// for FaceGate's gates page and setup guide: every gate and site, and where this copy of the software is installed
api.get('/super/setup', allow('super', 'team'), async (_req, res) => res.json({ dir: path.join(here, '../..'), sites: await q(
  'SELECT s.id,s.name,s.tenant_id,t.name org FROM sites s JOIN tenants t ON t.id=s.tenant_id WHERE s.deleted=0 ORDER BY t.name,s.name'), gates: (await q<any[]>(
  `SELECT g.id,g.name,g.site_id,g.tenant_id,g.paused,g.camera_kind,g.camera_source,g.distance_cm,d.camera_state,d.camera_reach,t.name org,t.status org_status,s.name site,d.key_hash IS NOT NULL paired,d.last_seen > UTC_TIMESTAMP() - INTERVAL 30 SECOND online,
    (SELECT COUNT(*) FROM persons p WHERE p.site_id=g.site_id AND p.status='active' AND p.consent_at IS NOT NULL AND EXISTS(SELECT 1 FROM photos f WHERE f.person_id=p.id)) ready
   FROM gates g JOIN tenants t ON t.id=g.tenant_id JOIN sites s ON s.id=g.site_id LEFT JOIN devices d ON d.gate_id=g.id WHERE g.deleted=0 ORDER BY t.name,s.name,g.name`)).map(g => gateOut(g, true)) }));
// FaceGate's own team: logins that can set up gates and cameras in every organisation, and nothing else
const teamOf = async (req: any) => (await one("SELECT id,name,email FROM users WHERE id=? AND role='team'", [req.params.id])) || fail(404, 'Team member not found');
api.get('/super/team', allow('super'), async (_req, res) => res.json(await q("SELECT id,name,email,role,site_id,active FROM users WHERE role='team' ORDER BY name")));
api.post('/super/team', allow('super'), async (req: any, res) => {
  const email = text(req.body.email, 'Email', 190).toLowerCase(), name = text(req.body.name, 'Name'), hash = await bcrypt.hash(password(req.body.password), 12);
  if (await one('SELECT id FROM users WHERE email=?', [email])) fail(409, 'This email is already registered');
  await q("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'team')", [name, email, hash]);
  await audit(req, `team member added: ${email}`);
  res.json({ ok: true });
});
api.post('/super/team/:id/active', allow('super'), async (req: any, res) => {
  const u = await teamOf(req);
  await q('UPDATE users SET active=?, token_version=token_version+1 WHERE id=?', [req.body.active ? 1 : 0, u.id]);
  await audit(req, `team member ${req.body.active ? 'enabled' : 'disabled'}: ${u.email}`);
  res.json({ ok: true });
});
api.post('/super/team/:id/password', allow('super'), async (req: any, res) => {
  const u = await teamOf(req);
  await q('UPDATE users SET password_hash=?, failed=0, locked_until=NULL, token_version=token_version+1 WHERE id=?', [await bcrypt.hash(password(req.body.password), 12), u.id]);
  await audit(req, `password reset for team member ${u.email}`);
  res.json({ ok: true });
});
api.delete('/super/team/:id', allow('super'), async (req: any, res) => {
  const u = await teamOf(req);
  await q('DELETE FROM users WHERE id=?', [u.id]);
  await audit(req, `team member deleted: ${u.email}`);
  res.json({ ok: true });
});
api.get('/super/users', allow('super'), async (_req, res) => res.json(await q(
  "SELECT u.id,u.name,u.email,u.role,u.site_id,u.active,u.tenant_id,t.name org,s.name site FROM users u JOIN tenants t ON t.id=u.tenant_id LEFT JOIN sites s ON s.id=u.site_id ORDER BY t.name,u.name")));

// org
api.get('/overview', allow(...ADMIN, 'guard'), async (req: any, res) => {
  const s = scope(req), g = scope(req, 'g.site_id');
  const people = await one(`SELECT COUNT(*) total, COALESCE(SUM(status='pending'),0) pending, COALESCE(SUM(status='blocked'),0) blocked FROM persons WHERE tenant_id=?${s.sql}`, [req.tid, ...s.args]);
  const today = await one(`SELECT COALESCE(SUM(l.result='allowed'),0) allowed, COALESCE(SUM(l.result='denied'),0) denied FROM access_logs l JOIN gates g ON g.id=l.gate_id WHERE l.tenant_id=?${g.sql} AND l.at > UTC_TIMESTAMP() - INTERVAL 24 HOUR`, [req.tid, ...g.args]);
  const gates = await one(`SELECT COUNT(*) gates, COALESCE(SUM(d.last_seen > UTC_TIMESTAMP() - INTERVAL 2 MINUTE),0) online FROM gates g LEFT JOIN devices d ON d.gate_id=g.id WHERE g.deleted=0 AND g.tenant_id=?${g.sql}`, [req.tid, ...g.args]);
  // hours_ago 0 = the last 60 minutes
  const hours = await q(`SELECT GREATEST(0, TIMESTAMPDIFF(HOUR, l.at, UTC_TIMESTAMP())) hours_ago, SUM(l.result='allowed') allowed, SUM(l.result='denied') denied
    FROM access_logs l JOIN gates g ON g.id=l.gate_id WHERE l.tenant_id=?${g.sql} AND l.at > UTC_TIMESTAMP() - INTERVAL 24 HOUR GROUP BY hours_ago`, [req.tid, ...g.args]);
  const num = (o: any) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));
  const p = scope(req, 'p.site_id'), inside = (await insideNow(req.tid, p.sql, p.args)).length;
  res.json({ ...num(people), ...num(today), ...num(gates), inside, hours: hours.map(num) });
});
api.get('/inside', allow(...ADMIN, 'guard'), async (req: any, res) => { const s = scope(req, 'p.site_id'); res.json(await insideNow(req.tid, s.sql, s.args)); });
api.get('/sites', allow(...ADMIN, 'guard', 'member'), async (req: any, res) => {
  const s = scope(req, 'id');
  res.json(await q(`SELECT id,name FROM sites WHERE deleted=0 AND tenant_id=?${s.sql}`, [req.tid, ...s.args]));
});
api.post('/sites', allow('org_admin'), async (req: any, res) => {
  const r = await q('INSERT INTO sites(tenant_id,name) VALUES(?,?)', [req.tid, text(req.body.name, 'Site name')]);
  res.json({ id: r.insertId });
});
api.patch('/sites/:id', allow('org_admin'), async (req: any, res) => {
  await q('UPDATE sites SET name=? WHERE id=?', [text(req.body.name, 'Site name'), await siteOf(req, req.params.id)]);
  res.json({ ok: true });
});
api.patch('/gates/:id', installer, async (req: any, res) => {
  const g = await gateOf(req, req.params.id);
  await q('UPDATE gates SET name=? WHERE id=?', [text(req.body.name, 'Gate name'), g.id]);
  await audit(req, `gate ${g.id} renamed`);
  res.json({ ok: true });
});
api.delete('/sites/:id', allow('org_admin'), async (req: any, res) => {
  const id = await siteOf(req, req.params.id);
  const n = await one('SELECT (SELECT COUNT(*) FROM gates WHERE site_id=? AND deleted=0) gates, (SELECT COUNT(*) FROM persons WHERE site_id=?) people, (SELECT COUNT(*) FROM users WHERE site_id=?) users', [id, id, id]);
  if (n.gates || n.people || n.users) fail(409, `This site still has ${n.gates} gates, ${n.people} people and ${n.users} users. Delete or move them first.`);
  await q('UPDATE sites SET deleted=1 WHERE id=?', [id]);
  await audit(req, `site ${id} deleted`);
  res.json({ ok: true });
});
// the row stays, so old entry logs still show the gate name
// pausing stops face recognition only: staff can still open the gate by hand
api.post('/gates/:id/pause', installer, async (req: any, res) => {
  const g = await gateOf(req, req.params.id), paused = req.body.paused === true;
  await q('UPDATE gates SET paused=? WHERE id=?', [paused ? 1 : 0, g.id]);
  await audit(req, `gate ${g.id} ${paused ? 'paused' : 'resumed'}`);
  res.json({ ok: true });
});
api.put('/gates/:id/camera', installer, async (req: any, res) => {
  const g = await gateOf(req, req.params.id), b = req.body, kind = String(b.kind || '');
  if (['rgb_ir', 'depth'].includes(kind)) fail(400, 'IR and 3D cameras are not supported yet');
  if (!['webcam', 'mobile', 'cctv'].includes(kind)) fail(400, 'Choose a camera');
  const distance = b.distance === undefined ? g.distance_cm : Number(b.distance); // cm; further than 3 m a face is too small to trust
  if (!Number.isInteger(distance) || distance < 100 || distance > 300) fail(400, 'Distance must be 1 to 3 metres');
  // the saved address is never sent back, so an empty one means "keep it"
  const keep = kind !== 'webcam' && !b.address && g.camera_kind === kind && g.camera_source;
  await q('UPDATE gates SET camera_kind=?, camera_source=?, distance_cm=? WHERE id=?', [kind, keep || seal(cameraSource(kind, b)), distance, g.id]);
  await q('UPDATE devices SET camera_state=NULL, camera_reach=NULL WHERE gate_id=?', [g.id]);
  await audit(req, `camera of gate ${g.id} set to ${kind}, up to ${distance / 100} m`);
  res.json({ ok: true });
});
api.delete('/gates/:id/camera', installer, async (req: any, res) => {
  const g = await gateOf(req, req.params.id);
  await q("UPDATE gates SET camera_kind='none', camera_source=NULL WHERE id=?", [g.id]);
  await q('UPDATE devices SET camera_state=NULL, camera_reach=NULL WHERE gate_id=?', [g.id]);
  await audit(req, `camera of gate ${g.id} removed`);
  res.json({ ok: true });
});
api.delete('/gates/:id', installer, async (req: any, res) => {
  const g = await gateOf(req, req.params.id);
  await q('DELETE FROM commands WHERE device_id IN (SELECT id FROM devices WHERE gate_id=?)', [g.id]);
  await q('DELETE FROM devices WHERE gate_id=?', [g.id]);
  await q('UPDATE gates SET deleted=1 WHERE id=?', [g.id]);
  await audit(req, `gate ${g.id} deleted`);
  res.json({ ok: true });
});
api.get('/audit', allow('org_admin'), async (req: any, res) => res.json(await q(
  "SELECT a.id,a.action,a.at,IF(u.role='super','FaceGate super admin',IF(u.role='team',CONCAT('FaceGate team, ',u.name),COALESCE(u.name,'Deleted user'))) user FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id WHERE a.tenant_id=? ORDER BY a.id DESC LIMIT 200", [req.tid])));
api.get('/gates', allow(...ADMIN, 'guard'), async (req: any, res) => {
  const s = scope(req, 'g.site_id');
  res.json((await q<any[]>(`SELECT g.id,g.name,g.site_id,g.paused,g.camera_kind,g.camera_source,g.distance_cm,d.camera_state,d.camera_reach,s.name site, d.key_hash IS NOT NULL paired, d.last_seen > UTC_TIMESTAMP() - INTERVAL 2 MINUTE online
    FROM gates g JOIN sites s ON s.id=g.site_id LEFT JOIN devices d ON d.gate_id=g.id WHERE g.deleted=0 AND g.tenant_id=?${s.sql}`, [req.tid, ...s.args])).map(g => gateOut(g, req.installer)));
});
api.post('/gates', installer, async (req: any, res) => {
  const site = await siteOf(req, req.body.site_id);
  const r = await q('INSERT INTO gates(tenant_id,site_id,name) VALUES(?,?,?)', [req.tid, site, text(req.body.name, 'Gate name')]);
  await audit(req, `gate ${r.insertId} created`);
  res.json({ id: r.insertId });
});
api.post('/gates/:id/pair', installer, async (req: any, res) => {
  const g = await gateOf(req, req.params.id), code = String(crypto.randomInt(10_000_000, 99_999_999)), exp = new Date(Date.now() + 10 * 60_000);
  const d = await one('SELECT id FROM devices WHERE gate_id=?', [g.id]);
  if (d) await q('UPDATE devices SET pair_code=?, pair_expires=?, key_hash=NULL, last_seen=NULL, camera_state=NULL, camera_reach=NULL WHERE id=?', [code, exp, d.id]);
  else await q('INSERT INTO devices(tenant_id,gate_id,pair_code,pair_expires) VALUES(?,?,?,?)', [req.tid, g.id, code, exp]);
  await audit(req, `pair code for gate ${g.id}`);
  res.json({ code, minutes: 10 });
});
const openGate = async (gateId: number) => {
  // an edge box asks for commands every second, so silence for 30s means it cannot open the gate
  const d = await one('SELECT id FROM devices WHERE gate_id=? AND key_hash IS NOT NULL AND last_seen > UTC_TIMESTAMP() - INTERVAL 30 SECOND', [gateId]);
  if (d) await q('INSERT INTO commands(device_id,created_at) VALUES(?,UTC_TIMESTAMP())', [d.id]);
  return Boolean(d);
};
const addLog = (req: any, gate: number, person: number | null, allowed: boolean, reason: string, method: string) =>
  q('INSERT INTO access_logs(uid,tenant_id,gate_id,person_id,result,reason,method,user_id,at) VALUES(?,?,?,?,?,?,?,?,UTC_TIMESTAMP())',
    [crypto.randomUUID(), req.tid, gate, person, allowed ? 'allowed' : 'denied', reason, method, req.user.id]);
api.post('/gates/:id/open', allow(...ADMIN, 'guard'), async (req: any, res) => {
  const g = await gateOf(req, req.params.id), reason = text(req.body.reason, 'Reason');
  const sent = await openGate(g.id);
  await addLog(req, g.id, null, sent, sent ? reason : `gate offline: ${reason}`.slice(0, 120), 'manual');
  res.json({ sent });
});
api.post('/demo/recognize', allow(...ADMIN), async (req: any, res) => {
  if (process.env.DEMO_MODE !== '1') fail(403, 'Demo mode is off');
  const g = await gateOf(req, req.body.gate_id);
  const p = (await one('SELECT * FROM persons WHERE id=? AND tenant_id=? AND site_id=?', [req.body.person_id, req.tid, g.site_id])) || fail(404, 'Person not found at this site');
  const d = g.paused ? { allowed: false, reason: 'gate is paused' } : decide(p); // simulation only: never sends an open command to a real gate
  await addLog(req, g.id, p.id, d.allowed, d.reason, 'demo');
  res.json(d);
});

// people
function rules(b: any) {
  const hhmm = (v: any, dflt: string) => (v == null || v === '' ? dflt : /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fail(400, 'Time must be HH:MM'));
  const days = Array.isArray(b.days) ? [...new Set(b.days.map(Number))].filter((n: any) => n >= 0 && n <= 6).join(',') : '0,1,2,3,4,5,6';
  const until = b.valid_until ? (/^\d{4}-\d\d-\d\d$/.test(b.valid_until) ? b.valid_until : fail(400, 'Bad date')) : null;
  return [days, hhmm(b.time_from, '00:00'), hhmm(b.time_to, '23:59'), until];
}
api.get('/people', allow(...ADMIN, 'member'), async (req: any, res) => {
  const s = scope(req, 'p.site_id'), mine = req.role === 'member' ? ' AND p.member_id=?' : '';
  res.json(await q(`SELECT p.*, s.name site, p.consent_at IS NOT NULL consent, (SELECT COUNT(*) FROM photos f WHERE f.person_id=p.id) photos FROM persons p JOIN sites s ON s.id=p.site_id WHERE p.tenant_id=?${s.sql}${mine} ORDER BY p.id DESC`,
    [req.tid, ...s.args, ...(mine ? [req.view.id] : [])]));
});
api.post('/people', allow(...ADMIN, 'member'), async (req: any, res) => {
  const b = req.body, site = await siteOf(req, req.role === 'member' ? req.view.site_id : b.site_id);
  const r = await q('INSERT INTO persons(tenant_id,site_id,member_id,name,mobile,category,days,time_from,time_to,valid_until) VALUES(?,?,?,?,?,?,?,?,?,?)',
    [req.tid, site, req.role === 'member' ? req.view.id : null, text(b.name, 'Name'), String(b.mobile || '').slice(0, 20), String(b.category || 'staff').slice(0, 30), ...rules(b)]);
  res.json({ id: r.insertId });
});
api.patch('/people/:id', allow(...ADMIN), async (req: any, res) => {
  const p = await personOf(req), b = req.body, site = b.site_id ? await siteOf(req, b.site_id) : p.site_id;
  await q('UPDATE persons SET name=?, mobile=?, category=?, site_id=? WHERE id=?', [text(b.name, 'Name'), String(b.mobile || '').slice(0, 20), String(b.category || p.category).slice(0, 30), site, p.id]);
  await audit(req, `details changed for person ${p.id}`);
  res.json({ ok: true });
});
api.put('/people/:id/rules', allow(...ADMIN), async (req: any, res) => {
  const p = await personOf(req);
  await q('UPDATE persons SET days=?, time_from=?, time_to=?, valid_until=? WHERE id=?', [...rules(req.body), p.id]);
  await audit(req, `rules changed for person ${p.id}`);
  res.json({ ok: true });
});
api.post('/people/:id/consent', allow(...ADMIN), async (req: any, res) => {
  const p = await personOf(req);
  await q('UPDATE persons SET consent_at=UTC_TIMESTAMP(), consent_by=? WHERE id=?', [req.user.id, p.id]);
  await audit(req, `consent recorded for person ${p.id}`);
  res.json({ ok: true });
});
api.post('/people/:id/status', allow(...ADMIN), async (req: any, res) => {
  const p = await personOf(req), status = ['active', 'blocked'].includes(req.body.status) ? req.body.status : fail(400, 'Bad status');
  if (status === 'active' && !p.consent_at) fail(400, 'Record consent before approving');
  await q('UPDATE persons SET status=? WHERE id=?', [status, p.id]);
  await audit(req, `person ${p.id} ${status}`);
  res.json({ ok: true });
});
api.post('/people/:id/photos', allow(...ADMIN), upload.single('photo'), async (req: any, res) => {
  const p = await personOf(req), buf: Buffer | undefined = req.file?.buffer;
  if (!p.consent_at) fail(400, 'Record consent before adding photos');
  const jpg = buf && buf[0] === 0xff && buf[1] === 0xd8, png = buf && buf.subarray(0, 4).toString('hex') === '89504e47';
  if (!jpg && !png) fail(400, 'Upload a JPG or PNG photo');
  // a photo taken from a known angle takes the place of the earlier one from that angle
  const angle = req.body.angle ? (['front', 'right', 'left'].includes(req.body.angle) ? req.body.angle : fail(400, 'Bad angle')) : null;
  const old = angle ? await q<any[]>('SELECT id,file FROM photos WHERE person_id=? AND angle=?', [p.id, angle]) : [];
  if ((await one('SELECT COUNT(*) n FROM photos WHERE person_id=?', [p.id])).n - old.length >= 5) fail(400, 'Maximum 5 photos');
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', photoKey, iv), enc = Buffer.concat([c.update(buf!), c.final()]);
  const file = crypto.randomUUID();
  fs.writeFileSync(path.join(PHOTOS, file), Buffer.concat([iv, c.getAuthTag(), enc]));
  await q('INSERT INTO photos(tenant_id,person_id,file,angle) VALUES(?,?,?,?)', [req.tid, p.id, file, angle]);
  for (const o of old) { await q('DELETE FROM photos WHERE id=?', [o.id]); fs.rmSync(path.join(PHOTOS, o.file), { force: true }); }
  res.json({ ok: true });
});
const removePhotos = async (person: number) => {
  const files = await q<any[]>('SELECT file FROM photos WHERE person_id=?', [person]);
  await q('DELETE FROM photos WHERE person_id=?', [person]);
  for (const f of files) fs.rmSync(path.join(PHOTOS, f.file), { force: true });
};
api.post('/people/:id/consent/withdraw', allow(...ADMIN), async (req: any, res) => {
  const p = await personOf(req);
  await q("UPDATE persons SET consent_at=NULL, consent_by=NULL, status=IF(status='blocked','blocked','pending') WHERE id=?", [p.id]);
  await removePhotos(p.id);
  await audit(req, `consent withdrawn and photos deleted for person ${p.id}`);
  res.json({ ok: true });
});
api.get('/people/:id/photos', allow(...ADMIN), async (req: any, res) => {
  const p = await personOf(req);
  res.json(await q('SELECT id,angle FROM photos WHERE person_id=? ORDER BY id', [p.id]));
});
const photoOf = async (req: any) => {
  const s = scope(req, 'p.site_id');
  return (await one(`SELECT f.id,f.file,f.person_id FROM photos f JOIN persons p ON p.id=f.person_id WHERE f.id=? AND p.tenant_id=?${s.sql}`, [req.params.id, req.tid, ...s.args])) || fail(404, 'Photo not found');
};
api.get('/photos/:id', allow(...ADMIN), async (req: any, res) => {
  const buf = readPhoto((await photoOf(req)).file);
  res.set('Cache-Control', 'no-store').type(buf[0] === 0xff ? 'image/jpeg' : 'image/png').send(buf);
});
api.delete('/photos/:id', allow(...ADMIN), async (req: any, res) => {
  const f = await photoOf(req);
  await q('DELETE FROM photos WHERE id=?', [f.id]);
  fs.rmSync(path.join(PHOTOS, f.file), { force: true });
  await audit(req, `photo deleted for person ${f.person_id}`);
  res.json({ ok: true });
});
api.delete('/people/:id', allow(...ADMIN), async (req: any, res) => {
  const p = await personOf(req);
  await removePhotos(p.id);
  await q('DELETE FROM persons WHERE id=?', [p.id]);
  await audit(req, `person ${p.id} and photos deleted`);
  res.json({ ok: true });
});

// users
api.get('/users', allow(...ADMIN), async (req: any, res) => {
  const s = scope(req);
  res.json(await q(`SELECT id,name,email,role,site_id,active FROM users WHERE tenant_id=?${s.sql}`, [req.tid, ...s.args]));
});
api.post('/users', allow(...ADMIN), async (req: any, res) => {
  const b = req.body, can = req.role === 'org_admin' ? ['org_admin', 'manager', 'guard', 'member'] : ['guard', 'member'];
  if (!can.includes(b.role)) fail(403, 'You cannot create this role');
  const site = b.role === 'org_admin' ? null : await siteOf(req, b.site_id);
  const email = text(b.email, 'Email', 190).toLowerCase();
  if (await one('SELECT id FROM users WHERE email=?', [email])) fail(409, 'This email is already registered');
  await q('INSERT INTO users(tenant_id,site_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)', [req.tid, site, text(b.name, 'Name'), email, await bcrypt.hash(password(b.password), 12), b.role]);
  await audit(req, `user created ${email} ${b.role}`);
  res.json({ ok: true });
});
api.post('/users/:id/active', allow('org_admin'), async (req: any, res) => {
  if (Number(req.params.id) === req.user.id) fail(400, 'You cannot disable yourself');
  await q('UPDATE users SET active=?, token_version=token_version+1 WHERE id=? AND tenant_id=?', [req.body.active ? 1 : 0, req.params.id, req.tid]);
  res.json({ ok: true });
});
api.post('/users/:id/password', allow(...ADMIN), async (req: any, res) => {
  const s = scope(req), u = await one(`SELECT id,role,email FROM users WHERE id=? AND tenant_id=?${s.sql}`, [req.params.id, req.tid, ...s.args]);
  if (!u) fail(404, 'User not found');
  if (u.id === req.user.id) fail(400, 'Use Change password for your own account');
  if (req.role !== 'org_admin' && !['guard', 'member'].includes(u.role)) fail(403, 'Not allowed for your role');
  await q('UPDATE users SET password_hash=?, failed=0, locked_until=NULL, token_version=token_version+1 WHERE id=?', [await bcrypt.hash(password(req.body.password), 12), u.id]);
  await audit(req, `password reset for ${u.email}`);
  res.json({ ok: true });
});
api.patch('/users/:id', allow('org_admin'), async (req: any, res) => {
  const b = req.body, u = (await one('SELECT id,role,site_id FROM users WHERE id=? AND tenant_id=?', [req.params.id, req.tid])) || fail(404, 'User not found');
  if (!['org_admin', 'manager', 'guard', 'member'].includes(b.role)) fail(400, 'Bad role');
  if (u.id === req.user.id && b.role !== u.role) fail(400, 'You cannot change your own role');
  const email = text(b.email, 'Email', 190).toLowerCase(), site = b.role === 'org_admin' ? null : await siteOf(req, b.site_id);
  if (await one('SELECT id FROM users WHERE email=? AND id<>?', [email, u.id])) fail(409, 'This email is already registered');
  await q('UPDATE users SET name=?, email=?, role=?, site_id=? WHERE id=?', [text(b.name, 'Name'), email, b.role, site, u.id]);
  await audit(req, `user ${u.id} changed: ${email} ${b.role}`);
  res.json({ ok: true });
});
api.delete('/users/:id', allow('org_admin'), async (req: any, res) => {
  const u = (await one('SELECT id,email FROM users WHERE id=? AND tenant_id=?', [req.params.id, req.tid])) || fail(404, 'User not found');
  if (u.id === req.user.id) fail(400, 'You cannot delete yourself');
  await q('UPDATE persons SET member_id=NULL WHERE member_id=? AND tenant_id=?', [u.id, req.tid]);
  await q('DELETE FROM users WHERE id=?', [u.id]);
  await audit(req, `user deleted: ${u.email}`);
  res.json({ ok: true });
});

// logs
const logs = async (req: any, limit: number) => {
  const s = scope(req, 'g.site_id');
  const extra = req.role === 'member' ? ' AND p.member_id=?' : req.role === 'guard' ? ' AND l.at > UTC_TIMESTAMP() - INTERVAL 24 HOUR' : '';
  const f = { sql: '', args: [] as any[] }, add = (sql: string, v: any) => { f.sql += ` AND ${sql}`; f.args.push(v); };
  const when = (v: any) => { const d = new Date(String(v)); return isNaN(+d) ? fail(400, 'Bad date') : d; };
  if (req.query.from) add('l.at >= ?', when(req.query.from));
  if (req.query.to) add('l.at < ?', when(req.query.to));
  if (req.query.gate) add('l.gate_id = ?', Number(req.query.gate) || 0);
  if (['in', 'out'].includes(req.query.direction)) add('l.direction = ?', req.query.direction);
  if (['allowed', 'denied'].includes(req.query.result)) add('l.result = ?', req.query.result);
  return q<any[]>(`SELECT l.id,l.at,g.name gate,p.name person,l.result,l.direction,l.reason,l.method FROM access_logs l JOIN gates g ON g.id=l.gate_id LEFT JOIN persons p ON p.id=l.person_id
    WHERE l.tenant_id=?${s.sql}${extra}${f.sql} ORDER BY l.at DESC, l.id DESC LIMIT ?`, [req.tid, ...s.args, ...(req.role === 'member' ? [req.view.id] : []), ...f.args, limit]);
};
api.get('/logs', allow(...ADMIN, 'guard', 'member'), async (req, res) => res.json(await logs(req, 200)));
api.get('/logs.csv', allow(...ADMIN), async (req, res) => {
  const cell = (v: any) => { let s = v instanceof Date ? v.toISOString() : String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const cols = ['at', 'gate', 'person', 'result', 'direction', 'reason', 'method'];
  res.attachment('entry-logs.csv').send([cols.join(','), ...(await logs(req, 5000)).map(r => cols.map(c => cell(r[c])).join(','))].join('\n'));
});
api.use((_req, _res) => fail(404, 'Not found'));

const dist = path.join(here, '../../web/dist');
if (fs.existsSync(dist)) app.use(express.static(dist));
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Server error' : err.message });
});
// only this computer can connect unless HOST is set, for example to 0.0.0.0
app.listen(Number(process.env.PORT || 4000), process.env.HOST || '127.0.0.1', () => console.log('FaceGate API on port', process.env.PORT || 4000));
