import { useState } from 'react';
import { Gate, Log, clock, useData } from '../api';
import { Empty, Load, Mark, Page } from '../ui';
import { OpenGate } from './Gates';
import { LogTable, Way } from './Logs';
import { InsideNow, gateState } from './Overview';

export function Live() {
  const g = useData<Gate[]>('/gates', 5000), l = useData<Log[]>('/logs', 3000), [open, setOpen] = useState<Gate>(), last = l.data?.[0];
  return <Page title="Live gate" note="Updates by itself every few seconds"><Load q={g}>{g.data?.length ? <div className="gates">{g.data.map(x => <div key={x.id}><div><strong>{x.name}</strong><Mark is={gateState(x)} /></div><button className="primary big" aria-label={`Open ${x.name}`} onClick={() => setOpen(x)}>Open gate</button></div>)}</div> : <Empty><p>No gate is set up at your site.</p></Empty>}</Load>
    <Load q={l}>{last ? <><div className={`latest ${last.result}`}><span className="marks"><Mark is={last.result} /><Way is={last.direction} /></span><strong>{last.person || (last.method === 'manual' ? 'Opened by staff' : 'Unknown person')}</strong><span>{last.gate}, {clock(last.at)}{last.reason !== 'ok' && `, ${last.reason}`}</span></div><h2>Inside now</h2><InsideNow /><h2>Last 24 hours</h2><LogTable rows={l.data!} time={clock} /></> : <Empty><p>No entries in the last 24 hours.</p></Empty>}</Load>
    {open && <OpenGate gate={open} onClose={() => { setOpen(undefined); l.reload(); }} />}</Page>;
}
