import { useState } from 'react';
import { CAMERA, Gate, GateSetup, del, metres, patch, post, put, useData } from '../api';
import { Confirm, Dialog, Empty, Field, Form, Load, Mark, Page, Table, useAction, useToast } from '../ui';
import { gateState } from './Overview';

const cameraState = (g: Gate) => (!g.camera_kind ? '' : g.camera_kind === 'none' || g.paused || !g.online || !g.camera_state || g.camera_state === 'off' ? '' : `camera-${g.camera_state}`);
/** Which camera a gate uses and whether it is working. The address is there only for the FaceGate team. */
export function CameraCell({ gate: g }: { gate: Gate }) {
  const state = cameraState(g);
  return <>{g.camera_kind ? CAMERA[g.camera_kind] : 'Set on the gate computer'}{g.camera_at !== undefined && <small>{g.camera_kind === 'webcam' ? `Camera number ${g.camera_at}` : g.camera_at}</small>}{g.camera_kind !== 'none' && <small>Recognises up to {metres(g.distance_cm)}</small>}{state && <div><Mark is={state} /></div>}
    {state && g.camera_at !== undefined && g.camera_reach !== null && g.camera_reach < g.distance_cm && <small className="warn">This camera is clear only up to about {(g.camera_reach / 100).toFixed(1)} m</small>}</>;
}

function CameraDialog({ gate: g, org, reload, onClose }: { gate: Gate; org?: number; reload: () => void; onClose: () => void }) {
  const toast = useToast(), set = g.camera_kind && g.camera_kind !== 'none' ? g.camera_kind : null;
  const [ir, setIr] = useState(false), [kind, setKind] = useState<string>(set || 'webcam'), [irKind, setIrKind] = useState('rgb_ir'), [remove, setRemove] = useState(false);
  const saved = set === kind && kind !== 'webcam' ? g.camera_at : undefined;
  if (remove) return <Confirm title={`Remove the camera of ${g.name}?`} action="Remove camera" onClose={onClose} onYes={async () => { await del(`/gates/${g.id}/camera`, undefined, org); reload(); }}>The gate stops recognising faces within about 30 seconds. Staff can still open it by hand.</Confirm>;
  const type = <fieldset><legend>Camera type</legend><div className="days"><label><input type="radio" name="type" checked={!ir} onChange={() => setIr(false)} /><span>Normal camera</span></label><label><input type="radio" name="type" checked={ir} onChange={() => setIr(true)} /><span>IR / 3D camera</span></label></div></fieldset>;
  return <Dialog title={`Camera of ${g.name}`} onClose={onClose}>{type}{ir ? <>
    <Field label="Which camera"><select value={irKind} onChange={e => setIrKind(e.target.value)}><option value="rgb_ir">RGB + IR (two lenses)</option><option value="depth">3D depth camera</option></select></Field>
    {irKind === 'rgb_ir' ? <div className="row"><Field label="Colour camera number"><input disabled placeholder="0" /></Field><Field label="IR camera number"><input disabled placeholder="1" /></Field></div> : <Field label="Model"><select disabled><option>Intel RealSense</option><option>Orbbec</option></select></Field>}
    <p className="notice">IR and 3D cameras cannot be used yet. This is switched on after one has been connected and tested at a gate. Use a normal camera until then.</p><div className="actions"><button onClick={onClose}>Cancel</button></div></>
    : <Form submit="Save camera" onCancel={onClose} onSubmit={async v => { await put(`/gates/${g.id}/camera`, { ...v, kind, distance: Number(v.distance) }, org); reload(); onClose(); toast('Camera saved. The gate uses it within about 30 seconds.'); }}>
      <Field label="Which camera"><select value={kind} onChange={e => setKind(e.target.value)}>{(['webcam', 'mobile', 'cctv'] as const).map(k => <option key={k} value={k}>{CAMERA[k]}</option>)}</select></Field>
      {kind === 'webcam' && <Field key="n" label="Camera number" hint="0 is the computer's own camera, 1 is the next one plugged in"><input name="number" type="number" min={0} max={9} defaultValue={set === 'webcam' ? g.camera_at : '0'} required /></Field>}
      {kind === 'mobile' && <Field key="m" label="Address shown by the phone app" hint={saved ? `Now: ${saved}. Leave empty to keep it.` : 'Phone and gate computer must be on the same Wi-Fi'}><input name="address" placeholder="192.168.1.5:8080" maxLength={500} autoComplete="off" required={!saved} /></Field>}
      {kind === 'cctv' && <Field key="c" label="Camera address (RTSP)" hint={saved ? `Now: ${saved}. Leave empty to keep it. The password is never shown.` : 'The address is stored encrypted, and the password in it is never shown again'}><input name="address" placeholder="rtsp://user:password@192.168.1.20:554/stream" maxLength={500} autoComplete="off" required={!saved} /></Field>}
      <Field label="Recognise people up to" hint="People further away are ignored. 1.5 m suits most gates; more than 2 m needs a Full HD or better camera."><select name="distance" defaultValue={g.distance_cm}>{[100, 150, 200, 250, 300].map(d => <option key={d} value={d}>{metres(d)}</option>)}</select></Field>
      {set && <button type="button" className="link" onClick={() => setRemove(true)}>Remove this camera</button>}</Form>}</Dialog>;
}

/** All buttons that change a gate. Shown only to the FaceGate super admin and team; the server refuses everyone else. */
export function GateTools({ gate: g, org, reload }: { gate: Gate; org?: number; reload: () => void }) {
  const { busy, run } = useAction(), [dlg, setDlg] = useState<'camera' | 'pause' | 'repair' | 'code' | 'rename' | 'delete'>(), [code, setCode] = useState(''), close = () => setDlg(undefined);
  const pair = () => run(async () => { const r = await post(`/gates/${g.id}/pair`, {}, org); await reload(); setCode(r.code); setDlg('code'); });
  const pause = async (paused: boolean) => { await post(`/gates/${g.id}/pause`, { paused }, org); reload(); };
  return <><button aria-label={`Camera of ${g.name}`} onClick={() => setDlg('camera')}>Camera</button>
    {g.paused ? <button aria-label={`Resume ${g.name}`} disabled={busy} onClick={() => run(() => pause(false), `${g.name} is running again`)}>Resume</button> : <button aria-label={`Pause ${g.name}`} onClick={() => setDlg('pause')}>Pause</button>}
    <button disabled={busy} onClick={() => (g.paired ? setDlg('repair') : pair())}>{g.paired ? 'Pair again' : 'Pair device'}</button>
    <button aria-label={`Rename ${g.name}`} onClick={() => setDlg('rename')}>Rename</button><button className="danger-text" aria-label={`Delete ${g.name}`} onClick={() => setDlg('delete')}>Delete</button>
    <div className="left">{dlg === 'camera' && <CameraDialog gate={g} org={org} reload={reload} onClose={close} />}
      {dlg === 'pause' && <Confirm title={`Pause ${g.name}?`} action="Pause" onClose={close} onYes={() => pause(true)}>The camera goes off and nobody is recognised here, within about 30 seconds, until you resume it. Staff can still open the gate by hand.</Confirm>}
      {dlg === 'rename' && <Dialog title="Rename" onClose={close}><Form submit="Save" onCancel={close} onSubmit={async v => { await patch(`/gates/${g.id}`, v, org); reload(); close(); }}><Field label="Name"><input name="name" maxLength={120} defaultValue={g.name} required autoFocus /></Field></Form></Dialog>}
      {dlg === 'delete' && <Confirm title={`Delete ${g.name}?`} action="Delete" onClose={close} onYes={async () => { await del(`/gates/${g.id}`, undefined, org); reload(); }}>Its device and camera stop working at once. Old entry logs stay.</Confirm>}
      {dlg === 'repair' && <Confirm title={`Pair ${g.name} again?`} action="Get new code" onClose={() => setDlg(d => (d === 'repair' ? undefined : d))} onYes={pair}>The device connected now stops working at once, until it is paired with the new code.</Confirm>}
      {dlg === 'code' && <Dialog title={`Pair ${g.name}`} onClose={close}>{g.paired ? <p>Device paired. You can start the agent now.</p> : <><p>On the gate computer, inside the edge folder, run:</p><pre>.venv/bin/python agent.py pair {code} --server {location.origin}</pre><p>Code <strong className="code">{code}</strong> works once, for 10 minutes.</p></>}<div className="actions"><button className="primary" onClick={close}>Done</button></div></Dialog>}</div></>;
}

/** Every gate of every organisation, for the FaceGate super admin and team. */
export function AllGates() {
  const q = useData<GateSetup>('/super/setup', 5000), [find, setFind] = useState(''), [add, setAdd] = useState(false), toast = useToast();
  const gates = q.data?.gates.filter(g => `${g.name} ${g.site} ${g.org}`.toLowerCase().includes(find.toLowerCase())) || [], sites = q.data?.sites || [];
  return <Page title="Gates and cameras" note="Only the FaceGate super admin and team can change these. Organisations just see them." actions={<button className="primary" onClick={() => setAdd(true)}>Add gate</button>}>
    <div className="filters"><input type="search" aria-label="Search gates" placeholder="Search gate, site or organisation" value={find} onChange={e => setFind(e.target.value)} /></div>
    <Load q={q}>{gates.length ? <Table head={['Gate', 'Device', 'Camera', '']}>{gates.map(g => <tr key={g.id}><td><strong>{g.name}</strong><small>{g.org}, {g.site}</small></td><td><Mark is={gateState(g)} /></td><td><CameraCell gate={g} /></td><td className="right"><GateTools gate={g} org={g.tenant_id} reload={q.reload} /></td></tr>)}</Table> : <Empty><p>{q.data?.gates.length ? 'No gate matches this search.' : 'No gates yet.'}</p></Empty>}</Load>
    {add && <Dialog title="Add gate" onClose={() => setAdd(false)}>{sites.length ? <Form submit="Add gate" onCancel={() => setAdd(false)} onSubmit={async v => { const s = sites.find(x => x.id === Number(v.site_id))!; await post('/gates', { name: v.name, site_id: s.id }, s.tenant_id); q.reload(); setAdd(false); toast(`${v.name} added. Next, choose its camera and pair its device.`); }}>
      <Field label="Site"><select name="site_id" required>{sites.map(s => <option key={s.id} value={s.id}>{s.org}, {s.name}</option>)}</select></Field><Field label="Gate name"><input name="name" maxLength={120} required autoFocus /></Field></Form> : <p>No organisation has a site yet. Its admin adds one on the Sites and gates page.</p>}</Dialog>}</Page>;
}
