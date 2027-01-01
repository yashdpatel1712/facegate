"""python -m unittest -v   (no camera, server or hardware needed)"""
import json, stat, tempfile, unittest, os, time
from datetime import datetime
from pathlib import Path
from unittest import mock
import numpy as np
import agent
from agent import Agent, Decider, COOLDOWN, DEFAULTS, STALE
from rules import decide
from store import Store

HERE = Path(__file__).parent
unit = lambda i: np.eye(128, dtype=np.float32)[i]
person = lambda i, **k: {"id": i, "name": f"P{i}", "status": "active", "consent": 1, "days": "0,1,2,3,4,5,6", "time_from": "00:00", "time_to": "23:59", "valid_until": None, "photos": [i * 10], **k}


def filled(*people):
    s = Store(":memory:")
    s.apply_sync("Asia/Kolkata", list(people), {p["id"] * 10: (p["id"], unit(p["id"])) for p in people})
    return s


class Rules(unittest.TestCase):
    def test_same_answers_as_the_api(self):
        c = json.loads((HERE.parent / "api/rules-cases.json").read_text())
        for x in c["cases"]:
            with self.subTest(x["name"]):
                self.assertEqual(decide({**c["base"], **x["p"]}, datetime.fromisoformat(x["now"].replace("Z", "+00:00")), c["tz"])[1], x["reason"])


class Decisions(unittest.TestCase):
    live = 1.0  # what the photo check says about every frame

    def feed(self, d, vecs, now):
        return [o for i, v in enumerate(vecs) if (o := d.frame(v, now + i * 0.1, live=lambda: self.live))]

    def test_needs_three_frames_in_a_row(self):
        d, t = Decider(filled(person(1), person(2)), 0.4, live_frames=3), time.time()
        self.assertEqual(self.feed(d, [unit(1), unit(1), None, unit(1), unit(2), unit(1), unit(1)], t), [])
        self.assertEqual([o[1:] for o in self.feed(d, [unit(1)], t + 1)], [(True, "ok")])

    def test_cooldown(self):
        d, t = Decider(filled(person(1)), 0.4), time.time()
        self.assertEqual(len(self.feed(d, [unit(1)] * 30, t)), 1)
        self.assertEqual(len(self.feed(d, [None] + [unit(1)] * 30, t + 3 + COOLDOWN)), 1)

    def test_standing_still_is_one_entry(self):
        d, t = Decider(filled(person(1)), 0.4), time.time()
        self.assertEqual(len(self.feed(d, [unit(1)] * 900, t)), 1)           # 90 seconds in view
        self.assertEqual(len(self.feed(d, [None] * 50 + [unit(1)] * 5, t + 90)), 0)  # looked away for 5 seconds
        self.assertEqual(len(self.feed(d, [None] + [unit(1)] * 30, t + 96 + COOLDOWN)), 1)

    def test_may_leave_after_time_is_over_but_not_enter(self):
        late, t = {"valid_until": "2020-01-01"}, time.time()
        self.assertEqual(self.feed(Decider(filled(person(1, **late)), 0.4), [unit(1)] * 10, t)[0][1:], (False, "pass expired"))
        self.assertEqual(self.feed(Decider(filled(person(1, inside=True, **late)), 0.4), [unit(1)] * 10, t)[0][1:], (True, "leaving, pass expired"))
        self.assertFalse(self.feed(Decider(filled(person(1, inside=True, status="blocked")), 0.4), [unit(1)] * 3, t)[0][1])

    def test_unknown_and_blocked(self):
        d, t = Decider(filled(person(1, status="blocked")), 0.4), time.time()
        self.assertEqual(self.feed(d, [unit(50)] * 9, t), [])
        self.assertEqual(self.feed(d, [unit(50)], t + 0.9), [(None, False, "face not recognised")])
        self.assertEqual(self.feed(d, [unit(1)] * 3, t + 1)[0][1:], (False, "blocked"))

    def test_photo_is_refused_then_locked(self):
        d, t, self.live = Decider(filled(person(1)), 0.4), time.time(), 0.3
        for n in range(1, 4):
            r = self.feed(d, [None] + [unit(1)] * 40, t + n * 20)
            self.assertEqual([x[1:] for x in r], [(False, "photo or video suspected")])
        self.live = 1.0  # even a perfect score does not help during the lock
        self.assertEqual(self.feed(d, [None] + [unit(1)] * 20, t + 75)[0][1:], (False, "face entry locked after photo attempts"))
        self.assertEqual(self.feed(d, [None] + [unit(1)] * 20, t + 80 + agent.LOCK)[0][1:], (True, "ok"))

    def test_real_face_cannot_vouch_for_a_photo(self):
        d, t = Decider(filled(person(1), person(2)), 0.4), time.time()
        self.assertEqual(self.feed(d, [unit(2)] * 9, t), []); self.live = 0.1
        self.assertEqual(self.feed(d, [unit(1)] * 20, t + 1), [])

    def test_no_photo_check_means_no_entry(self):
        d, t = Decider(filled(person(1)), 0.4), time.time()
        self.assertEqual([o[1] for i in range(40) if (o := d.frame(unit(1), t + i / 10))], [False])

    def test_leaving_needs_a_real_face_too(self):
        self.live = 0.0
        self.assertFalse(self.feed(Decider(filled(person(1, inside=True, valid_until="2020-01-01")), 0.4), [unit(1)] * 40, time.time())[0][1])

    def test_covered_camera(self):
        flat, busy = np.full((480, 640, 3), 120, np.uint8), np.random.default_rng(1).integers(0, 255, (480, 640, 3), np.uint8)
        self.assertTrue(agent.covered(flat)); self.assertTrue(agent.covered(busy // 30)); self.assertFalse(agent.covered(busy))

    def test_stale_device_refuses(self):
        s = filled(person(1)); d = Decider(s, 0.4)
        self.assertEqual(self.feed(d, [unit(1)] * 3, time.time() + STALE + 60)[0][1:], (False, "device not synced for 72h"))

    def test_never_synced(self):
        self.assertEqual(self.feed(Decider(Store(":memory:"), 0.4), [unit(1)] * 10, time.time())[0][1], False)


class Cache(unittest.TestCase):
    def test_removed_person_is_forgotten(self):
        s = filled(person(1), person(2)); s.apply_sync("Asia/Kolkata", [person(2)], {})
        self.assertEqual(s.gallery()[1], [2]); self.assertEqual(s.known_photos(), {20})

    def test_in_out_and_unsent_logs(self):
        s = filled(person(1)); inside = lambda: s.gallery()[0][1].get("inside")
        self.assertEqual([s.flip(1), s.flip(1), s.flip(1)], ["in", "out", "in"])
        s.add_log(1, True, "ok"); s.apply_sync("Asia/Kolkata", [person(1, inside=False)], {}); self.assertTrue(inside())
        s.drop_logs([l["uid"] for l in s.pending_logs()]); s.apply_sync("Asia/Kolkata", [person(1, inside=False)], {}); self.assertFalse(inside())

    def test_logs_survive_restart_and_file_is_private(self):
        with tempfile.TemporaryDirectory() as d:
            f = os.path.join(d, "cache.db"); Store(f).add_log(1, True, "ok")
            s = Store(f); logs = s.pending_logs(); self.assertEqual(len(logs), 1); self.assertEqual(len(logs[0]["uid"]), 36)
            s.drop_logs([logs[0]["uid"]]); self.assertEqual(s.pending_logs(), []); self.assertEqual(stat.S_IMODE(os.stat(f).st_mode), 0o600)


class Distance(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup)
        (Path(d.name) / "device.key").write_text('{"server":"http://127.0.0.1:1","key":"k"}')
        self.a = Agent(Path(d.name), DEFAULTS)

    def why(self, height, shape=(720, 1280, 3)):
        faces = mock.Mock(min_face=90); faces.detect.return_value = [np.array([10, 10, height * .72, height], np.float32)]
        return self.a.near(faces, np.zeros(shape, np.uint8), 0)

    def test_limit(self):
        self.assertAlmostEqual(self.why(201)[1], 1.0, delta=0.01); self.assertIsNone(self.why(201)[2]); self.assertIsNone(self.why(140)[2])
        self.assertIn("too far", self.why(126)[2]); self.assertIn("too close", self.why(450)[2])
        self.a.store.set("distance", "100"); self.assertIn("too far", self.why(180)[2])
        self.a.store.set("distance", "300"); self.assertIn("too small", self.why(100)[2])
        faces = mock.Mock(min_face=90); faces.detect.return_value = []; self.assertIsNone(self.a.near(faces, np.zeros((9, 9, 3)), 0))

    def test_calibration_is_for_one_camera(self):
        self.a.store.set("calibration", '{"source": "0", "focal": 1.57}'); self.assertAlmostEqual(self.why(201)[1], 2.0, delta=0.02); self.assertEqual(self.a.focal(1), agent.FOCAL)

    def test_calibrate(self):
        faces = mock.Mock(); faces.detect.return_value = [np.array([0, 0, 90, 128], np.float32)]
        cam = mock.Mock(); cam.read.return_value = np.zeros((720, 1280, 3), np.uint8); clock = iter(i * 0.05 for i in range(5000))
        with mock.patch.object(agent, "Faces", lambda *x: faces), mock.patch.object(self.a, "open_camera", lambda: (cam, 0)), mock.patch.object(agent.time, "time", lambda: next(clock)), mock.patch.object(agent, "say"):
            self.a.calibrate(1.0)
        self.assertAlmostEqual(self.a.focal(0), 0.5, delta=0.001)


class Enrol(unittest.TestCase):
    def test_looks_again_less_strictly_and_back(self):
        from faces import ENROL_SURE, Faces, SURE
        f = Faces(); seen = []
        f.largest = lambda img, m: seen.append(f.det.getScoreThreshold()) or ("v" if len(seen) == 2 else None)
        self.assertEqual(f.enrol(None), "v"); self.assertEqual([round(x, 2) for x in seen], [SURE, ENROL_SURE]); self.assertAlmostEqual(f.det.getScoreThreshold(), SURE, places=5)
        self.assertIsNone(f.enrol(None)); self.assertEqual(len(seen), 4)


class PhotoCheck(unittest.TestCase):
    def test_models_load_and_crop_stays_inside(self):
        from liveness import Liveness, crop
        img = np.random.default_rng(1).integers(0, 255, (480, 640, 3), np.uint8); net = Liveness()
        for box in ((300, 200, 80, 110), (0, 0, 80, 110), (600, 420, 80, 110), (-20, -20, 90, 120), (100, 5, 330, 470)):
            self.assertEqual(crop(img, box, 4.0).shape, (80, 80, 3)); self.assertTrue(0 <= net.score(img, np.array(box, np.float32)) <= 1)


class CameraChoice(unittest.TestCase):
    def test_source(self):
        f = agent.camera_source
        self.assertEqual(f(None, 3), 3); self.assertEqual(f({"kind": "webcam", "source": "1"}, 3), 1)
        self.assertEqual(f({"kind": "cctv", "source": "rtsp://10.0.0.2/a"}, 3), "rtsp://10.0.0.2/a")
        for bad in ({"kind": "none", "source": None}, {"kind": "cctv", "source": "/etc/passwd"}, {"kind": "mobile", "source": "file:///etc/passwd"}, {"kind": "depth", "source": "x"}):
            self.assertIsNone(f(bad, 3), bad)


class Website(unittest.TestCase):
    """The gate follows the camera and pause settings made on the website."""
    def setUp(self):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup); self.dir = Path(d.name)
        (self.dir / "device.key").write_text('{"server":"http://127.0.0.1:1","key":"k"}')
        self.a, self.reply, self.sent = Agent(self.dir, {**DEFAULTS, "camera": 7}), {"tz": "Asia/Kolkata", "persons": []}, []
        self.a.api.call = lambda path, body=None, **k: self.sent.append(body) if path == "/camera" else self.reply

    def sync(self, **k):
        self.reply = {"tz": "Asia/Kolkata", "persons": [], **k}; self.a.sync(None); return self.a.wanted()

    def test_follows_settings(self):
        self.assertEqual(self.a.wanted(), 7)
        self.assertEqual(self.sync(paused=False, camera=None), 7)
        self.assertEqual(self.sync(paused=False, camera={"kind": "webcam", "source": "2"}), 2)
        self.assertIsNone(self.sync(paused=True, camera={"kind": "webcam", "source": "2"}))
        self.assertIsNone(self.sync(active=False))  # a suspended organisation does not change the setting
        self.assertIsNone(Agent(self.dir, self.a.cfg).wanted(), "still paused after a restart without internet")
        self.assertEqual(self.sync(paused=False, camera={"kind": "webcam", "source": "2"}), 2)
        self.assertIsNone(self.sync(paused=False, camera={"kind": "none", "source": None}))

    def test_reports_state_once_and_again_after_a_change(self):
        self.a.report(); self.a.camera_state = "ok"; self.a.report(); self.a.report()
        self.assertEqual(self.sent, [{"state": "ok", "reach": None}])
        self.sync(paused=False, camera={"kind": "webcam", "source": "2"}); self.a.report()
        self.assertEqual(len(self.sent), 2)

    def test_run_switches_camera_and_stops_when_paused(self):
        opened, a = [], self.a
        frame = np.random.default_rng(1).integers(0, 255, (64, 64, 3), np.uint8)
        class Cam:
            def __init__(s, src): s.ok = True; opened.append(src)
            def read(s): time.sleep(0.01); return frame
            def close(s): opened.append("closed")
        faces = mock.Mock(); faces.detect.return_value = []; faces.min_face = 90
        def until(f):
            end = time.time() + 5
            while not f() and time.time() < end: time.sleep(0.02)
            self.assertTrue(f(), opened)
        with mock.patch.object(agent, "Camera", Cam), mock.patch.object(agent, "Faces", lambda *x: faces), mock.patch.object(agent, "Liveness"), mock.patch.object(a, "every"):
            t = agent.threading.Thread(target=a.run, daemon=True); t.start()
            until(lambda: opened == [7] and a.camera_state == "ok")
            self.sync(paused=False, camera={"kind": "webcam", "source": "2"}); until(lambda: opened == [7, "closed", 2])
            self.sync(paused=True, camera={"kind": "webcam", "source": "2"}); until(lambda: opened[-1] == "closed" and a.camera_state == "off")
            self.sync(paused=False, camera={"kind": "webcam", "source": "2"}); until(lambda: opened[-1] == 2 and a.camera_state == "ok")
            a.stop.set(); t.join(3)


class Safety(unittest.TestCase):
    def make(self, **cfg):
        d = tempfile.TemporaryDirectory(); self.addCleanup(d.cleanup)
        (Path(d.name) / "device.key").write_text('{"server":"http://127.0.0.1:1","key":"k"}')
        return Agent(Path(d.name), {**DEFAULTS, **cfg})

    def opened(self, a, out=(person(1), True, "ok")):
        with mock.patch.object(agent, "open_gate") as g:
            a.handle(out); return g.called

    def test_face_never_fires_real_relay_without_acceptance(self):
        self.assertFalse(self.opened(self.make()))
        for mode in ("serial", "http"):
            self.assertFalse(self.opened(self.make(auto_open=True, relay_mode=mode)))
            self.assertFalse(self.opened(self.make(auto_open=True, relay_mode=mode, accept_no_liveness_risk="yes")))
            self.assertTrue(self.opened(self.make(auto_open=True, relay_mode=mode, accept_no_liveness_risk=True)))
        self.assertTrue(self.opened(self.make(auto_open=True)))

    def test_denied_never_opens(self):
        self.assertFalse(self.opened(self.make(auto_open=True), (person(1), False, "blocked")))

    def test_relay_failure_is_logged_as_denied(self):
        a = self.make(auto_open=True)
        with mock.patch.object(agent, "open_gate", side_effect=OSError("no port")):
            a.handle((person(1), True, "ok"))
        self.assertEqual(a.store.pending_logs()[0]["result"], "denied")

    def test_logs_are_kept_when_server_is_down(self):
        a = self.make(); a.store.add_log(1, True, "ok")
        with self.assertRaises(Exception):
            a.send_logs()
        self.assertEqual(len(a.store.pending_logs()), 1)


if __name__ == "__main__":
    unittest.main()
