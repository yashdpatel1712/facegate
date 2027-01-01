import fs from 'node:fs';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { conn, one, q, pool } from './db.ts';

const { SUPER_EMAIL, SUPER_PASSWORD } = process.env;
const c = await mysql.createConnection({ ...conn, multipleStatements: true });
await c.query(fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
// columns added after the first release
for (const t of ['sites', 'gates']) {
  const [cols] = await c.query<any[]>('SHOW COLUMNS FROM ?? LIKE ?', [t, 'deleted']);
  if (!cols.length) await c.query('ALTER TABLE ?? ADD COLUMN deleted TINYINT NOT NULL DEFAULT 0', [t]);
}
for (const [t, col, type] of [['gates', 'paused', 'TINYINT NOT NULL DEFAULT 0'], ['gates', 'camera_kind', 'VARCHAR(12) NULL'], ['gates', 'camera_source', 'VARCHAR(1000) NULL'], ['gates', 'distance_cm', 'SMALLINT NOT NULL DEFAULT 150'], ['devices', 'camera_state', 'VARCHAR(12) NULL'], ['devices', 'camera_reach', 'SMALLINT NULL'], ['photos', 'angle', 'VARCHAR(5) NULL']]) {
  const [cols] = await c.query<any[]>('SHOW COLUMNS FROM ?? LIKE ?', [t, col]);
  if (!cols.length) await c.query(`ALTER TABLE ?? ADD COLUMN ?? ${type}`, [t, col]);
}
const [dir] = await c.query<any[]>("SHOW COLUMNS FROM access_logs LIKE 'direction'");
if (!dir.length) await c.query('ALTER TABLE access_logs ADD COLUMN direction VARCHAR(3) NULL, ADD INDEX person_at(person_id, at)');
await c.end();
if (!(await one("SELECT id FROM users WHERE role='super'"))) {
  if (!SUPER_EMAIL || !SUPER_PASSWORD || SUPER_PASSWORD.length < 10) throw new Error('Set SUPER_EMAIL and SUPER_PASSWORD (10+ characters) in .env');
  await q("INSERT INTO users(name,email,password_hash,role) VALUES('Super Admin',?,?,'super')", [SUPER_EMAIL.toLowerCase(), await bcrypt.hash(SUPER_PASSWORD, 12)]);
  console.log('Super admin created:', SUPER_EMAIL);
}
console.log('Database ready');
await pool.end();
