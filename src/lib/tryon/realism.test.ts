import { test } from "node:test";
import assert from "node:assert/strict";
import { addedRegion, artGrid, headPose, OneEuro, pushPullFill, sceneLight, Sway, warpGrid, warpOptsFor } from "./realism-core.ts";
import type { Mat, P } from "./photo-fit.ts";

/** A level, frontal face: eyes 100 px apart. */
function face(shift = 0, noseShift = 0): P[] {
  const lm: P[] = [];
  const put = (i: number, x: number, y: number) => (lm[i] = { x: x + shift, y });
  put(33, 100, 100);
  put(133, 130, 100);
  put(362, 170, 100);
  put(263, 200, 100);
  put(468, 115, 100);
  put(473, 185, 100);
  put(152, 150, 230);
  put(1, 150 + noseShift, 155);
  put(168, 150, 105);
  put(234, 70, 120);
  put(454, 230, 120);
  put(10, 150, 30);
  put(9, 150, 85);
  put(151, 150, 50);
  return lm;
}

test("One Euro: steadies a still face, keeps up with a fast move", () => {
  const f = new OneEuro();
  let t = 0;
  let maxJitter = 0;
  for (let i = 0; i < 60; i++) {
    t += 1 / 30;
    const noisy = face().map((p) => p && { x: p.x + (Math.random() - 0.5) * 4, y: p.y + (Math.random() - 0.5) * 4 });
    const out = f.points(noisy, t);
    if (i > 20) maxJitter = Math.max(maxJitter, Math.abs(out[33].x - 100));
  }
  assert.ok(maxJitter < 1.4, `still jitter ${maxJitter.toFixed(2)} px (raw ±2)`);
  // A quick 120 px slide over a third of a second: never more than ~25 px behind.
  let lag = 0;
  for (let i = 1; i <= 10; i++) {
    t += 1 / 30;
    const out = f.points(face(i * 12), t);
    lag = Math.max(lag, Math.abs(out[33].x - (100 + i * 12)));
  }
  assert.ok(lag < 26, `lag ${lag.toFixed(1)} px`);
});

test("head pose: frontal is level, a nose off-centre reads as a turn", () => {
  const p0 = headPose(face());
  assert.ok(Math.abs(p0.yaw) < 0.02 && Math.abs(p0.roll) < 0.01, JSON.stringify(p0));
  const right = headPose(face(0, 30));
  const left = headPose(face(0, -30));
  assert.ok(right.yaw > 0.3 && left.yaw < -0.3, `${right.yaw} ${left.yaw}`);
});

test("warp: flat when facing the camera, wraps round the head when turned", () => {
  const m: Mat = [0.5, 0, 0, 0.5, 50, 0];
  const o = warpOptsFor("hat", 200, null);
  const flat = warpGrid(m, 400, 200, headPose(face()), { x: 0, y: 0 }, o);
  const src = artGrid(400, 200, o);
  for (let i = 0; i < src.length; i++) {
    assert.ok(Math.abs(flat[i].x - (src[i].x * 0.5 + 50)) < 0.5 && Math.abs(flat[i].y - src[i].y * 0.5) < 0.5, `${i}`);
  }
  const turned = warpGrid(m, 400, 200, headPose(face(0, 30)), { x: 0, y: 0 }, o);
  const mid = Math.floor(o.cols / 2);
  // Centre moves with the nose; the far edge (left) folds in, the near edge barely moves.
  assert.ok(turned[mid].x - flat[mid].x > 15, `centre ${turned[mid].x - flat[mid].x}`);
  const farFold = turned[0].x - flat[0].x;
  const nearMove = Math.abs(turned[o.cols].x - flat[o.cols].x);
  assert.ok(farFold > nearMove, `${farFold} ${nearMove}`);
});

test("sway: hair lags a moving head, overshoots, then settles", () => {
  const s = new Sway();
  let t = 0;
  s.step({ x: 150, y: 100 }, 150, t);
  t += 1 / 30;
  const off = s.step({ x: 190, y: 100 }, 150, t);
  assert.ok(off.x < -0.1, `lag ${off.x}`);
  let crossed = false;
  for (let i = 0; i < 90; i++) {
    t += 1 / 30;
    const o = s.step({ x: 190, y: 100 }, 150, t);
    if (o.x > 0.005) crossed = true;
  }
  assert.ok(crossed, "overshoot");
  assert.ok(Math.abs(s.off.x) < 0.01, `settled ${s.off.x}`);
});

test("wig hair hangs and swings; the crown stays put", () => {
  const m: Mat = [0.5, 0, 0, 0.5, 50, -20];
  const o = warpOptsFor("wig", 400, 100, 1);
  const pose = headPose(face());
  const still = warpGrid(m, 400, 400, pose, { x: 0, y: 0 }, o);
  const swung = warpGrid(m, 400, 400, pose, { x: 0.2, y: 0 }, o);
  const top = 0;
  const bottom = o.rows * (o.cols + 1);
  assert.ok(Math.abs(swung[top].x - still[top].x) < 1e-6, "crown fixed");
  assert.ok(swung[bottom].x - still[bottom].x > 20, `tips moved ${swung[bottom].x - still[bottom].x}`);
});

test("push-pull fills a hole from its surroundings and keeps known pixels", () => {
  const w = 32;
  const h = 32;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const hole = x > 10 && x < 22 && y > 10 && y < 22;
      if (hole) continue;
      data[i] = x < 16 ? 200 : 40;
      data[i + 1] = 100;
      data[i + 2] = 50;
      data[i + 3] = 255;
    }
  const out = pushPullFill({ data, width: w, height: h });
  const at = (x: number, y: number) => out.data[(y * w + x) * 4];
  assert.equal(at(2, 2), 200);
  assert.equal(at(30, 2), 40);
  assert.ok(at(12, 16) > at(20, 16), `left of the hole takes the left colour ${at(12, 16)} ${at(20, 16)}`);
  assert.equal(out.data[(16 * w + 16) * 4 + 3], 255);
});

test("scene light: exposure, colour cast and side read from the frame", () => {
  const w = 300;
  const h = 260;
  const mk = (fn: (x: number, y: number) => [number, number, number]) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const [r, g, b] = fn(x, y);
        const i = (y * w + x) * 4;
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
        d[i + 3] = 255;
      }
    return { data: d, width: w, height: h };
  };
  const dim = sceneLight(mk(() => [70, 66, 60]), face());
  assert.ok(dim.gain < 0.6 && dim.dim > 0.5, JSON.stringify(dim));
  const warm = sceneLight(mk((x) => (x < 30 ? [250, 215, 170] : [150, 130, 110])), face());
  assert.ok(warm.tint[0] > warm.tint[2], JSON.stringify(warm.tint));
  const lit = sceneLight(mk((x) => (x > 150 ? [200, 180, 160] : [90, 80, 70])), face());
  assert.ok(lit.side > 0.4, `side ${lit.side}`);
});

test("added region: keeps the new hat, ignores changes away from the head", () => {
  const w = 300;
  const h = 300;
  const before = { data: new Uint8ClampedArray(w * h * 4).fill(120), width: w, height: h };
  const after = { data: new Uint8ClampedArray(before.data), width: w, height: h };
  const paint = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) after.data[(y * w + x) * 4] = 250;
  };
  paint(90, 10, 210, 60); // a hat above the eyes
  paint(5, 260, 40, 295); // something far away
  const m = addedRegion(before, after, face(), "hat");
  assert.ok(m[30 * w + 150] > 200, "hat kept");
  assert.equal(m[280 * w + 20], 0, "far change dropped");
});
