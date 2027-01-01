# FaceGate
Face-recognition gate access for societies, offices and hospitals. One server handles many organisations; each gate has a computer with a camera.

**Contents:** [Install](#1-install) · [Start every day](#2-start-every-day) · [First gate and person](#3-first-gate-and-person) · [Cameras](#4-cameras) · [Gate computer](#5-gate-computer) · [Demo data](#6-demo-data) · [Problems](#7-problems) · [Tests](#8-tests) · [Going live](#9-going-live) · [GitHub](#10-github)

| Folder | What it is |
|---|---|
| `api/` | Server: Node, TypeScript, MySQL |
| `web/` | Website: React. The server serves it, nothing else to start |
| `edge/` | Gate program: Python, OpenCV. Finds and recognises faces |
| `relay/`, `firmware/` | Opens the real gate (ESP32). Not yet tried on hardware |
| `docs/` | Plan and task list |

## 1. Install
Needs Linux, **Node 22+**, **MySQL 8** and **Python 3.10+**. On Ubuntu, MySQL and Python come from:

    sudo apt install mysql-server python3-venv

Then:

    git clone <address of this repository> facegate
    cd facegate
    ./setup.sh

`setup.sh` creates `api/.env` with new random keys, the database, the super admin and the website. It asks for the password you use to log in to the **computer**.
At the end it prints the super admin's email and first password: note them, and change the password after logging in. Running it again is safe.

Gate program, on the computer with the camera:

    cd edge
    python3 -m venv .venv
    .venv/bin/pip install -r requirements.txt

## 2. Start every day
Two terminals, both stay open. Ctrl+C stops them.

    ./start.sh                                  # 1. website: http://localhost:4000
    cd edge && .venv/bin/python agent.py run    # 2. camera, once the gate is paired (step 3)

After downloading a newer version: `git pull`, `./setup.sh`, then start both again.

## 3. First gate and person
Who can do what:

| | Gates and cameras | People and photos | Open a gate by hand |
|---|---|---|---|
| Super admin | change | all organisations | yes |
| FaceGate team | change | no | no |
| Organisation admin, manager | see only | own organisation or site | yes |
| Guard | see only | no | yes |

1. **Super admin:** Organisations > **Add organisation**. This also makes its admin login.
2. **Organisation admin:** Sites and gates > **Add site**.
3. **Super admin or team:** Gates and cameras > **Add gate**, then **Camera** (see step 4), then **Pair device**. Run the command it shows, inside `edge/`:

       .venv/bin/python agent.py pair CODE --server http://localhost:4000

   The code works once, for 10 minutes. Then start `agent.py run`.
4. **Organisation admin:** People > **Add person**, at the same site as the gate. Open **Manage**:
   1. Ask the person, then record their **consent**. Photos are not possible before that.
   2. **Take photos**: front, right, left. Hold each pose until the ring has been green for 2 seconds; the photo is taken by itself. Stop `agent.py run` first if it uses the same camera.
   3. **Approve**.
5. Within 30 seconds the gate knows the person. Entries appear under Entry logs and on the guard's Live gate page.

FaceGate's own staff get a login on the super admin's **Team** page.

## 4. Cameras
Gates and cameras > **Camera** > Normal camera. The gate changes over by itself within about 30 seconds.

| Camera | What to enter |
|---|---|
| Laptop or USB webcam | A number: 0 is the built-in camera. For a USB camera run `ls /dev/video*` before and after plugging it in; often it is 2 |
| Android phone | Install the app **IP Webcam**, set a login in it, press Start server. Enter `name:password@192.168.1.5:8080` |
| CCTV / IP camera or DVR | Switch on **RTSP** in the camera, then enter its RTSP address |

Usual RTSP addresses; they differ by model, so try them in VLC first (Media > Open Network Stream). Write `@` inside a password as `%40`.

| Make | Address |
|---|---|
| Hikvision | `rtsp://user:password@IP:554/Streaming/Channels/101` |
| CP Plus, Dahua | `rtsp://user:password@IP:554/cam/realmonitor?channel=1&subtype=0` |
| TP-Link Tapo | `rtsp://user:password@IP:554/stream1` |

- The camera's IP is in its app (Device Info or Network) or in the router's list of devices. Camera and gate computer must be on the same network.
- Cameras without RTSP, such as many battery and Xiaomi models, cannot be used directly.
- **Distance:** 1.5 m suits most gates. Mount the camera at face height, out of direct sun.
- IR and 3D cameras are shown but not supported yet.

## 5. Gate computer
Run these inside `edge/`. All but `run` need the camera or the gate program to be free: stop `run` first.

    .venv/bin/python agent.py calibrate --distance 1    # once per camera: stand exactly 1 m away
    .venv/bin/python agent.py check                     # live distance, name, and REAL or PHOTO; opens nothing
    .venv/bin/python agent.py sync                      # fetch people now and show how many photos are usable
    .venv/bin/python agent.py test --image photo.jpg    # try one picture
    .venv/bin/python agent.py run                       # normal use

- **One folder, one gate.** For a second gate on the same computer give it its own folder in every command: `agent.py --data data/gate2 pair ...`, then `agent.py --data data/gate2 run`.
- **Gate on another computer:** set `HOST=0.0.0.0` in the server's `api/.env`, restart it, and pair with `--server http://SERVER-IP:4000`. Use HTTPS outside testing.
- **Settings:** copy `edge/config.example.json` to `edge/data/config.json`. `relay_mode` is `sim`, `serial` or `http` (`http` needs the RELAY_TOKEN environment variable).

**Faces do not open a gate by default.** `auto_open: true` opens the simulated one. A real relay also needs `accept_no_liveness_risk: true`, the site owner's decision:
printed photos and phone videos are refused by an AI check, but it is not perfect and not yet proven at a real gate. Do the test in [docs/PLAN.md](docs/PLAN.md) first.
The exit button and emergency release must work without this software.

## 6. Demo data
With the server running:

    cd api && npm run demo

It adds made-up organisations and plays their gates until Ctrl+C. It works only while `DEMO_MODE=1`. Logins: `society@demo.test`, `hospital@demo.test`, `office@demo.test`, password `Demo@12345`.
Delete them on the Organisations page before real use.

`./demo.sh` shows the same without a MySQL password, in a **temporary** database that a restart erases. `npm run demo` needs Node 22: run `. ./node-env.sh` first if your usual Node is older.

## 7. Problems
| What you see | What to do |
|---|---|
| "Server error" when logging in | The database cannot be reached. Run `./setup.sh` again; it keeps `.env` and the data |
| Forgot the super admin's first password | It is `SUPER_PASSWORD` in `api/.env`, unless it was changed on the website |
| "The camera is busy" | Close video calls and other tabs, stop `agent.py run`, press Try again |
| "Face detection did not start" | Restart `./start.sh`, then press Ctrl+Shift+R in the browser |
| `agent.py`: "Not paired yet" or "Unknown device" | Press Pair device (or Pair again) and run the new command |
| "Wrong or expired pairing code" | Get a new code; it lasts 10 minutes |
| "camera not available" | Wrong number or address, or the camera is used by another program |
| "face not recognised" | Is the person approved, at the same site, with all three photos? More light helps |
| "photo or video suspected" for a real person | More light on the face. Three times in 10 minutes locks that person's face entry for 5 minutes |
| "no usable face, take another one" | Take that person's photos again |

## 8. Tests
    ./test.sh

Runs the gate, server and browser tests. Needs Google Chrome. It wipes only the separate `*_test` database.

## 9. Going live
1. Put HTTPS in front of the server, then set `COOKIE_SECURE=1`, `TRUST_PROXY=1` and `DEMO_MODE=0` in `api/.env`.
2. Back up three things together: the MySQL database, `api/data/photos` and `api/.env`. **Without `PHOTO_KEY` the photos can never be opened again.**
3. Do the photo and video test in [docs/PLAN.md](docs/PLAN.md) at every gate.

Not done yet: proof of the photo check at a real gate, ESP32 and lock, automatic backups, password reset by email, IR and 3D cameras.

## 10. GitHub
Keep the repository **private**. `.gitignore` already leaves out `api/.env`, photos, face data, device keys and installed packages. Never add them by force.

First time, after creating an **empty** private repository on github.com (no README, no .gitignore):

    git init -b main
    git add .
    git status                 # must not list .env or data/
    git commit -m "FaceGate first version"
    git remote add origin git@github.com:USERNAME/facegate.git
    git push -u origin main

Every time after that:

    git add .
    git commit -m "What changed"
    git push

A clone has no `.env`, people or photos: `./setup.sh` starts it with an empty database. To move an existing installation, also copy the three backups from step 9.

## Licences of included models
YuNet (MIT) and SFace (Apache 2.0) from OpenCV Zoo; MiniFASNet (Apache 2.0) from minivision-ai/Silent-Face-Anti-Spoofing; Face Landmarker (Apache 2.0) from Google MediaPipe.
