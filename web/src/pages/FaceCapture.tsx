import { useEffect, useRef, useState } from 'react';
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import { ANGLES, Angle, EYES_OPEN, Hint, hold, judge, read, start } from '../capture';
import { Dialog } from '../ui';

const TITLE: Record<Angle, string> = { front: 'Look straight at the camera', right: 'Turn your head to your right', left: 'Turn your head to your left' };
export const ANGLE: Record<Angle, string> = { front: 'Front', right: 'Right side', left: 'Left side' };

/** Everything comes from this server and runs in the browser: no picture leaves the computer before the photo is saved. */
async function loadFinder(): Promise<FaceLandmarker> {
  const at = '/vision/vision_bundle.mjs', v: typeof import('@mediapipe/tasks-vision') = await import(/* @vite-ignore */ at);
  return v.FaceLandmarker.createFromOptions(await v.FilesetResolver.forVisionTasks('/vision'), { baseOptions: { modelAssetPath: '/vision/face_landmarker.task', delegate: 'CPU' }, runningMode: 'VIDEO', numFaces: 2 });
}
const BUSY = ['NotReadableError', 'AbortError', 'TrackStartError'];
const cameraError = (e: Error) => (e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it from the icon in the address bar and try again.'
  : e.name === 'NotFoundError' ? 'No camera found on this computer. Connect one, or upload a photo instead.'
    : BUSY.includes(e.name) ? 'The camera is busy. Close other tabs or programs that use it, such as a video call or the gate agent, then try again.' : `The camera did not start (${e.name}). Try again, or upload a photo instead.`);
/** A camera another program has just let go of needs a moment, so a busy one is tried again for a few seconds. */
async function openCamera(gone: () => boolean): Promise<MediaStream> {
  for (let i = 0; ; i++) {
    try { return await navigator.mediaDevices.getUserMedia({ video: i % 2 ? true : { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } }); }
    catch (e) { if (i >= 4 || gone() || !BUSY.includes((e as Error).name)) throw e; }
    await new Promise(r => setTimeout(r, 800));
  }
}

/** A drawn head that shows the movement to make. The video is a mirror, so "right" is also right on the screen. */
const Head = ({ angle }: { angle: Angle }) => <svg className={`head-guide ${angle}`} viewBox="0 0 120 100" aria-hidden><path className="neck" d="M48 76h24v12q14 2 22 12H26q8-10 22-12z" /><ellipse className="skull" cx="60" cy="48" rx="28" ry="35" /><g className="features"><circle cx="49" cy="43" r="3.4" /><circle cx="71" cy="43" r="3.4" /><path d="M60 46v10h-4M51 66q9 6 18 0" /></g>
  {angle !== 'front' && <path className="arrow" d={angle === 'right' ? 'M98 38l10 10-10 10' : 'M22 38L12 48l10 10'} />}</svg>;

/** Takes a front, right and left photo by itself: each pose must be held, green, for 2 seconds. */
export function FaceCapture({ todo, onShot, onClose }: { todo: Angle[]; onShot: (b: Blob, angle: Angle) => Promise<boolean>; onClose: () => void }) {
  const v = useRef<HTMLVideoElement>(null), save = useRef(onShot), [steps] = useState(todo), [error, setError] = useState(''), [ready, setReady] = useState(false), [attempt, setAttempt] = useState(0);
  const [n, setN] = useState(0), [hint, setHint] = useState<Hint | null>({ text: '' }), [progress, setProgress] = useState(0), [phase, setPhase] = useState<'look' | 'saving' | 'saved' | 'failed'>('look'), [shots, setShots] = useState<Partial<Record<Angle, string>>>({});
  const finder = useRef<FaceLandmarker>(null), angle = steps[n], urls = useRef<string[]>([]);
  save.current = onShot;

  useEffect(() => {
    let stream: MediaStream | undefined, gone = false;
    (async () => {
      if (!navigator.mediaDevices) return setError('The browser allows the camera only on HTTPS or localhost.');
      try { stream = await openCamera(() => gone); } catch (e) { if (!gone) setError(cameraError(e as Error)); return; }
      if (gone) return stream.getTracks().forEach(t => t.stop());
      v.current!.srcObject = stream;
      try { const f = await loadFinder(); if (gone) return f.close(); finder.current = f; setReady(true); } catch { if (!gone) setError('Face detection did not start in this browser. Update the browser, or upload photos instead.'); }
    })();
    return () => { gone = true; stream?.getTracks().forEach(t => t.stop()); finder.current?.close(); finder.current = null; setReady(false); };
  }, [attempt]);
  useEffect(() => () => urls.current.forEach(u => URL.revokeObjectURL(u)), []);

  useEffect(() => {
    if (!ready || phase !== 'look' || !angle) return;
    let stop = false, timer = 0, s = start, before = { yaw: 0, dx: 0, dy: 0 };
    const small = document.createElement('canvas'); small.width = small.height = 32; const ctx = small.getContext('2d', { willReadFrequently: true })!;
    const tick = async () => {
      const e = v.current, f = finder.current; if (stop || !e || !f) return;
      if (e.readyState >= 2 && e.videoWidth) {
        const w = e.videoWidth, h = e.videoHeight, side = Math.min(w, h) * 0.5, now = performance.now(), faces = f.detectForVideo(e, now).faceLandmarks;
        ctx.drawImage(e, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 32, 32);
        const px = ctx.getImageData(0, 0, 32, 32).data; let light = 0; for (let i = 0; i < px.length; i += 4) light += 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2];
        const r = read(faces, w, h, light / 1024), wrong = judge(angle, r, s.since ? 2 : 0), x = hold(s, !wrong, now); s = x.state;
        const still = Math.abs(r.yaw - before.yaw) < 3 && Math.hypot(r.dx - before.dx, r.dy - before.dy) < 0.02; before = r;
        setHint(wrong); setProgress(x.progress);
        if (x.progress === 1 && !wrong && still && r.eyes > EYES_OPEN) { // at the end wait for a sharp picture with open eyes
          const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d')!.drawImage(e, 0, 0); stop = true; setPhase('saving');
          const b = await new Promise<Blob | null>(done => c.toBlob(done, 'image/jpeg', 0.92)), ok = b ? await save.current(b, angle) : false;
          if (!v.current) return;
          if (!ok) return setPhase('failed');
          const u = URL.createObjectURL(b!); urls.current.push(u); setShots(o => ({ ...o, [angle]: u })); setPhase('saved');
          return;
        }
      }
      timer = window.setTimeout(tick, 50);
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [ready, phase, angle]);
  useEffect(() => { if (phase !== 'saved') return; const t = setTimeout(() => { setN(x => x + 1); setProgress(0); setHint({ text: '' }); setPhase('look'); }, 1100); return () => clearTimeout(t); }, [phase]);

  const done = n >= steps.length, good = phase === 'saving' || phase === 'saved' || (phase === 'look' && !hint), R = 46, round = 2 * Math.PI * R;
  const line = done ? `${steps.length === 1 ? 'Photo' : 'All photos'} added` : !ready ? 'Starting the camera' : phase === 'saved' ? `${ANGLE[angle]} photo added` : phase === 'saving' ? 'Saving' : phase === 'failed' ? 'The photo was not saved' : TITLE[angle];
  const sub = done ? 'The gate learns this face within about 30 seconds after approval.' : !ready || phase === 'saved' || phase === 'saving' ? '' : phase === 'failed' ? 'Check the connection and try again.' : hint ? (hint.text === TITLE[angle] ? '' : hint.text) : progress === 1 ? 'Keep still, eyes open' : 'Good. Hold still';
  return <Dialog title="Take photos" onClose={onClose}>{error ? <><p className="error" role="alert">{error}</p><div className="actions"><button onClick={onClose}>Close</button><button className="primary" onClick={() => { setError(''); setAttempt(x => x + 1); }}>Try again</button></div></> : <div className="capture">
    <div className={`stage ${good || done ? 'good' : hint?.wrongWay ? 'bad' : ''} ${phase}`} data-angle={angle || 'done'}><video ref={v} autoPlay muted playsInline />
      <svg viewBox="0 0 100 100" aria-hidden><path className="shade" fillRule="evenodd" d="M0 0h100v100H0z M50 4a46 46 0 1 0 0 92a46 46 0 1 0 0-92z" /><circle className="ring" cx="50" cy="50" r={R} /><circle className="fill" cx="50" cy="50" r={R} strokeDasharray={round} strokeDashoffset={round * (1 - (phase === 'look' && !done ? progress : 1))} transform="rotate(-90 50 50)" />{(phase === 'saved' || done) && <path className="tick" pathLength={1} d="M34 51l11 11 21-23" />}</svg></div>
    <div className="ask">{!done && <Head key={angle} angle={angle} />}<div role="status" aria-live="polite"><strong>{line}</strong><span>{sub}</span></div></div>
    <ol className="angles">{ANGLES.filter(a => steps.includes(a)).map((a, i) => <li key={a} className={shots[a] ? 'done' : i === n ? 'now' : ''}>{shots[a] ? <img src={shots[a]} alt="" /> : <i>{i + 1}</i>}<span>{ANGLE[a]}</span></li>)}</ol>
    <div className="actions">{done ? <button className="primary" onClick={onClose}>Done</button> : <button onClick={onClose}>Cancel</button>}{phase === 'failed' && <button className="primary" onClick={() => { setProgress(0); setPhase('look'); }}>Try again</button>}</div></div>}</Dialog>;
}
