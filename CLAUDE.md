# FaceGate: face-recognition gate access SaaS

Multi-tenant (society, office, hospital). Read docs/PLAN.md and docs/TASKS.md before coding.

## Stack
- api/: Node + TypeScript (Express 5), MySQL. Exists.
- web/: React + Vite. Exists; the API serves web/dist.
- edge/: Python, OpenCV YuNet + SFace (models in edge/models), SQLite cache. Exists; tested with a video file, not yet with a live camera.
- relay/, firmware/: relay driver and ESP32 sketch. Exist, not yet tried on hardware.

## Rules that must not be broken
- Every query filters by tenant_id; managers, guards and members are also limited to their site.
- Super admin has full access to every organisation (owner's decision, 2026-12-31). Every visit, change and photo view
  is recorded in that organisation's activity list, and the sign-up and Activity pages say so. Keep both true.
- Only the super admin and FaceGate's own team (role `team`) may add, change, pause, pair or delete gates and cameras (owner's decision, 2027-01-01).
  Organisations just see them; their staff can still open a gate by hand. The team sees no people, photos or logs, and its changes are in the organisation's activity list.
- No face enrolment without recorded consent. Never auto-add faces seen by a camera.
- Photos stay encrypted on disk. Deleting a person deletes their photos.
- The photo/video check (edge/liveness.py) fails closed and has no off switch. It is not yet proven at a real gate: face match must not fire
  a real relay until it has passed the test in docs/PLAN.md there, or the site owner has explicitly accepted the risk. Manual open and simulation are fine.
- Exit button and emergency release must work without the software.
- api/src/rules.ts and edge/rules.py must give the same answers (shared cases: api/rules-cases.json).
- Run ./test.sh after changes. Tests may only touch the *_test database.
- Never commit .env, data/ or embeddings.

## Working style
Reply in the user's Gujarati/Hinglish. One task from docs/TASKS.md at a time, test it, then stop and report.
