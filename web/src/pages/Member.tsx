import { useState } from 'react';
import { Log, Person, post, schedule, useData } from '../api';
import { Dialog, Empty, Field, Form, Load, Mark, Page, Table, useToast } from '../ui';
import { LogTable } from './Logs';
import { RuleFields, ruleValues } from './People';

export function Helpers() {
  const q = useData<Person[]>('/people', 30000), [add, setAdd] = useState(false), toast = useToast();
  return <Page title="My helpers" note="Domestic help, drivers and others who come to you" actions={<button className="primary" onClick={() => setAdd(true)}>Request new</button>}><Load q={q}>{q.data?.length ? <Table head={['Name', 'Status', 'Allowed', 'What happens next']}>{q.data.map(p => <tr key={p.id}><td><strong>{p.name}</strong><small>{p.category}</small></td><td><Mark is={p.status} /></td><td>{schedule(p)}</td><td>{p.status === 'pending' ? 'Send them to the office for consent and photos' : p.status === 'blocked' ? 'Contact the office' : ''}</td></tr>)}</Table> : <Empty><p>No helpers yet. Request one and the office will approve them.</p></Empty>}</Load>
    {add && <Dialog title="Request a helper" onClose={() => setAdd(false)}><Form submit="Send request" onCancel={() => setAdd(false)} onSubmit={async (v, f) => { await post('/people', { ...v, ...ruleValues(v, f) }); q.reload(); setAdd(false); toast('Request sent to the office'); }}><Field label="Name"><input name="name" maxLength={120} required autoFocus /></Field><div className="row"><Field label="Mobile"><input name="mobile" type="tel" maxLength={20} /></Field><Field label="Category"><select name="category"><option>domestic help</option><option>driver</option><option>staff</option><option>visitor</option></select></Field></div><RuleFields /></Form></Dialog>}</Page>;
}
export function History() {
  const q = useData<Log[]>('/logs', 15000);
  return <Page title="History" note="When your helpers came to the gate"><Load q={q}>{q.data?.length ? <LogTable rows={q.data} /> : <Empty><p>No entries yet.</p></Empty>}</Load></Page>;
}
