import { FormEvent, ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

const ToastCtx = createContext<(msg: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; bad: boolean; n: number } | null>(null);
  const show = useCallback((msg: string, bad = false) => setT({ msg, bad, n: Date.now() }), []);
  useEffect(() => { if (!t) return; const x = setTimeout(() => setT(null), t.bad ? 7000 : 3500); return () => clearTimeout(x); }, [t]);
  return <ToastCtx value={show}>{children}<div className="toasts" role="status" aria-live="polite">{t && <div className={t.bad ? 'toast bad' : 'toast'}>{t.msg}</div>}</div></ToastCtx>;
}

/** Runs an action, blocks double clicks, reports the outcome. Resolves true on success. */
export function useAction() {
  const toast = useToast(), [busy, setBusy] = useState(false), lock = useRef(false);
  const run = async (fn: () => Promise<unknown>, done?: string) => {
    if (lock.current) return false;
    lock.current = true; setBusy(true);
    try { await fn(); if (done) toast(done); return true; }
    catch (e) { toast((e as Error).message, true); return false; }
    finally { lock.current = false; setBusy(false); }
  };
  return { busy, run };
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onCancel={e => { if (e.target === ref.current) { e.preventDefault(); onClose(); } }}>
    <header><h2>{title}</h2><button type="button" className="icon" aria-label="Close" onClick={onClose}>✕</button></header>{children}</dialog>;
}
export function Confirm({ title, children, action, onYes, onClose }: { title: string; children: ReactNode; action: string; onYes: () => Promise<unknown>; onClose: () => void }) {
  const { busy, run } = useAction();
  return <Dialog title={title} onClose={onClose}><p>{children}</p><div className="actions"><button onClick={onClose}>Cancel</button>
    <button className="danger" disabled={busy} onClick={async () => { if (await run(onYes)) onClose(); }}>{action}</button></div></Dialog>;
}
/** Form with an inline error, submitting plain field values. */
export function Form({ children, submit, onSubmit, onCancel }: { children: ReactNode; submit: string; onSubmit: (v: Record<string, string>, f: FormData) => Promise<unknown>; onCancel?: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const go = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (busy) return;
    const f = new FormData(e.currentTarget); setBusy(true); setError('');
    try { await onSubmit(Object.fromEntries(f) as Record<string, string>, f); } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return <form onSubmit={go}>{children}{error && <p className="error" role="alert">{error}</p>}
    <div className="actions">{onCancel && <button type="button" onClick={onCancel}>Cancel</button>}<button className="primary" disabled={busy}>{busy ? 'Please wait' : submit}</button></div></form>;
}
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;

const MARK: Record<string, [string, string, string]> = {
  allowed: ['good', '✓', 'Allowed'], denied: ['critical', '✕', 'Denied'], active: ['good', '✓', 'Active'], pending: ['warning', '…', 'Pending'], blocked: ['critical', '✕', 'Blocked'],
  suspended: ['critical', '✕', 'Suspended'], online: ['good', '✓', 'Online'], offline: ['critical', '!', 'Offline'], unpaired: ['idle', '–', 'Not paired'], disabled: ['idle', '–', 'Disabled'],
  paused: ['warning', '=', 'Paused'], 'camera-ok': ['good', '✓', 'Camera working'], 'camera-missing': ['critical', '!', 'Camera not found'], 'camera-covered': ['warning', '!', 'Covered or too dark'],
};
export function Mark({ is }: { is: string }) { const [c, i, t] = MARK[is] || ['idle', '–', is]; return <span className={`mark ${c}`}><i aria-hidden>{i}</i>{t}</span>; }

export function Page({ title, note, actions, children }: { title: string; note?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  useEffect(() => { document.title = `${title} · FaceGate`; }, [title]);
  return <><div className="head"><div><h1>{title}</h1>{note && <p>{note}</p>}</div>{actions && <div className="head-actions">{actions}</div>}</div>{children}</>;
}
export function Load({ q, children }: { q: { data?: unknown; error: string; reload: () => void }; children: ReactNode }) {
  if (q.error && !q.data) return <div className="empty"><p>{q.error}</p><button onClick={q.reload}>Try again</button></div>;
  if (!q.data) return <div className="empty" aria-busy="true"><p>Loading</p></div>;
  return <>{q.error && <p className="error" role="alert">Not updating: {q.error}</p>}{children}</>;
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
export const Table = ({ head, children }: { head: string[]; children: ReactNode }) => <div className="table"><table><thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
