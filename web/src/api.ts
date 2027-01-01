import { useCallback, useEffect, useRef, useState } from 'react';

export type Role = 'super' | 'team' | 'org_admin' | 'manager' | 'guard' | 'member';
export type Me = { id: number; name: string; email: string; role: Role; site_id: number | null; org: string | null; demo: boolean };
export type Person = { id: number; name: string; mobile: string; category: string; status: 'pending' | 'active' | 'blocked'; consent: number; consent_at: string | null; days: string; time_from: string; time_to: string; valid_until: string | null; site_id: number; site: string; photos: number; member_id: number | null };
export type Site = { id: number; name: string };
export type Gate = { id: number; name: string; site_id: number; site: string; paired: number; online: number | null; paused: number; camera_kind: 'webcam' | 'mobile' | 'cctv' | 'none' | null; camera_state: 'ok' | 'missing' | 'covered' | 'off' | null; camera_at?: string; distance_cm: number; camera_reach: number | null };
export type GateSetup = { dir: string; sites: (Site & { tenant_id: number; org: string })[]; gates: (Gate & { tenant_id: number; org: string; org_status: string; ready: number })[] };
export const metres = (cm: number) => `${cm / 100} m`;
export const CAMERA = { webcam: 'PC / USB webcam', mobile: 'Mobile phone', cctv: 'CCTV / IP camera', none: 'No camera' };
export type Log = { id: number; at: string; gate: string; person: string | null; result: 'allowed' | 'denied'; direction: 'in' | 'out' | null; reason: string; method: string };
export type PersonInside = { id: number; name: string; category: string; site: string; gate: string; at: string };
export type User = { id: number; name: string; email: string; role: Role; site_id: number | null; active: number };
export type Org = { id: number; name: string; type: string; status: string; plan: string; people: number; gates: number; users: number; contact: string | null; created_at: string };

export type AnyUser = User & { tenant_id: number; org: string; site: string | null };
// where the super admin is working now (this tab only): an organisation, optionally as one of its users sees it
export type Inside = { id: number; name: string; status?: string; user?: { id: number; name: string; role: Role } | null };
export const support = {
  get: (): Inside | null => JSON.parse(sessionStorage.getItem('support') || 'null'),
  set: (v: Inside | null) => (v ? sessionStorage.setItem('support', JSON.stringify(v)) : sessionStorage.removeItem('support')),
};
export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function send(method: string, path: string, body?: unknown, inOrg?: number) {
  const form = body instanceof FormData, at = support.get(), org = inOrg ? { id: inOrg, user: null } : at;
  let r: Response;
  try {
    r = await fetch('/api' + path, { method, headers: { ...(body && !form ? { 'content-type': 'application/json' } : {}), ...(org ? { 'x-tenant': String(org.id), ...(org.user ? { 'x-as-user': String(org.user.id) } : {}) } : {}) }, body: form ? (body as FormData) : body ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.'); }
  if (r.ok) return r;
  const msg = (await r.json().catch(() => null))?.error || (r.status === 429 ? 'Too many attempts. Wait a few minutes and try again.' : `Something went wrong (${r.status})`);
  if (r.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('signed-out'));
  if (r.status === 410 && at) { support.set(null); location.hash = '#/orgs'; location.reload(); }
  throw new ApiError(r.status, msg);
}
export const get = async <T,>(path: string): Promise<T> => (await send('GET', path)).json();
/** One-off read inside a given organisation, without entering it. */
export const getIn = async <T,>(org: number | undefined, path: string): Promise<T> => (await send('GET', path, undefined, org)).json();
export const blob = async (path: string) => (await send('GET', path)).blob();
export const post = async <T = any,>(path: string, body: unknown = {}, inOrg?: number): Promise<T> => (await send('POST', path, body, inOrg)).json();
export const put = async (path: string, body: unknown, inOrg?: number) => (await send('PUT', path, body, inOrg)).json();
export const patch = async (path: string, body: unknown, inOrg?: number) => (await send('PATCH', path, body, inOrg)).json();
export const del = async (path: string, body?: unknown, inOrg?: number) => (await send('DELETE', path, body, inOrg)).json();

/** Load data, with optional auto refresh. Old data stays on screen while refreshing. */
export function useData<T>(path: string | null, every = 0) {
  const [data, setData] = useState<T>(), [error, setError] = useState('');
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++latest.current;
    try { const d = await get<T>(path); if (n === latest.current) { setData(d); setError(''); } }
    catch (e) { if (n === latest.current) setError((e as Error).message); }
  }, [path]);
  useEffect(() => {
    reload();
    if (!every) return;
    const t = setInterval(() => { if (!document.hidden) reload(); }, every);
    return () => clearInterval(t);
  }, [reload, every]);
  return { data, error, reload };
}

export const when = (s: string) => new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
export const clock = (s: string) => new Date(s).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const ROLE: Record<Role, string> = { super: 'Super admin', team: 'FaceGate team', org_admin: 'Organisation admin', manager: 'Manager', guard: 'Guard', member: 'Member' };
export const METHOD: Record<string, string> = { face: 'Face', manual: 'Manual', demo: 'Demo' };
export function schedule(p: Pick<Person, 'days' | 'time_from' | 'time_to' | 'valid_until'>) {
  const d = p.days ? p.days.split(',').map(Number).sort() : [];
  const days = d.length === 7 ? 'Every day' : d.length ? d.map(n => DAYS[n]).join(', ') : 'No days';
  const time = p.time_from === '00:00' && p.time_to === '23:59' ? 'any time' : `${p.time_from} to ${p.time_to}`;
  return `${days}, ${time}${p.valid_until ? `, until ${p.valid_until}` : ''}`;
}
export async function openDashboard(org: number, user?: number) {
  support.set(await post<Inside>(`/super/tenants/${org}/enter`, { user_id: user })); location.hash = '#/'; location.reload();
}
export const leaveDashboard = () => { support.set(null); location.hash = '#/orgs'; location.reload(); };
