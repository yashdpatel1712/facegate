// Same logic as edge/rules.py - change both together.
export function decide(p: any, now = new Date(), tz = process.env.APP_TZ || 'Asia/Kolkata') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(now).map(x => [x.type, x.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`, time = `${parts.hour}:${parts.minute}`;
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const no = (reason: string) => ({ allowed: false, reason });
  if (p.status !== 'active') return no(p.status === 'blocked' ? 'blocked' : 'not approved');
  if (!p.consent_at && !p.consent) return no('no consent');
  if (p.valid_until && date > String(p.valid_until).slice(0, 10)) return no('pass expired');
  if (!String(p.days).split(',').includes(String(day))) return no('day not allowed');
  const inside = p.time_from <= p.time_to ? time >= p.time_from && time <= p.time_to : time >= p.time_from || time <= p.time_to;
  return inside ? { allowed: true, reason: 'ok' } : no('outside allowed time');
}
