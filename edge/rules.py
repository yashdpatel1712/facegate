"""Same logic as api/src/rules.ts - change both together. Shared test cases: api/rules-cases.json"""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo


def decide(p, now=None, tz="Asia/Kolkata"):
    """Return (allowed, reason) for a person record at an aware datetime."""
    t = (now or datetime.now(timezone.utc)).astimezone(ZoneInfo(tz))
    date, time, day = t.strftime("%Y-%m-%d"), t.strftime("%H:%M"), (t.weekday() + 1) % 7  # Sunday = 0
    if p.get("status") != "active":
        return False, "blocked" if p.get("status") == "blocked" else "not approved"
    if not p.get("consent"):
        return False, "no consent"
    if p.get("valid_until") and date > str(p["valid_until"])[:10]:
        return False, "pass expired"
    if str(day) not in str(p.get("days", "")).split(","):
        return False, "day not allowed"
    a, b = p["time_from"], p["time_to"]
    inside = a <= time <= b if a <= b else time >= a or time <= b
    return (True, "ok") if inside else (False, "outside allowed time")
