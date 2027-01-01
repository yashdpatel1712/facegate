import { ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError, Me, ROLE, get, leaveDashboard, post, support } from './api';
import { Dialog, Field, Form, Toasts, useToast } from './ui';
import { Login, Signup } from './pages/Public';
import { AllUsers, Orgs, SuperOverview, Team } from './pages/Super';
import { Guide } from './pages/Guide';
import { Overview } from './pages/Overview';
import { People } from './pages/People';
import { Gates } from './pages/Gates';
import { AllGates } from './pages/GateTools';
import { Users } from './pages/Users';
import { Logs } from './pages/Logs';
import { Activity, Demo } from './pages/Misc';
import { Live } from './pages/Guard';
import { Helpers, History } from './pages/Member';

const useHash = () => {
  const [h, set] = useState(location.hash.slice(2));
  useEffect(() => { const f = () => set(location.hash.slice(2)); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return h;
};
export function App() {
  const [me, setMe] = useState<Me | null>(), [down, setDown] = useState(''), hash = useHash();
  const load = useCallback(async () => {
    setDown('');
    try { setMe(await get<Me>('/me')); } catch (e) { if (e instanceof ApiError && e.status === 401) setMe(null); else setDown((e as Error).message); }
  }, []);
  useEffect(() => { load(); const out = () => { support.set(null); setMe(null); }; addEventListener('signed-out', out); return () => removeEventListener('signed-out', out); }, [load]);
  if (down) return <div className="empty"><p>{down}</p><button onClick={load}>Try again</button></div>;
  if (me === undefined) return null;
  return <Toasts>{me ? <Shell key={me.id} me={me} hash={hash} reload={load} /> : hash === 'signup' ? <Signup /> : <Login onDone={load} />}</Toasts>;
}

type Item = [path: string, label: string, page: ReactNode];
function pages(me: Me, role: Me['role'], install: boolean): Item[] {
  if (role === 'team') return [['', 'Gates and cameras', <AllGates />], ['guide', 'Setup guide', <Guide />]];
  if (role === 'super') return [['', 'Overview', <SuperOverview />], ['orgs', 'Organisations', <Orgs />], ['all-gates', 'Gates and cameras', <AllGates />], ['all-users', 'All users', <AllUsers />], ['team', 'Team', <Team />], ['guide', 'Setup guide', <Guide />]];
  if (role === 'guard') return [['', 'Live gate', <Live />]];
  if (role === 'member') return [['', 'My helpers', <Helpers />], ['history', 'History', <History />]];
  const admin = role === 'org_admin';
  return [['', 'Overview', <Overview />], ['people', 'People', <People />], ['gates', admin ? 'Sites and gates' : 'Gates', <Gates admin={admin} install={install} />], ['users', 'Users', <Users me={me} admin={admin} />], ['logs', 'Entry logs', <Logs />],
    ...(me.demo ? [['demo', 'Demo gate', <Demo />] as Item] : []), ...(admin ? [['activity', 'Activity', <Activity />] as Item] : [])];
}
function Shell({ me, hash, reload }: { me: Me; hash: string; reload: () => void }) {
  const org = me.role === 'super' ? support.get() : null, role = org ? org.user?.role || 'org_admin' : me.role;
  const items = pages(me, role, Boolean(org && !org.user)), cur = items.find(i => i[0] === hash) || items[0], toast = useToast();
  const [pw, setPw] = useState(false);
  const logout = async () => { try { await post('/auth/logout'); } catch (e) { return toast((e as Error).message, true); } support.set(null); location.hash = '#/'; location.reload(); };
  return <div className="shell">
    <aside>
      <div className="brand"><img src="/icon.svg" alt="" width="28" height="28" />FaceGate</div>
      <nav aria-label="Main">{items.map(([p, l]) => <a key={p} href={`#/${p}`} aria-current={cur[0] === p ? 'page' : undefined}>{l}</a>)}</nav>
      <div className="who"><strong>{me.name}</strong><span>{ROLE[me.role]}{me.org ? `, ${me.org}` : ''}</span><button onClick={() => setPw(true)}>Change password</button><button onClick={logout}>Log out</button></div>
    </aside>
    <main>
      {org && <div className="support-bar"><span>You are in <strong>{org.name}</strong>{org.user ? <>, seeing what <strong>{org.user.name}</strong> ({ROLE[org.user.role]}) sees</> : ' with full access'}. Changes are saved in its activity list.{org.status && org.status !== 'active' && <strong> It is {org.status}, so its gates recognise nobody. {org.status === 'pending' ? 'Approve' : 'Reactivate'} it on the Organisations page.</strong>}</span><button onClick={leaveDashboard}>Back to super admin</button></div>}
      <div key={cur[0]}>{cur[2]}</div>
    </main>
    {pw && <Dialog title="Change password" onClose={() => setPw(false)}>
      <Form submit="Change password" onCancel={() => setPw(false)} onSubmit={async v => {
        if (v.next !== v.again) throw new Error('The two new passwords do not match');
        await post('/me/password', { current: v.current, next: v.next }); toast('Password changed. Log in with the new one.'); setPw(false); reload();
      }}>
        <Field label="Current password"><input name="current" type="password" autoComplete="current-password" required /></Field>
        <Field label="New password" hint="10 to 72 characters. You will be logged out everywhere."><input name="next" type="password" autoComplete="new-password" minLength={10} maxLength={72} required /></Field>
        <Field label="New password again"><input name="again" type="password" autoComplete="new-password" required /></Field>
      </Form></Dialog>}
  </div>;
}
