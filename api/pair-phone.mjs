// Demo only: makes sure the demo society has a "Mobile Camera Gate" and prints a pairing code for it. Used by phone-camera.sh.
if (process.env.DEMO_MODE !== '1') { console.error('DEMO_MODE is not 1: pair the gate from the Sites and gates page instead.'); process.exit(1); }
const B = `http://127.0.0.1:${process.env.PORT || 4000}/api`; let cookie = '', org = {};
const call = async (method, path, body) => { const r = await fetch(B + path, { method, headers: { cookie, ...org, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).catch(() => { throw new Error('FaceGate is not running'); });
  const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0]; const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
try {
  await call('POST', '/auth/login', { email: process.env.PHONE_LOGIN || 'society@demo.test', password: 'Demo@12345' });
  const tenant = (await call('GET', '/me')).tenant_id;
  await call('POST', '/auth/login', { email: process.env.SUPER_EMAIL, password: process.env.SUPER_PASSWORD }); org = { 'x-tenant': String(tenant) }; // only FaceGate itself may add and pair gates
  let id = (await call('GET', '/gates')).find(g => g.name === 'Mobile Camera Gate')?.id;
  if (!id) id = (await call('POST', '/gates', { name: 'Mobile Camera Gate', site_id: (await call('GET', '/sites'))[0].id })).id;
  console.log((await call('POST', `/gates/${id}/pair`)).code);
} catch (e) { console.error(`Could not prepare the gate: ${e.message}. Is the demo data added (npm run demo)?`); process.exit(1); }
