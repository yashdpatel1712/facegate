import { ReactNode, useEffect, useState } from 'react';
import { post } from '../api';
import { Field, Form } from '../ui';

const Frame = ({ title, children }: { title: string; children: ReactNode }) => {
  useEffect(() => { document.title = `${title} · FaceGate`; }, [title]);
  return <div className="public"><section className="gate-art" aria-hidden><div className="post" /><div className="arm" /><div className="post" /><p>Known people walk in.<br />Everyone else meets the guard.</p></section>
    <section className="public-form"><div className="brand"><img src="/icon.svg" alt="" width="28" height="28" />FaceGate</div><h1>{title}</h1>{children}</section></div>;
};
export const Login = ({ onDone }: { onDone: () => void }) => <Frame title="Log in">
  <Form submit="Log in" onSubmit={async v => { await post('/auth/login', v); location.hash = '#/'; onDone(); }}>
    <Field label="Email"><input name="email" type="email" autoComplete="username" required autoFocus /></Field>
    <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
  </Form><p className="alt">New here? <a href="#/signup">Register your organisation</a></p><p className="alt">Forgot your password? Your organisation admin can set a new one.</p></Frame>;
export function Signup() {
  const [done, setDone] = useState(false);
  if (done) return <Frame title="Registration received"><p>We will review your organisation. You can log in as soon as it is approved.</p><p className="alt"><a href="#/">Back to log in</a></p></Frame>;
  return <Frame title="Register your organisation">
    <Form submit="Register" onSubmit={async v => { await post('/auth/signup', v); setDone(true); }}>
      <Field label="Organisation name"><input name="org" maxLength={120} required autoFocus /></Field>
      <Field label="Type"><select name="type"><option value="society">Housing society</option><option value="office">Office</option><option value="hospital">Hospital</option></select></Field>
      <Field label="Your name"><input name="name" maxLength={120} autoComplete="name" required /></Field>
      <Field label="Email"><input name="email" type="email" autoComplete="username" maxLength={190} required /></Field>
      <Field label="Password" hint="10 to 72 characters"><input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={72} required /></Field>
      <p className="hint">The FaceGate super admin can open your organisation, including people and photos. The FaceGate team sets up your gates and cameras. Every visit and change is listed on your Activity page.</p>
    </Form><p className="alt">Already registered? <a href="#/">Log in</a></p></Frame>;
}
