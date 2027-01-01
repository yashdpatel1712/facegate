// Decides from face landmarks whether a person holds the pose asked for. No browser code here: tested by capture.test.mjs.
export type Angle = 'front' | 'right' | 'left';
export const ANGLES: Angle[] = ['front', 'right', 'left'];
export const HOLD = 2000; // ms the pose must be right without a break
const BLINK = 250;        // ms a wrong reading is forgiven, so one bad frame does not start the 2 seconds again
const GAP = 600;          // ms without any reading, for example another tab: start again

export type Point = { x: number; y: number; z: number };
/** Degrees, and sizes as a part of the square in the middle of the picture. yaw: minus = turned to their own right, plus = to their own left. */
export type Reading = { faces: number; yaw: number; pitch: number; roll: number; size: number; dx: number; dy: number; eyes: number; light: number };
export type Hint = { text: string; wrongWay?: boolean };

const deg = (a: number) => (a * 180) / Math.PI;
/** Landmarks are for the picture as the camera gives it, not mirrored. */
export function read(faces: Point[][], w: number, h: number, light: number): Reading {
  const r: Reading = { faces: faces.length, yaw: 0, pitch: 0, roll: 0, size: 0, dx: 0, dy: 0, eyes: 0, light };
  if (!faces.length) return r;
  const p = (i: number) => ({ x: faces[0][i].x * w, y: faces[0][i].y * h, z: faces[0][i].z * w }), far = (a: number, b: number) => Math.hypot(p(a).x - p(b).x, p(a).y - p(b).y, p(a).z - p(b).z);
  const right = p(234), left = p(454), top = p(10), chin = p(152), min = Math.min(w, h); // their right cheek is on the left of the picture
  r.yaw = deg(Math.atan2(left.z - right.z, left.x - right.x));
  r.roll = deg(Math.atan2(left.y - right.y, Math.hypot(left.x - right.x, left.z - right.z)));
  r.pitch = deg(Math.atan2(chin.z - top.z, chin.y - top.y));
  r.size = far(10, 152) / min;
  r.dx = ((right.x + left.x) / 2 - w / 2) / min; r.dy = ((top.y + chin.y) / 2 - h / 2) / min;
  r.eyes = Math.max(far(159, 145) / far(33, 133), far(386, 374) / far(263, 362)); // the eye turned away is hard to read
  return r;
}
// How far to turn for a side photo, as read() measures it; the head itself turns about a third more (32 reads as roughly 45).
// Less is nearly a front photo. Further, the gate's recogniser starts to lose the face.
export const TURN = { min: 32, max: 40 };
/** null when everything is right, otherwise what to tell the person. `slack`: degrees forgiven while a pose is already being held. */
export function judge(angle: Angle, r: Reading, slack = 0): Hint | null {
  const say = (text: string, wrongWay = false): Hint => ({ text, wrongWay });
  if (!r.faces) return say('Put your face inside the circle');
  if (r.faces > 1) return say('Only one person, please');
  if (r.size < 0.4) return say('Come closer');
  if (r.size > 0.85) return say('Move back a little');
  if (Math.abs(r.dx) > 0.17 || Math.abs(r.dy) > 0.17) return say('Move to the middle of the circle');
  if (r.light < 50) return say('Too dark. Face a light');
  if (r.light > 225) return say('Too bright. Move out of the strong light');
  if (Math.abs(r.roll) > 15) return say('Keep your head upright');
  if (angle === 'front') { if (Math.abs(r.yaw) > 10) return say('Look straight at the camera'); }
  else {
    const turn = angle === 'right' ? -r.yaw : r.yaw; // degrees in the direction asked for
    if (turn < -10) return say(`Other side. Turn to your ${angle}`, true);
    if (turn < TURN.min - slack) return say(turn < 8 ? `Turn your head to your ${angle}` : `Keep turning to your ${angle}`);
    if (turn > TURN.max + slack) return say('Too far. Turn back a little');
  }
  if (Math.abs(r.pitch - 7) > 20) // a level head reads about 7: the chin lies behind the forehead
    return say('Keep your chin level');
  return null;
}
export type Hold = { since: number; good: number; last: number };
export const start: Hold = { since: 0, good: 0, last: 0 };
/** Feed one result. `progress` runs from 0 to 1 while the pose stays right; at 1 the photo may be taken. */
export function hold(s: Hold, ok: boolean, now: number): { state: Hold; progress: number } {
  const alive = s.since > 0 && now - s.last <= GAP && now - s.good <= BLINK;
  const state = ok ? { since: alive ? s.since : now, good: now, last: now } : alive ? { ...s, last: now } : start;
  return { state, progress: state.since ? Math.min(1, (state.good - state.since) / HOLD) : 0 };
}
export const EYES_OPEN = 0.14;
