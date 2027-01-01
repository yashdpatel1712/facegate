import { useState } from 'react';
import { Gate, Site, del, patch, post, useData } from '../api';
import { Confirm, Dialog, Empty, Field, Form, Load, Mark, Page, Table, useToast } from '../ui';
import { CameraCell, GateTools } from './GateTools';
import { gateState } from './Overview';

export function OpenGate({ gate, onClose }: { gate: Gate; onClose: () => void }) {
  const toast = useToast();
  return <Dialog title={`Open ${gate.name}`} onClose={onClose}><Form submit="Open gate" onCancel={onClose} onSubmit={async v => { const r = await post(`/gates/${gate.id}/open`, v); if (!r.sent) throw new Error('The gate device is offline, so the gate did not open. Use the button at the gate.'); toast(`Open command sent to ${gate.name}`); onClose(); }}>
    <Field label="Reason" hint="Saved in the entry log with your name"><input name="reason" list="reasons" maxLength={100} required autoFocus /></Field><datalist id="reasons"><option>Courier</option><option>Visitor</option><option>Face not recognised, checked by guard</option><option>Vehicle</option></datalist></Form></Dialog>;
}
/** An organisation's own view: its sites, and its gates to look at and open. `install`: the super admin working here, who may also change gates. */
export function Gates({ admin, install }: { admin: boolean; install: boolean }) {
  const s = useData<Site[]>('/sites'), g = useData<Gate[]>('/gates', 5000);
  const [dlg, setDlg] = useState<{ kind: 'site' | 'gate' | 'rename' | 'open' | 'delete'; site?: Site; gate?: Gate }>(), close = () => setDlg(undefined);
  return <Page title={admin ? 'Sites and gates' : 'Gates'} note={install ? undefined : 'Gates and cameras are set up by the FaceGate team. Contact them for a change.'} actions={admin && <button className="primary" onClick={() => setDlg({ kind: 'site' })}>Add site</button>}><Load q={s}><Load q={g}>{s.data?.length ? s.data.map(x => { const list = g.data?.filter(y => y.site_id === x.id) || []; return <section className="site" key={x.id}>
    <div className="line"><h2>{x.name}</h2><div className="btns">{admin && <button aria-label={`Rename ${x.name}`} onClick={() => setDlg({ kind: 'rename', site: x })}>Rename</button>}{admin && <button className="danger-text" aria-label={`Delete ${x.name}`} onClick={() => setDlg({ kind: 'delete', site: x })}>Delete</button>}{install && <button onClick={() => setDlg({ kind: 'gate', site: x })}>Add gate</button>}</div></div>
    {list.length ? <Table head={['Gate', 'Device', 'Camera', '']}>{list.map(y => <tr key={y.id}><td><strong>{y.name}</strong></td><td><Mark is={gateState(y)} /></td><td><CameraCell gate={y} /></td><td className="right">{install && <GateTools gate={y} reload={g.reload} />}<button className="primary" aria-label={`Open ${y.name}`} onClick={() => setDlg({ kind: 'open', gate: y })}>Open</button></td></tr>)}</Table> : <Empty><p>No gates at this site.</p></Empty>}</section>; }) : <Empty><p>{admin ? 'Start by adding a site, such as a building or campus.' : 'No site is assigned to you.'}</p></Empty>}</Load></Load>
    {dlg?.kind === 'site' && <Dialog title="Add site" onClose={close}><Form submit="Add site" onCancel={close} onSubmit={async v => { await post('/sites', v); s.reload(); close(); }}><Field label="Site name"><input name="name" maxLength={120} required autoFocus /></Field></Form></Dialog>}
    {dlg?.kind === 'gate' && <Dialog title={`Add gate at ${dlg.site!.name}`} onClose={close}><Form submit="Add gate" onCancel={close} onSubmit={async v => { await post('/gates', { ...v, site_id: dlg.site!.id }); g.reload(); close(); }}><Field label="Gate name"><input name="name" maxLength={120} required autoFocus /></Field></Form></Dialog>}
    {dlg?.kind === 'rename' && <Dialog title="Rename" onClose={close}><Form submit="Save" onCancel={close} onSubmit={async v => { await patch(`/sites/${dlg.site!.id}`, v); s.reload(); close(); }}><Field label="Name"><input name="name" maxLength={120} defaultValue={dlg.site!.name} required autoFocus /></Field></Form></Dialog>}
    {dlg?.kind === 'delete' && <Confirm title={`Delete ${dlg.site!.name}?`} action="Delete" onClose={close} onYes={async () => { await del(`/sites/${dlg.site!.id}`); s.reload(); }}>A site can be deleted only when it has no gates, people or users.</Confirm>}
    {dlg?.kind === 'open' && <OpenGate gate={dlg.gate!} onClose={close} />}</Page>;
}
