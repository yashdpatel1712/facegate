import { useState } from 'react';
import { Gate, Person, post, useData, when } from '../api';
import { Empty, Field, Form, Load, Mark, Page, Table } from '../ui';

export function Demo() {
  const g = useData<Gate[]>('/gates'), p = useData<Person[]>('/people'), [gate, setGate] = useState(0), [out, setOut] = useState<{ allowed: boolean; reason: string; name: string }>();
  const cur = g.data?.find(x => x.id === gate) || g.data?.[0], people = p.data?.filter(x => x.site_id === cur?.site_id) || [];
  return <Page title="Demo gate" note="Choose a person as if the camera had recognised them. This checks the access rules only: no real gate opens."><Load q={g}><Load q={p}>{cur ? <div className="demo">
    <Form submit="Simulate arrival" onSubmit={async v => { const x = people.find(y => y.id === Number(v.person_id)); if (!x) throw new Error('Add a person at this site first'); setOut({ ...(await post<{ allowed: boolean; reason: string }>('/demo/recognize', { gate_id: cur.id, person_id: x.id })), name: x.name }); }}>
      <Field label="Gate"><select value={cur.id} onChange={e => { setGate(Number(e.target.value)); setOut(undefined); }}>{g.data!.map(x => <option key={x.id} value={x.id}>{x.name}, {x.site}</option>)}</select></Field><Field label="Person"><select name="person_id">{people.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field></Form>
    <div className={`barrier ${out ? (out.allowed ? 'up' : 'down') : ''}`} role="status"><div className="scene" aria-hidden><div className="post" /><div className="arm" /></div>{out ? <p><Mark is={out.allowed ? 'allowed' : 'denied'} /><strong>{out.name}</strong>{!out.allowed && <span>{out.reason}</span>}</p> : <p>Waiting for someone</p>}</div></div> : <Empty><p>No gate is set up yet. The FaceGate team adds gates.</p></Empty>}</Load></Load></Page>;
}
export function Activity() {
  const a = useData<{ id: number; action: string; at: string; user: string }[]>('/audit', 30000);
  return <Page title="Activity" note="Changes in this organisation, including every visit by the FaceGate super admin, who can open it at any time, and every gate or camera change by the FaceGate team"><Load q={a}>{a.data?.length ? <Table head={['Time', 'Who', 'What']}>{a.data.map(x => <tr key={x.id}><td className="num">{when(x.at)}</td><td>{x.user}</td><td>{x.action}</td></tr>)}</Table> : <Empty><p>Nothing recorded yet.</p></Empty>}</Load></Page>;
}
