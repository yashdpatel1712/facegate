"""Local cache (people, face embeddings, unsent logs) so the gate keeps working offline. Photos are never written to disk."""
import json, os, sqlite3, threading, time, uuid
from datetime import datetime, timezone
import numpy as np


class Store:
    def __init__(self, path):
        if path != ":memory:":
            os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))
            os.chmod(path, 0o600)
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.executescript("""CREATE TABLE IF NOT EXISTS persons(id INTEGER PRIMARY KEY, data TEXT);
          CREATE TABLE IF NOT EXISTS faces(photo_id INTEGER PRIMARY KEY, person_id INTEGER, vec BLOB);
          CREATE TABLE IF NOT EXISTS logs(uid TEXT PRIMARY KEY, data TEXT);
          CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
          PRAGMA secure_delete=ON;""")

    def get(self, k, default=None):
        with self.lock:
            r = self.db.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
        return r[0] if r else default

    def set(self, k, v):
        with self.lock, self.db:
            self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (k, v))

    def known_photos(self):
        with self.lock:
            return {r[0] for r in self.db.execute("SELECT photo_id FROM faces")}

    def apply_sync(self, tz, persons, new_faces, now=None):
        """Replace the people list in one step. new_faces: {photo_id: (person_id, vector or None)}."""
        keep = {f for p in persons for f in p["photos"]}
        with self.lock, self.db:
            if self.pending_logs(1):  # the server has not heard about the latest entries yet, so trust this gate
                mine = {r[0]: json.loads(r[1]).get("inside") for r in self.db.execute("SELECT id,data FROM persons")}
                persons = [{**p, "inside": mine.get(p["id"], p.get("inside"))} for p in persons]
            self.db.execute("DELETE FROM persons")
            self.db.executemany("INSERT INTO persons VALUES(?,?)", [(p["id"], json.dumps(p)) for p in persons])
            for photo, (person, vec) in new_faces.items():
                self.db.execute("INSERT OR REPLACE INTO faces VALUES(?,?,?)", (photo, person, None if vec is None else np.asarray(vec, np.float32).tobytes()))
            for photo in self.known_photos() - keep:
                self.db.execute("DELETE FROM faces WHERE photo_id=?", (photo,))
            self.db.executemany("INSERT OR REPLACE INTO meta VALUES(?,?)", [("tz", tz), ("last_sync", str(now or time.time()))])

    def gallery(self):
        """(people by id, person id per row, matrix of unit vectors)"""
        with self.lock:
            people = {r[0]: json.loads(r[1]) for r in self.db.execute("SELECT id,data FROM persons")}
            rows = [r for r in self.db.execute("SELECT person_id,vec FROM faces WHERE vec IS NOT NULL") if r[0] in people]
        ids = [r[0] for r in rows]
        mat = np.stack([np.frombuffer(r[1], np.float32) for r in rows]) if rows else np.zeros((0, 128), np.float32)
        return people, ids, mat

    def flip(self, person_id):
        """Record that a person went in or out. Returns "in" or "out"."""
        with self.lock, self.db:
            r = self.db.execute("SELECT data FROM persons WHERE id=?", (person_id,)).fetchone()
            if not r:
                return "in"
            p = json.loads(r[0])
            p["inside"] = not p.get("inside")
            self.db.execute("UPDATE persons SET data=? WHERE id=?", (json.dumps(p), person_id))
            return "in" if p["inside"] else "out"

    def sync_age(self, now=None):
        last = self.get("last_sync")
        return float("inf") if last is None else (now or time.time()) - float(last)

    def add_log(self, person_id, allowed, reason):
        uid = str(uuid.uuid4())
        d = {"uid": uid, "person_id": person_id, "result": "allowed" if allowed else "denied", "reason": reason, "at": datetime.now(timezone.utc).isoformat()}
        with self.lock, self.db:
            self.db.execute("INSERT INTO logs VALUES(?,?)", (uid, json.dumps(d)))

    def pending_logs(self, limit=100):
        with self.lock:
            return [json.loads(r[0]) for r in self.db.execute("SELECT data FROM logs ORDER BY rowid LIMIT ?", (limit,))]

    def drop_logs(self, uids):
        with self.lock, self.db:
            self.db.executemany("DELETE FROM logs WHERE uid=?", [(u,) for u in uids])
