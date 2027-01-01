// node --experimental-strip-types --test capture.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLD, hold, judge, read, start } from './src/capture.ts';
import { face } from './fake-face.mjs';

const look = (o = {}, n = 1, light = 120) => read(Array(n).fill(face(o)), 1280, 720, light), ok = (angle, o) => judge(angle, look(o)) === null, text = (angle, ...a) => judge(angle, look(...a))?.text;
test('measures the turn of the head, with their own left as plus', () => { for (const y of [-40, -25, 0, 25, 40]) assert.ok(Math.abs(look({ yaw: y }).yaw - y) < 1, String(y)); });
test('each step accepts only its own side', () => {
  assert.ok(ok('front', { yaw: 0 }) && ok('front', { yaw: 8 })); assert.ok(!ok('front', { yaw: 25 }) && !ok('front', { yaw: -25 }));
  assert.ok(ok('right', { yaw: -36 })); assert.ok(ok('left', { yaw: 36 }));
  for (const yaw of [0, 12, 30, -12, -60]) assert.ok(!ok('right', { yaw }), `right ${yaw}`); for (const yaw of [0, -12, -30, 12, 60]) assert.ok(!ok('left', { yaw }), `left ${yaw}`);
  assert.equal(judge('right', look({ yaw: 30 })).wrongWay, true); assert.equal(judge('left', look({ yaw: -30 })).wrongWay, true);
});
test('a slight turn is not enough for a side photo', () => {
  for (const y of [15, 20, 25, 30]) { assert.match(text('left', { yaw: y }), /Keep turning/); assert.match(text('right', { yaw: -y }), /Keep turning/); } assert.match(text('left', { yaw: 50 }), /Too far/);
  assert.equal(judge('left', look({ yaw: 31 }), 2), null, 'a small sway while holding is forgiven'); assert.ok(judge('left', look({ yaw: 29 }), 2));
});
test('says what is wrong', () => {
  assert.match(text('front', {}, 0), /inside the circle/); assert.match(text('front', {}, 2), /Only one/); assert.match(text('front', { size: 0.25 }), /closer/); assert.match(text('front', { size: 0.95 }), /back/);
  assert.match(text('front', { dx: 0.3 }), /middle/); assert.match(text('front', {}, 1, 20), /dark/); assert.match(text('front', {}, 1, 240), /bright/); assert.match(text('front', { roll: 25 }), /upright/);
});
const run = list => { let s = start, p = 0, t = 1000; for (const [ok, ms] of list) for (let i = 0; i < ms; i += 50) { t += 50; ({ state: s, progress: p } = hold(s, ok, t)); } return p; };
test('needs 2 seconds without a break', () => {
  assert.ok(run([[true, HOLD - 100]]) < 1); assert.equal(run([[true, HOLD + 100]]), 1);
  assert.ok(run([[true, 1500], [false, 400], [true, 1500]]) < 1); assert.equal(run([[true, 1000], [false, 150], [true, 1000]]), 1); assert.equal(run([[true, 1900], [false, 1000]]), 0);
  const a = hold(start, true, 1000).state; assert.equal(hold(a, true, 9000).progress, 0, 'a frozen tab does not count as holding still');
});
