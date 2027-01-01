import mysql from 'mysql2/promise';
const e = process.env;
// MySQL 8's default login needs this without TLS; safe only when the database is on this machine
const local = ['127.0.0.1', 'localhost', '::1'].includes(e.DB_HOST || '');
export const conn = { host: e.DB_HOST, port: Number(e.DB_PORT || 3306), user: e.DB_USER, password: e.DB_PASSWORD, database: e.DB_NAME, ...(local ? { allowPublicKeyRetrieval: true } : e.DB_SSL === '1' ? { ssl: {} } : {}) };
export const pool = mysql.createPool({ ...conn, timezone: 'Z', dateStrings: ['DATE'] });
pool.on('connection', (c: any) => c.query("SET time_zone = '+00:00'"));
export async function q<T = any>(sql: string, args: any[] = []): Promise<T> {
  const [rows] = await pool.query(sql, args);
  return rows as T;
}
export const one = async (sql: string, args: any[] = []) => (await q<any[]>(sql, args))[0];
