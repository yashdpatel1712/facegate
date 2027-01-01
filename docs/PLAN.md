# Plan

## Roles
| Role | Access |
|---|---|
| super | everything: add/edit/suspend/delete orgs, all users, open any org or user dashboard (recorded) |
| team | FaceGate staff: gates and cameras of every org, setup guide; no people, photos or logs |
| org_admin | everything inside own org, except that gates and cameras are view only |
| manager | own site: people, guards, members, logs; gates view only |
| guard | own site: last 24h logs, manual open with reason |
| member | own helpers: request, history |

## Screens (web/)
- Public: login, organisation signup.
- super and team: gates and cameras (add, camera type, pause, pair, rename, delete). super: team logins.
- super: overview, organisations (approve, suspend, plan, use dashboard, edit, delete); all users.
- org_admin / manager: overview; people (add, consent, photos by guided camera (front, right, left) or upload, days/time/expiry, approve, block, delete);
  sites and gates (online and camera status, manual open); users; entry logs + CSV; demo gate; activity (org_admin).
- guard: live entries (auto refresh), manual open. member: my helpers, request new, history.
- All: change password.

## API (built, tests in api/test.mjs, see api/src/server.ts)
auth, device (pair, sync, photo, commands, logs), me, super, overview, support, sites, gates, demo/recognize, people, users, logs.
Super admin works inside an org by sending header X-Tenant: <id>, and sees it as one user with X-As-User: <id>.

## Taking photos (web/src/capture.ts, pages/FaceCapture.tsx)
Front, then right, then left. Each pose must be held for 2 seconds (front within 10 degrees, sides 32 to 40 as measured, about 45 to 53 in reality), one face, centred, close enough, good light, eyes open; then the photo is taken by itself.
Runs in the browser with MediaPipe Face Landmarker, served from this server; no picture is sent anywhere else. Keep @mediapipe/tasks-vision at 0.10.21: 1.5.0 sends usage reports to Google.
The server cannot verify the angle; it keeps one photo per angle. Upload stays for now; the owner wants it removed later.

## Edge agent (edge/)
1. `pair <code>` stores the device key (file readable by owner only).
2. Every ~30s: /api/device/sync, download photos, build SFace embeddings in memory, cache embeddings only.
3. Every ~1s: /api/device/commands, open relay when open=true.
4. Camera loop: largest face, within the distance set on the website (1 to 3 m, default 1.5), not too close, minimum size, cosine threshold ~0.40 (tune on site), same person in 3 frames, 10s cooldown.
   Photo check: two MiniFASNet models; the average of 10 frames in a row of the same person must reach live_threshold (0.7), within 30 frames. 3 refusals in 10 minutes lock that person's face entry for 5 minutes.
   Distance comes from the face height; `calibrate` measures the camera. `check` shows distance, name and score live.
5. Apply rules locally, queue logs with a uuid, post to /api/device/logs, retry when offline.
6. Stop face opening if not synced for 72h (blocked people would be missed).
7. Camera: chosen per gate on the website (webcam number, phone or CCTV address), stored encrypted, sent with sync; config.json `camera` is used only when none was chosen there.
   A paused gate gets no people and turns its camera off. The agent reports ok, missing, covered or off. IR / 3D types are shown but refused until built.
   Config: relay mode/target, auto_open (default off; real relays also need accept_no_liveness_risk).
8. `test --image x.jpg` mode for checking without a camera.

## Test before a real lock (per gate)
With `agent.py check`, at the real gate, by day and by night: 20 different people, each standing as they normally would; then printed photos, a phone showing a photo,
and a phone or tablet showing a video, 30 tries each, at several distances. Go on only when no photo or video reads REAL for the 10 frames and at least 19 of 20 people do.
If any gets through, add a second step (head turn on request, PIN or card) or an IR / 3D camera.

## In and out
The API marks each recognised, allowed entry "in" or "out" by alternating per person (across all gates). After 16h without leaving it starts again at "in".
Someone inside may always leave when their time or pass is over, unless blocked. Later: gates fixed to in-only or out-only.

## Hardware (per gate)
2 IP cameras, mini PC or Jetson, ESP32 relay (or LAN relay), EM lock or barrier controller, PoE switch, UPS,
exit button, emergency release, tablet, RFID/PIN backup. Relay COM+NO to a motor "open" input; COM+NC for an EM lock.
Electrician for mains wiring.

## Features for later
Head-turn challenge and IR / 3D cameras against better fakes, WhatsApp/push alerts, visitor QR/OTP pass, attendance report, Razorpay billing,
2FA, forgot password by email, invite links, vehicle number plate / RFID, panic/fire mode, blacklist alert,
multi-language UI, data auto-delete after expiry.
