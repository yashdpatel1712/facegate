import { useState } from 'react';
import { Gate, Log, METHOD, blob, useData, when } from '../api';
import { Empty, Load, Mark, Page, Table, useAction } from '../ui';

export const Way = ({ is }: { is: Log['direction'] }) => is && <span className={`way ${is}`}>{is === 'in' ? '→ Entry' : '← Exit'}</span>;
export const LogTable = ({ rows, time = when }: { rows: Log[]; time?: (s: string) => string }) => <Table head={['Time', 'Person', 'Gate', 'Result', 'Entry or exit', 'Reason', 'Method']}>{rows.map(l => <tr key={l.id}><td className="num">{time(l.at)}</td><td>{l.person || <span className="muted">{l.method === 'manual' ? 'Opened by staff' : 'Unknown'}</span>}</td><td>{l.gate}</td><td><Mark is={l.result} /></td><td><Way is={l.direction} /></td><td>{l.reason === 'ok' ? '' : l.reason}</td><td>{METHOD[l.method] || l.method}</td></tr>)}</Table>;
export function Logs() {
  const [from, setFrom] = useState(''), [to, setTo] = useState(''), [gate, setGate] = useState(''), [result, setResult] = useState(''), [way, setWay] = useState(''), g = useData<Gate[]>('/gates'), { busy, run } = useAction();
  const p = new URLSearchParams(); if (from) p.set('from', new Date(from + 'T00:00').toISOString()); if (to) { const d = new Date(to + 'T00:00'); d.setDate(d.getDate() + 1); p.set('to', d.toISOString()); } if (gate) p.set('gate', gate); if (result) p.set('result', result); if (way) p.set('direction', way);
  const q = useData<Log[]>(`/logs?${p}`, 15000);
  const csv = () => run(async () => { const u = URL.createObjectURL(await blob(`/logs.csv?${p}`)), a = document.createElement('a'); a.href = u; a.download = 'entry-logs.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); });
  return <Page title="Entry logs" actions={<button disabled={busy} onClick={csv}>Download CSV</button>}><div className="filters"><label>From <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></label><label>To <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></label>
    <select aria-label="Gate" value={gate} onChange={e => setGate(e.target.value)}><option value="">All gates</option>{g.data?.map(x => <option key={x.id} value={x.id}>{x.name}, {x.site}</option>)}</select><select aria-label="Result" value={result} onChange={e => setResult(e.target.value)}><option value="">Allowed and denied</option><option value="allowed">Allowed</option><option value="denied">Denied</option></select><select aria-label="Entry or exit" value={way} onChange={e => setWay(e.target.value)}><option value="">Entry and exit</option><option value="in">Entry</option><option value="out">Exit</option></select></div>
    <Load q={q}>{q.data?.length ? <><LogTable rows={q.data} />{q.data.length === 200 && <p className="hint">Showing the latest 200. Download the CSV for up to 5,000.</p>}</> : <Empty><p>No entries match.</p></Empty>}</Load></Page>;
}
