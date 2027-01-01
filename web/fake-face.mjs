// The few landmarks capture.ts uses, for a head turned by `yaw` degrees in a 1280x720 picture. Used by the tests; no real face.
export function face({ yaw = 0, size = 0.6, dx = 0, dy = 0, roll = 0, eyes = 0.3 } = {}) {
  const W = 1280, H = 720, s = (size * H) / 2, rad = Math.PI / 180, out = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const put = (i, x, y, z) => { const c = Math.cos(yaw * rad), n = Math.sin(yaw * rad), X = x * c - z * n, Z = x * n + z * c, a = roll * rad; out[i] = { x: (W / 2 + dx * H + (X * Math.cos(a) - y * Math.sin(a)) * s) / W, y: (H / 2 + dy * H + (X * Math.sin(a) + y * Math.cos(a)) * s) / H, z: (Z * s) / W }; };
  put(10, 0, -1, 0); put(152, 0, 1, 0); put(234, -0.7, 0, 0); put(454, 0.7, 0, 0);
  for (const [o, i, u, d, x] of [[33, 133, 159, 145, -0.35], [263, 362, 386, 374, 0.35]]) { put(o, x - 0.12, -0.3, 0); put(i, x + 0.12, -0.3, 0); put(u, x, -0.3 - 0.12 * eyes, 0); put(d, x, -0.3 + 0.12 * eyes, 0); }
  return out;
}
