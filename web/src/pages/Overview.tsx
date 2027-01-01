import { useState } from 'react';
import { Gate, Person, PersonInside, useData, when } from '../api';
import { Empty, Load, Mark, Page, Table } from '../ui';

type Hour = { hours_ago: number; allowed: number; denied: number };
export type Summary = { total: number; pending: number; blocked: number; allowed: number; denied: number; gates: number; online: number; inside: number; hours: Hour[] };
export const gateState = (g: Gate) => (g.paused ? 'paused' : g.online ? 'online' : g.paired ? 'offline' : 'unpaired');

function HourChart({ hours }: { hours: Hour[] }) {
  const [tip, setTip] = useState<number | null>(null);
  const rows = Array.from({ length: 24 }, (_, i) => { const ago = 23 - i, h = hours.find(x => x.hours_ago === ago); const end = new Date(Date.now() - ago * 3600_000); return { end, start: new Date(+end - 3600_000), allowed: h?.allowed || 0, denied: h?.denied || 0 }; });
  const most = Math.max(...rows.map(r => r.allowed + r.denied)), step = Math.max(1, Math.ceil(most / 4)), top = step * 4;
  const W = 720, H = 200, L = 34, B = 24, w = (W - L) / 24, y = (n: number) => ((H - B - 8) * n) / top, t = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
  const bar = (x: number, bottom: number, h: number, round: boolean) => { const r = round ? Math.min(4, h) : 0, bw = 14; return `M${x} ${bottom}v${-(h - r)}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`; };
  return <figure className="chart"><figcaption><strong>Entries in the last 24 hours</strong><span className="legend"><i className="s1" />Allowed<i className="s2" />Denied</span></figcaption>
    <div className="plot"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Allowed and denied entries for each of the last 24 hours. The same numbers are in the table below.">
      {[0, 1, 2, 3, 4].map(i => <g key={i}><line x1={L} x2={W} y1={H - B - y(i * step)} y2={H - B - y(i * step)} className={i ? 'grid' : 'base'} /><text x={L - 8} y={H - B - y(i * step) + 4} textAnchor="end" className={i % 2 ? 'minor' : ''}>{i * step}</text></g>)}
      {rows.map((r, i) => { const x = L + i * w + (w - 14) / 2, a = y(r.allowed), d = y(r.denied), gap = a && d ? 2 : 0; return <g key={i} onMouseEnter={() => setTip(i)} onMouseLeave={() => setTip(null)}>
        <rect x={L + i * w} y={0} width={w} height={H - B} className={tip === i ? 'hit on' : 'hit'} />{a > 0 && <path className="s1" d={bar(x, H - B, a, !d)} />}{d > 0 && <path className="s2" d={bar(x, H - B - a - gap, Math.max(d - gap, 1), true)} />}
        {i % 4 === 3 && <text x={L + i * w + w / 2} y={H - 6} textAnchor={i === 23 ? 'end' : 'middle'} className={i % 8 === 7 ? '' : 'minor'}>{r.end.toLocaleTimeString('en-IN', { hour: 'numeric', hour12: true })}</text>}</g>; })}</svg>
      {tip !== null && <div className={`tip ${tip > 18 ? 'left' : tip < 5 ? 'right' : ''}`} style={{ left: `${((L + (tip + 0.5) * w) / W) * 100}%` }}><strong>{t(rows[tip].start)} to {t(rows[tip].end)}</strong><span>{rows[tip].allowed} allowed</span><span>{rows[tip].denied} denied</span></div>}</div>
    <details><summary>Show as table</summary><Table head={['Hour ending', 'Allowed', 'Denied']}>{rows.filter(r => r.allowed + r.denied).map(r => <tr key={+r.end}><td>{t(r.end)}</td><td>{r.allowed}</td><td>{r.denied}</td></tr>)}</Table></details></figure>;
}
export function InsideNow() {
  const q = useData<PersonInside[]>('/inside', 10000);
  return <Load q={q}>{q.data?.length ? <Table head={['Name', 'Site', 'Came in']}>{q.data.map(x => <tr key={x.id}><td><strong>{x.name}</strong><small>{x.category}</small></td><td>{x.site}</td><td>{when(x.at)}<small>{x.gate}</small></td></tr>)}</Table> : <Empty><p>Nobody is marked as inside.</p></Empty>}</Load>;
}
export function Overview() {
  const q = useData<Summary>('/overview', 15000), g = useData<Gate[]>('/gates', 15000), p = useData<Person[]>('/people'), d = q.data;
  const pending = p.data?.filter(x => x.status === 'pending') || [];
  return <Page title="Overview"><Load q={q}>{d && <><dl className="stats"><div><dt>People</dt><dd>{d.total}{d.blocked > 0 && <small> {d.blocked} blocked</small>}</dd></div><div><dt>Waiting for approval</dt><dd>{d.pending}</dd></div>
    <div><dt>Inside now</dt><dd>{d.inside}</dd></div><div><dt>Allowed, last 24 hours</dt><dd>{d.allowed}</dd></div><div><dt>Denied, last 24 hours</dt><dd>{d.denied}</dd></div><div><dt>Gates online</dt><dd>{d.online}<small> of {d.gates}</small></dd></div></dl>
    {d.allowed + d.denied > 0 ? <HourChart hours={d.hours} /> : <Empty><p>No entries in the last 24 hours. They appear here as soon as a gate is used.</p></Empty>}</>}</Load>
    <div className="cols"><section><h2>Waiting for approval</h2><Load q={p}>{pending.length ? <Table head={['Name', 'Site', 'Next step']}>{pending.slice(0, 6).map(x => <tr key={x.id}><td><a href="#/people">{x.name}</a></td><td>{x.site}</td><td>{!x.consent ? 'Record consent' : !x.photos ? 'Add photos' : 'Approve'}</td></tr>)}</Table> : <Empty><p>Nobody is waiting.</p></Empty>}</Load></section>
      <section><h2>Gates</h2><Load q={g}>{g.data?.length ? <Table head={['Gate', 'Site', 'Status']}>{g.data.map(x => <tr key={x.id}><td>{x.name}</td><td>{x.site}</td><td><Mark is={gateState(x)} /></td></tr>)}</Table> : <Empty><p>No gates yet. The FaceGate team adds them.</p></Empty>}</Load></section></div><h2>Inside now</h2><InsideNow /></Page>;
}
