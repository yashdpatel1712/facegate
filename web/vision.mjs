// Puts the face angle library next to the website, so the browser loads it from this server and never from the internet.
// Keep version 0.10.21: newer ones (1.5.0 was checked) send usage reports to Google.
import fs from 'node:fs';
const from = new URL('./node_modules/@mediapipe/tasks-vision/', import.meta.url), to = new URL('./public/vision/', import.meta.url);
if (fs.readFileSync(new URL('vision_bundle.mjs', from), 'utf8').includes('odml.pa.googleapis.com')) throw new Error('This version of @mediapipe/tasks-vision reports to Google. Use 0.10.21.');
fs.mkdirSync(to, { recursive: true });
fs.copyFileSync(new URL('vision_bundle.mjs', from), new URL('vision_bundle.mjs', to));
for (const f of fs.readdirSync(new URL('wasm/', from))) fs.copyFileSync(new URL(`wasm/${f}`, from), new URL(f, to));
