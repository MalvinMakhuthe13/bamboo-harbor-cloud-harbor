import { test } from "node:test";
import assert from "node:assert/strict";
import { bodyFrame, garmentGrid, prepareGarment, type PosePoint } from "./garment.ts";

const W = 300;
const H = 400;

/** A flat-lay on a pale backdrop, painted from rectangles and triangles. */
function draw(shape: (x: number, y: number) => boolean) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const on = shape(x, y);
      d[i] = on ? 70 : 236;
      d[i + 1] = on ? 90 : 230;
      d[i + 2] = on ? 120 : 220;
      d[i + 3] = 255;
    }
  return { data: d, width: W, height: H };
}

// Tee: body 90..210 from y 60 to 340; sleeves sticking out from the shoulders to y 150.
const tee = draw((x, y) => {
  const body = x >= 90 && x <= 210 && y >= 60 && y <= 340 && !(y < 75 && x > 130 && x < 170);
  const t = (y - 60) / 90; // 0 at the shoulder, 1 at the armpit
  const sleeve = y >= 60 && y <= 150 && ((x < 90 && x > 90 - 70 * (1 - Math.abs(t - 0.5))) || (x > 210 && x < 210 + 70 * (1 - Math.abs(t - 0.5))));
  return body || sleeve;
});

// Long-sleeve shirt lying flat with sleeves alongside the body.
const shirt = draw((x, y) => (x >= 70 && x <= 230 && y >= 50 && y <= 360) && !(y < 65 && x > 130 && x < 170));

test("a tee: armpit found, body width, sleeves point out and down", () => {
  const g = prepareGarment(tee);
  assert.ok(g, "prepared");
  assert.ok(g.armpitY != null && Math.abs(g.armpitY - 150) < 20, `armpit ${g.armpitY}`);
  assert.ok(Math.abs(g.torsoHalf - 60) < 8, `torso half ${g.torsoHalf}`);
  assert.ok(g.sleeveL && g.sleeveL.dir.x < -0.3, `left sleeve ${JSON.stringify(g.sleeveL?.dir)}`);
  assert.ok(g.sleeveR && g.sleeveR.dir.x > 0.3, `right sleeve ${JSON.stringify(g.sleeveR?.dir)}`);
  assert.ok(g.ragged < 5.5, `clean outline ${g.ragged}`);
});

test("a shirt with sleeves alongside: no armpit, body narrower than the top row", () => {
  const g = prepareGarment(shirt);
  assert.ok(g);
  assert.equal(g.armpitY, null);
  assert.ok(g.torsoHalf < 80 * 0.9, `torso half ${g.torsoHalf}`);
  assert.ok(g.sleeveL && g.sleeveL.dir.y > 0.8, "sleeve hangs down");
});

function pose(raiseRight = false): PosePoint[] {
  const p: PosePoint[] = [];
  p[11] = { x: 400, y: 300 }; // person's left = image right
  p[12] = { x: 200, y: 300 };
  p[13] = raiseRight ? { x: 470, y: 180 } : { x: 420, y: 450 };
  p[14] = { x: 180, y: 450 };
  p[15] = raiseRight ? { x: 480, y: 60 } : { x: 425, y: 580 };
  p[16] = { x: 175, y: 580 };
  p[23] = { x: 360, y: 600 };
  p[24] = { x: 240, y: 600 };
  return p;
}

test("body frame: image-left first, seams outside the joints", () => {
  const b = bodyFrame(pose())!;
  assert.ok(b.sL.x < 200 && b.sR.x > 400, `${b.sL.x} ${b.sR.x}`);
  assert.equal(b.elbowL?.x, 180);
});

test("sleeves follow a raised arm; the body stays put", () => {
  const g = prepareGarment(shirt)!;
  const down = garmentGrid(g, bodyFrame(pose())!, undefined, 12, 14, "R");
  const up = garmentGrid(g, bodyFrame(pose(true))!, undefined, 12, 14, "R");
  const bodyDown = garmentGrid(g, bodyFrame(pose())!, undefined, 12, 14, "body");
  const bodyUp = garmentGrid(g, bodyFrame(pose(true))!, undefined, 12, 14, "body");
  const last = down.dst.length - 1;
  assert.ok(up.dst[last].y < down.dst[last].y - 150, `cuff rises ${down.dst[last].y} -> ${up.dst[last].y}`);
  for (let i = 0; i < bodyDown.dst.length; i++) {
    assert.ok(Math.abs(bodyDown.dst[i].x - bodyUp.dst[i].x) < 1e-6 && Math.abs(bodyDown.dst[i].y - bodyUp.dst[i].y) < 1e-6);
  }
});
