import { ReactNode, useState } from 'react';
import { GateSetup, post, useData } from '../api';
import { Confirm, Field, Load, Mark, Page, useAction, useToast } from '../ui';

function Cmd({ children }: { children: string }) {
  const toast = useToast();
  const copy = async () => { try { await navigator.clipboard.writeText(children); toast('Copied'); } catch { toast('Copy na thayu. Lakhan select karine Ctrl+C dabavo.', true); } };
  return <div className="cmd"><pre>{children}</pre><button onClick={copy}>Copy</button></div>;
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="panel"><h2>{title}</h2>{children}</section>;

/** The super admin's own notes, in Gujarati: how to connect gates and start cameras. */
export function Guide() {
  const q = useData<GateSetup>('/super/setup', 5000), { busy, run } = useAction(), [id, setId] = useState(0), [got, setGot] = useState<{ gate: number; code: string }>(), [ask, setAsk] = useState(false);
  const gates = q.data?.gates || [], g = gates.find(x => x.id === id) || gates[0], dir = q.data?.dir || '', quote = /^[\w./-]+$/.test(dir) ? dir : `'${dir}'`, edge = `cd ${quote}/edge`;
  const getCode = async () => { const r = await post(`/gates/${g.id}/pair`, {}, g.tenant_id); setGot({ gate: g.id, code: r.code }); q.reload(); };
  const code = got && got.gate === g?.id ? got.code : '';
  return <Page title="Setup guide" note="Gate jodva ane camera chalu karva na badha steps ek jagyae"><Load q={q}><div className="guide">
    <Part title="1. Gate ne computer sathe jodo">
      <p>Ek gate mate aa ek j vaar karvanu chhe. Navo gate hoy to pehla <strong>Gates and cameras</strong> page par <strong>Add gate</strong> dabavo, pachhi <strong>Camera</strong> dabavi ne camera pasand karo.</p>
      {g ? <><div className="line"><Field label="Gate"><select value={g.id} onChange={e => { setId(Number(e.target.value)); setGot(undefined); }}>{gates.map(x => <option key={x.id} value={x.id}>{x.org}, {x.site}, {x.name}</option>)}</select></Field><button className="primary" disabled={busy} onClick={() => (g.paired ? setAsk(true) : run(getCode))}>{g.paired ? 'Get new code' : 'Get code'}</button></div>
        <p><Mark is={g.online ? 'online' : g.paired ? 'offline' : 'unpaired'} /> {g.online ? 'This gate is online.' : g.paired ? 'Jodayelo chhe, pan camera program bandh chhe. Step 2 karo.' : 'Haju jodayelo nathi.'}</p>
        {g.org_status !== 'active' && <p className="error">{g.org} approve nathi, etle aa gate koi ne nahi olkhe. Organisations page par approve karo.</p>}
        {code && !(g.paired && g.online) && <><p>Terminal ma aa chalavo. Code 10 minute ane ek j vaar chale chhe.</p><Cmd>{`${edge} && .venv/bin/python agent.py pair ${code} --server ${location.origin}`}</Cmd><p><strong>paired</strong> lakhai ne aave etle jodai gayu.</p></>}</> : <p>Haju ek pan gate nathi.</p>}
    </Part>
    <Part title="2. Camera chalu karo"><p>Dar vakhate computer chalu karya pachhi aa karvanu. Terminal khullu rakho.</p><Cmd>{`${edge} && .venv/bin/python agent.py run`}</Cmd>
      <ul><li><strong>camera connected</strong>: camera chalu chhe.</li><li>Camera badalvo hoy to <strong>Gates and cameras</strong> page par <strong>Camera</strong> dabavo. Aashare 30 second ma jate badlai jashe, kai fari chalu karvanu nathi.</li><li><strong>camera is off</strong>: gate pause karelo chhe athva camera kadhi nakhelo chhe.</li><li><strong>people known at this gate</strong>: aa gate ketla loko ne olkhe chhe.{g && ` Pasand karela gate mate atyare ${g.ready} loko taiyar chhe.`}</li><li><strong>camera is covered or too dark</strong>: camera dhankelo chhe athva andharu chhe.</li><li>Bandh karva: terminal ma <strong>Ctrl + C</strong>.</li></ul>
      <p className="hint">Aa computer par ek vakhate ek j gate jodi shakay. Bijo gate jodsho to juno agent bandh thashe.</p></Part>
    <Part title="3. Mobile no camera vaparvo hoy to (demo)"><ol><li>Phone ane computer ek j Wi-Fi par rakho.</li><li>Android ma <strong>IP Webcam</strong> app nakho ane <strong>Start server</strong> dabavo.</li><li>Phone par dekhatu address niche ni command ma nakho.</li></ol><Cmd>{`cd ${quote} && ./phone-camera.sh 192.168.1.5:8080`}</Cmd><p className="hint">Aa Shanti Society na "Mobile Camera Gate" sathe jate jodai jay chhe, code ni jarur nathi. E society demo data ma hovi joie.</p></Part>
    <Part title="4. Manas ne olkhavva mate"><ol><li>Organisation <strong>Active</strong> hovi joie.</li><li>Organisations, pachhi <strong>Use dashboard</strong>, pachhi People, <strong>Add person</strong>. Gate je site ma chhe e j site pasand karo.</li><li>Consent lo, pachhi <strong>Take photos</strong> dabavo. Same, jamni ane dabi baju na photo jate levase: darek vakhate ring 2 second lili rahe tya sudhi halvu nahi.</li><li><strong>Approve</strong> dabavo.</li><li>30 second rah juo. Pehli vaar Entry, pachhi Exit lakhase.</li></ol></Part>
    <Part title="5. Distance ane photo ni tapas"><p>Distance <strong>Gates and cameras</strong>, pachhi <strong>Camera</strong> ma set thay chhe. Pehla <code>agent.py run</code> bandh karo, pachhi aa chalavo.</p>
      <p><strong>Camera mapo</strong> (camera dith ek vaar). Camera thi barabar 1 meter door ubha raho.</p><Cmd>{`${edge} && .venv/bin/python agent.py calibrate --distance 1`}</Cmd>
      <p><strong>Test karo.</strong> Distance, naam ane REAL ke PHOTO OR VIDEO dekhase. Gate nahi khule ane kai save nahi thay.</p><Cmd>{`${edge} && .venv/bin/python agent.py check`}</Cmd>
      <p>Pote ubha raho, pachhi chhapelo photo, phone no photo ane phone no video batavo. Darek alag ajvala ma 10 vaar karo.</p></Part>
    <Part title="6. Kai atke to"><ul><li><strong>photo or video suspected</strong>: sacha manas mate aave to chahera par ajvalu vadharo. 3 vaar aave to e manas mate 5 minute face entry bandh rahe chhe, guard gate khole.</li><li><strong>too close, step back</strong>: thoda pachhal jao.</li><li><strong>face not recognised</strong>: bija 2 photo alag angle thi nakho, ajvalu vadharo, camera ni najik aavo.</li><li><strong>face opening is OFF</strong>: <code>edge/data/config.json</code> ma <code>auto_open</code> true karo. Fakt simulated gate mate. Sacha gate pehla step 5 no test karo.</li><li><strong>Take photos</strong> na chale: agent camera vapre chhe. Ene Ctrl + C thi bandh karo athva photo upload karo.</li><li><strong>Offline</strong>: step 2 fari karo.</li></ul></Part>
    <Part title="7. Software chalu karo"><p>Computer restart thay pachhi website na khule to aa chalavo ane terminal khullu rakho.</p><p><strong>Demo:</strong></p><Cmd>{`cd ${quote} && ./demo.sh`}</Cmd><p className="hint">Restart pachhi demo no juno data jato rahi shake. Tyare navo demo data aavshe ane gate fari jodva padshe.</p><p><strong>Kayam nu</strong> (<code>setup.sh</code> puru thaya pachhi):</p><Cmd>{`cd ${quote} && ./start.sh`}</Cmd></Part>
    {ask && <Confirm title={`${g.name} jodayelo chhe`} action="Disconnect old and get code" onClose={() => setAsk(false)} onYes={getCode}>Navo code lesho to atyare jodayelu computer aa gate mate tarat bandh thai jashe.</Confirm>}
  </div></Load></Page>;
}
