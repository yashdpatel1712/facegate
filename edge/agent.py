"""FaceGate edge agent, one per gate.
  python agent.py pair 12345678 --server https://your-server
  python agent.py run
  python agent.py sync                 sync once and show what is cached
  python agent.py test --image x.jpg   recognise a photo, no camera, never opens the gate
  python agent.py check                show distance, name and real-or-photo live; never opens the gate, saves nothing
  python agent.py calibrate --distance 1    measure this camera: stand exactly 1 metre away
"""
import argparse, json, os, sys, threading, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent / "relay"))
from faces import FACE_H, FOCAL, Faces, decode, distance, match, reach
from liveness import Liveness
from relay import open_gate
from rules import decide
from store import Store

DEFAULTS = json.loads((HERE / "config.example.json").read_text())
STALE = 72 * 3600      # a blocked person may be missed after this long without a sync
FRAMES, COOLDOWN = 3, 10
LIVE_FRAMES = 10         # the face must look real on average over this many frames in a row
TOO_CLOSE = 0.6          # of the picture's height: closer than this, the edge of a photo or phone could be hidden
TRIES, TRIES_WINDOW, LOCK = 3, 600, 300   # after 3 photo attempts in 10 minutes, no face entry for that person for 5 minutes
UNKNOWN_FRAMES = 10     # a known face often looks unknown for a moment while turning or walking up


def say(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def load_config(d):
    f = d / "config.json"
    c = {**DEFAULTS, **(json.loads(f.read_text()) if f.exists() else {})}
    if c["relay_mode"] not in ("sim", "serial", "http"):
        raise SystemExit("config.json: relay_mode must be sim, serial or http")
    if not 0.5 <= float(c["live_threshold"]) <= 0.95:
        raise SystemExit("config.json: live_threshold must be between 0.5 and 0.95")
    if not 0.3 <= float(c["threshold"]) <= 0.9:
        raise SystemExit("config.json: threshold must be between 0.3 and 0.9")
    return c


def camera_source(setup, local):
    """What to open for the camera chosen on the website (setup), or for config.json when none was chosen there.
    None means: use no camera."""
    if not setup:
        return local
    kind, src = setup.get("kind"), str(setup.get("source") or "")
    if kind == "webcam" and src.isdigit():
        return int(src)
    # only network addresses, so the server can never make this computer open a local file
    if kind in ("mobile", "cctv") and src.startswith(("http://", "https://", "rtsp://", "rtsps://")):
        return src
    return None


class Api:
    def __init__(self, server, key=""):
        self.server, self.key = server.rstrip("/"), key

    def call(self, path, body=None, raw=False, timeout=10):
        req = urllib.request.Request(self.server + "/api/device" + path, None if body is None else json.dumps(body).encode(),
                                     {"content-type": "application/json", "x-device-key": self.key})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read()
        return data if raw else json.loads(data)


class Decider:
    """Turns camera frames into at most one decision per person per cooldown."""
    def __init__(self, store, threshold, live_threshold=0.7, live_frames=LIVE_FRAMES):
        self.store, self.threshold, self.live_threshold, self.live_frames = store, threshold, live_threshold, live_frames
        self.live, self.fakes, self.locked = [], {}, {}
        self.streak, self.last, self.seen, self.visible = 0, object(), {}, {}
        self.reload()

    def reload(self):
        self.gallery = self.store.gallery()

    def real(self, who, now):
        """True: a real face. None: keep looking. Otherwise the reason to refuse."""
        if self.locked.get(who, 0) > now:
            return "face entry locked after photo attempts"
        if len(self.live) >= self.live_frames and sum(self.live[-self.live_frames:]) / self.live_frames >= self.live_threshold:
            return True
        if len(self.live) < 3 * self.live_frames:  # a real face gets time to step into better light
            return None
        tries = self.fakes[who] = [t for t in self.fakes.get(who, []) if now - t < TRIES_WINDOW] + [now]
        if len(tries) >= TRIES:
            self.locked[who], self.fakes[who] = now + LOCK, []
        return "photo or video suspected"

    def frame(self, vec, now=None, live=None):
        """Feed one embedding (None when no face) and a function giving its liveness score; without one the face counts
        as a photo. Returns None or (person or None, allowed, reason)."""
        now = time.time() if now is None else now
        if vec is None:
            self.streak, self.last, self.live = 0, object(), []
            return None
        people, ids, mat = self.gallery
        who, _ = match(vec, ids, mat, self.threshold)
        if who != self.last:
            self.live = []  # a real face shown first must not vouch for somebody else's photo
        self.streak = self.streak + 1 if who == self.last else 1
        self.last = who
        # someone let through must leave the view for a while first, otherwise standing still would read as in, out, in
        if who in self.visible:
            if now - self.visible[who] < COOLDOWN:
                self.visible[who] = now
                return None
            del self.visible[who]
        if now - self.seen.get(who, -1e9) < COOLDOWN:
            return None
        if who is not None:
            self.live = (self.live + [live() if live else 0.0])[-3 * self.live_frames:]
        if self.streak < (UNKNOWN_FRAMES if who is None else FRAMES):
            return None
        if self.store.sync_age(now) > STALE:
            self.seen[who] = now
            return people.get(who), False, "device not synced for 72h"
        if who is None:
            self.seen[who] = now
            return None, False, "face not recognised"
        ok, reason = decide(people[who], tz=self.store.get("tz", "Asia/Kolkata"))
        if not ok and people[who].get("inside") and reason in ("outside allowed time", "day not allowed", "pass expired"):
            ok, reason = True, f"leaving, {reason}"  # never keep somebody in because their time is over
        if ok:
            real = self.real(who, now)
            if real is None:
                return None
            if real is not True:
                ok, reason = False, real
        self.seen[who], self.live = now, []
        if ok:
            self.visible[who] = now
        return people[who], ok, reason


class Camera:
    """A webcam number, video file or stream address. Streams are read in the background and only the newest
    frame is used, so a slow computer never falls behind what is happening at the gate."""
    def __init__(self, source):
        import cv2
        self.live = "://" in str(source)
        self.cap = cv2.VideoCapture(source, cv2.CAP_FFMPEG, [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 6000, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 6000]) if self.live else cv2.VideoCapture(source)
        if isinstance(source, int):  # webcams start at a low resolution, which shortens how far a face can be recognised
            for k, v in ((cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG")), (cv2.CAP_PROP_FRAME_WIDTH, 1920), (cv2.CAP_PROP_FRAME_HEIGHT, 1080)):
                self.cap.set(k, v)
        self.ok, self.img, self.new = self.cap.isOpened(), None, threading.Condition()
        if self.live and self.ok:
            threading.Thread(target=self._pull, daemon=True).start()

    def _pull(self):
        while self.ok:
            ok, img = self.cap.read()
            with self.new:
                self.ok, self.img = self.ok and ok, img if ok else None
                self.new.notify()
        self.cap.release()

    def read(self):
        """Next frame, or None when the camera has stopped."""
        if not self.live:
            ok, img = self.cap.read()
            return img if ok else None
        with self.new:
            self.new.wait_for(lambda: self.img is not None or not self.ok, 8)
            img, self.img = self.img, None
            return img

    def close(self):
        self.ok = False
        if not self.live:
            self.cap.release()


def covered(img):
    """True when the picture is nearly black or one flat colour, as with a hand or cap on the lens."""
    small = img[::16, ::16].mean(axis=2)
    return small.mean() < 12 or small.std() < 8


class Agent:
    def __init__(self, d, cfg):
        self.cfg, self.store = cfg, Store(str(d / "cache.db"))
        f = d / "device.key"
        if not f.exists():
            raise SystemExit("Not paired yet. Run: python agent.py pair CODE --server URL")
        k = json.loads(f.read_text())
        self.api, self.relay_lock, self.stop, self.changed = Api(k["server"], k["key"]), threading.Lock(), threading.Event(), threading.Event()
        self.camera_state, self.camera_reach, self.told = None, None, None  # what the camera is doing, and what the server was last told
        # a photo of an approved person can fool the camera, so real hardware needs explicit acceptance
        self.face_opens = bool(cfg["auto_open"]) and (cfg["relay_mode"] == "sim" or cfg["accept_no_liveness_risk"] is True)
        if cfg["auto_open"] and not self.face_opens:
            say("auto_open ignored: the photo check is not proven at this gate yet, and accept_no_liveness_risk is not true")

    def relay(self):
        with self.relay_lock:
            open_gate(self.cfg["relay_mode"], self.cfg["relay_target"], self.cfg["open_seconds"])

    def sync(self, faces):
        r = self.api.call("/sync")
        for k in ("camera", "paused", "distance"):  # kept in the cache, so a restart without internet still uses them
            if k in r:
                v = json.dumps(r[k])
                if v != self.store.get(k):
                    self.told = None  # the server forgets the camera state when the setting changes
                self.store.set(k, v)
        have, new = self.store.known_photos(), {}
        for p in r["persons"]:
            for f in p["photos"]:
                if f in have:
                    continue
                try:
                    img = decode(self.api.call(f"/photo/{f}", raw=True))
                except urllib.error.HTTPError as e:
                    if e.code == 404:  # deleted since the list was made
                        continue
                    raise
                vec = None if img is None else faces.enrol(img)
                if vec is None:
                    say(f"photo {f} of {p['name']}: no usable face, take another one")
                new[f] = (p["id"], vec)
        # a paused gate is sent nobody; its known people come back with the first sync after it is resumed
        self.store.apply_sync(r["tz"], r["persons"], new)
        state = "organisation is not approved or is suspended, so nobody is recognised" if r.get("active") is False else "this gate is paused" if r.get("paused") else f"{len(r['persons'])} people known at this gate"
        if state != getattr(self, "state", None):
            say(state)
            self.state = state
        self.changed.set()
        return r

    def send_logs(self):
        while logs := self.store.pending_logs():
            self.api.call("/logs", {"logs": logs})
            self.store.drop_logs([l["uid"] for l in logs])

    def wanted(self):
        """The camera to use now, or None when the gate is paused or has no camera."""
        if json.loads(self.store.get("paused", "false")):
            return None
        return camera_source(json.loads(self.store.get("camera", "null")), self.cfg["camera"])

    def focal(self, source):
        """What `calibrate` measured for this camera, or the usual value."""
        c = json.loads(self.store.get("calibration", "null"))
        return c["focal"] if c and c["source"] == str(source) else FOCAL

    def limit(self):
        """How far away, in metres, a person may be. Set on the website."""
        return (json.loads(self.store.get("distance", "null")) or 150) / 100

    def near(self, faces, img, source):
        """(face, metres, why it is not used or None) for the largest face, or None when there is no face."""
        found = faces.detect(img)
        if not found:
            return None
        f = found[0]
        d = distance(f, img.shape, self.focal(source))
        why = ("too close, step back" if f[3] > TOO_CLOSE * img.shape[0] else "too far away" if d > self.limit() else
               "too small for this camera, come closer" if min(f[2], f[3]) < faces.min_face else None)
        return f, d, why

    def report(self):
        s = (self.camera_state, self.camera_reach)
        if s[0] and s != self.told:
            self.api.call("/camera", {"state": s[0], "reach": s[1]}, timeout=5)
            self.told = s

    def commands(self):
        if self.api.call("/commands", timeout=5)["open"]:
            say("manual open")
            self.relay()

    def every(self, seconds, what, *fns):
        bad = False
        while not self.stop.is_set():
            try:
                for f in fns:
                    f()
                if bad:
                    say(what, "working again")
                bad = False
            except Exception as e:  # keep the gate alive whatever the network or relay does
                if not bad:
                    say(what, "failed, retrying:", e)
                bad = True
            self.stop.wait(seconds)

    def handle(self, out):
        person, ok, reason = out
        if ok and self.face_opens:
            try:
                self.relay()
            except Exception as e:
                ok, reason = False, f"relay failed: {e}"
        elif ok:
            reason = "recognised, but automatic opening is off"
        self.store.add_log(person["id"] if person else None, ok, reason[:120])
        way = {"in": "ENTRY", "out": "EXIT"}[self.store.flip(person["id"])] if ok else ""
        self.changed.set()
        say(person["name"] if person else "unknown", "allowed" if ok else "denied", way, reason)

    def run(self):
        sync_faces, cam_faces, liveness = Faces(), Faces(self.cfg["min_face"]), Liveness()  # OpenCV nets are not shared between threads
        for s, n, f in [(30, "sync", (lambda: self.sync(sync_faces),)), (1, "commands", (self.commands,)), (5, "logs", (self.send_logs,)), (2, "camera status", (self.report,))]:
            threading.Thread(target=self.every, args=(s, n, *f), daemon=True).start()
        decider, cam = Decider(self.store, self.cfg["threshold"], self.cfg["live_threshold"]), None
        told_close = 0
        clear_at, blocked, source = time.time(), False, None
        say("running, face opening is", "ON" if self.face_opens else "OFF")
        try:
            while not self.stop.is_set():
                want = self.wanted()
                if cam is not None and want != source:
                    say("camera setting changed")
                    cam.close()
                    cam = None
                if want is None:
                    if self.camera_state != "off":
                        self.camera_state = "off"
                        say("camera is off: the gate is paused or its camera was removed")
                    decider.frame(None)
                    self.stop.wait(1)
                    continue
                if cam is None:
                    cam, source = Camera(want), want
                    if not cam.ok:
                        cam.close()
                        cam = None
                        self.camera_state = "missing"
                        say("camera not available, retrying")
                        self.stop.wait(5)
                        continue
                    say("camera connected")
                    clear_at, blocked, self.camera_state = time.time(), False, "ok"
                img = cam.read()
                if img is None:
                    say("camera stopped, reconnecting")
                    self.camera_state = "missing"
                    cam.close()
                    cam = None
                    self.stop.wait(1)
                    continue
                if not covered(img):
                    clear_at = time.time()
                if (time.time() - clear_at > 3) != blocked:
                    blocked = not blocked
                    self.camera_state = "covered" if blocked else "ok"
                    say("camera is covered or too dark, nobody can be recognised" if blocked else "camera view is clear again")
                if self.changed.is_set():
                    self.changed.clear()
                    decider.reload()
                self.camera_reach = round(reach(img.shape, cam_faces.min_face, self.focal(source)) * 100)
                seen = self.near(cam_faces, img, source)
                if seen and seen[2] and "close" in seen[2] and time.time() - told_close > 10:
                    told_close = time.time()
                    say("a face is not used:", seen[2])
                face = seen[0] if seen and not seen[2] else None
                if out := decider.frame(None if face is None else cam_faces.embed(img, face), live=lambda: liveness.score(img, face)):
                    self.handle(out)
        except KeyboardInterrupt:
            pass
        finally:
            self.stop.set()


    def open_camera(self):
        source = self.wanted()
        if source is None:
            raise SystemExit("This gate is paused or has no camera.")
        cam = Camera(source)
        if not cam.ok:
            raise SystemExit("The camera did not open. Stop `agent.py run` first if it is running.")
        return cam, source

    def check(self, seconds):
        """Shows what the camera makes of whoever stands there. Opens nothing, logs nothing."""
        faces, liveness, (cam, source) = Faces(self.cfg["min_face"]), Liveness(), self.open_camera()
        people, ids, mat = self.store.gallery()
        say(f"limit {self.limit():.1f} m, photo check passes at {self.cfg['live_threshold']}. Ctrl+C stops.")
        end, shown, scores = time.time() + seconds, 0, []
        try:
            while time.time() < end:
                img = cam.read()
                if img is None:
                    return say("camera stopped")
                seen = self.near(faces, img, source)
                scores = (scores + [liveness.score(img, seen[0])])[-LIVE_FRAMES:] if seen else []
                if time.time() - shown < 1:
                    continue
                shown = time.time()
                if not seen:
                    say("no face")
                    continue
                f, d, why = seen
                who, score = match(faces.embed(img, f), ids, mat, self.cfg["threshold"])
                live = sum(scores) / len(scores)
                say(f"{d:.1f} m | {people[who]['name'] if who else 'unknown'} {score:.2f} | {'REAL' if live >= self.cfg['live_threshold'] else 'PHOTO OR VIDEO'} {live:.2f}" + (f" | {why}" if why else ""))
        except KeyboardInterrupt:
            pass
        finally:
            cam.close()

    def calibrate(self, metres):
        faces, (cam, source), ratios = Faces(40), self.open_camera(), []
        say(f"Stand exactly {metres} m from the camera and look at it. Starting in 5 seconds.")
        end = time.time() + 5
        while time.time() < end + 15 and len(ratios) < 30:
            img = cam.read()
            if img is None:
                break
            found = faces.detect(img) if time.time() > end else []
            if len(found) == 1:
                ratios.append(float(found[0][3]) / max(img.shape[:2]))
        cam.close()
        if len(ratios) < 30:
            raise SystemExit("Could not see exactly one face for long enough. Nothing was changed; try again in better light.")
        focal = sorted(ratios)[15] * metres / FACE_H
        if not 0.3 <= focal <= 4:
            raise SystemExit("That does not look right, so nothing was changed. Check the distance and try again.")
        self.store.set("calibration", json.dumps({"source": str(source), "focal": focal}))
        say("Camera measured and saved. Distances are now right for this camera.")


def pair(d, code, server):
    u = urllib.parse.urlparse(server)
    if u.scheme not in ("http", "https"):
        raise SystemExit("--server must start with http:// or https://")
    if u.scheme == "http" and u.hostname not in ("localhost", "127.0.0.1"):
        say("warning: http sends the device key and photos unencrypted. Use https outside testing.")
    try:
        key = Api(server).call("/pair", {"code": code})["key"]
    except urllib.error.HTTPError as e:
        raise SystemExit(json.loads(e.read()).get("error", str(e)))
    f = d / "device.key"
    f.unlink(missing_ok=True)
    (d / "cache.db").unlink(missing_ok=True)  # may belong to another gate or organisation
    with os.fdopen(os.open(f, os.O_CREAT | os.O_WRONLY | os.O_EXCL, 0o600), "w") as out:
        json.dump({"server": server, "key": key}, out)
    say("paired")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--data", type=Path, default=HERE / "data", help="folder for the key, cache and config.json")
    s = p.add_subparsers(dest="cmd", required=True)
    a = s.add_parser("pair"); a.add_argument("code"); a.add_argument("--server", required=True)
    s.add_parser("run"); s.add_parser("sync")
    a = s.add_parser("check"); a.add_argument("--seconds", type=float, default=300)
    a = s.add_parser("calibrate"); a.add_argument("--distance", type=float, required=True)
    a = s.add_parser("test"); a.add_argument("--image", required=True)
    o = p.parse_args()
    o.data.mkdir(mode=0o700, parents=True, exist_ok=True)
    if o.cmd == "pair":
        return pair(o.data, o.code, o.server)
    cfg = load_config(o.data)
    agent = Agent(o.data, cfg)
    if o.cmd == "run":
        return agent.run()
    if o.cmd == "check":
        return agent.check(o.seconds)
    if o.cmd == "calibrate":
        if not 0.5 <= o.distance <= 3:
            raise SystemExit("--distance must be between 0.5 and 3 metres")
        return agent.calibrate(o.distance)
    if o.cmd == "sync":
        r = agent.sync(Faces())
        return say(f"{len(r['persons'])} people, {len(agent.store.gallery()[1])} usable photos")
    import cv2
    img = cv2.imread(o.image)
    if img is None:
        raise SystemExit("cannot read that image")
    vec = Faces(cfg["min_face"]).largest(img)
    if vec is None:
        return print("no face found, or it is too small")
    people, ids, mat = agent.store.gallery()
    who, score = match(vec, ids, mat, cfg["threshold"])
    if who is None:
        return print(f"unknown face (best score {score:.2f})")
    ok, reason = decide(people[who], tz=agent.store.get("tz", "Asia/Kolkata"))
    print(f"{people[who]['name']} (score {score:.2f}): {'allowed' if ok else 'denied'}, {reason}")


if __name__ == "__main__":
    main()
