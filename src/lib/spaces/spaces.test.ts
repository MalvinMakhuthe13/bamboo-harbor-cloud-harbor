import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyFabric,
  applyH,
  closeMask,
  edgeImage,
  featherMask,
  fitVerdict,
  growRegion,
  homography,
  labImage,
  makeTile,
  maskArea,
  paintLitres,
  recolor,
  type Pixels,
} from "./pixels.ts";
import { makeGlb, shapeBoxes } from "./glb.ts";

/** A small fake room: a beige wall with a shadow towards the corner, a window with a dark frame, a wooden floor. */
function room(): Pixels {
  const width = 120;
  const height = 90;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const j = (y * width + x) * 4;
      let rgb: number[];
      if (y >= 70) rgb = [120, 80, 50]; // floor
      else if (x >= 70 && x < 100 && y >= 15 && y < 45) {
        const frame = x < 72 || x >= 98 || y < 17 || y >= 43;
        rgb = frame ? [30, 30, 30] : [150, 190, 230]; // window
      } else {
        const shade = 1 - (x / width) * 0.35; // light falls off to the right
        rgb = [225 * shade, 210 * shade, 185 * shade];
      }
      data[j] = rgb[0];
      data[j + 1] = rgb[1];
      data[j + 2] = rgb[2];
      data[j + 3] = 255;
    }
  }
  return { data, width, height };
}

describe("tap to select a wall", () => {
  const px = room();
  const lab = labImage(px);
  const edges = edgeImage(lab.L, px.width, px.height);
  const mask = closeMask(growRegion(lab, edges, px.width, px.height, { x: 20, y: 30 }, { tolerance: 0.5 }), px.width, px.height, 1);
  const at = (x: number, y: number) => mask[y * px.width + x];

  it("takes the whole wall, including the shaded side", () => {
    assert.equal(at(5, 5), 1);
    assert.equal(at(60, 60), 1);
    assert.equal(at(110, 50), 1); // darker, but the same wall
  });
  it("stops at the window and the floor", () => {
    assert.equal(at(85, 30), 0);
    assert.equal(at(71, 30), 0);
    assert.equal(at(50, 80), 0);
  });
  it("covers about the wall's area", () => {
    const wall = 120 * 70 - 30 * 30;
    const area = maskArea(mask);
    assert.ok(Math.abs(area - wall) / wall < 0.06, `area ${area} vs ${wall}`);
  });
});

describe("repaint keeps the light", () => {
  const px = room();
  const lab = labImage(px);
  const edges = edgeImage(lab.L, px.width, px.height);
  const mask = closeMask(growRegion(lab, edges, px.width, px.height, { x: 20, y: 30 }, { tolerance: 0.5 }), px.width, px.height, 1);
  const alpha = featherMask(mask, px.width, px.height, 1);
  const out = recolor(px, alpha, "#2f5d8a", "matte");
  const get = (x: number, y: number) => {
    const j = (y * px.width + x) * 4;
    return [out[j], out[j + 1], out[j + 2]];
  };
  it("turns the wall blue", () => {
    const [r, g, b] = get(20, 30);
    assert.ok(b > r + 40 && b > g, `got ${r},${g},${b}`);
  });
  it("keeps the shaded side darker", () => {
    const left = get(10, 30);
    const right = get(110, 30);
    assert.ok(right[2] < left[2], `left ${left} right ${right}`);
  });
  it("leaves the window and floor alone", () => {
    assert.deepEqual(get(85, 30), [150, 190, 230]);
    assert.deepEqual(get(50, 80), [120, 80, 50]);
  });
  it("every finish produces valid colour", () => {
    for (const finish of ["matte", "satin", "gloss", "metallic", "pearl", "chrome"] as const) {
      const o = recolor(px, alpha, "#c0392b", finish);
      assert.ok(o.every((v) => v >= 0 && v <= 255));
    }
  });
});

describe("fabric", () => {
  it("makes every pattern and applies it", () => {
    const px = room();
    const alpha = new Float32Array(px.width * px.height).fill(1);
    for (const p of ["plain", "linen", "stripe", "check", "herringbone", "velvet", "leather", "carbon"] as const) {
      const tile = makeTile(p, "#7a2e3a", "#e8d9b0", 32);
      assert.equal(tile.data.length, 32 * 32 * 3);
      assert.ok(tile.data.every((v) => Number.isFinite(v)));
      const out = applyFabric(px, alpha, tile, (x, y) => ({ x: x / 20, y: y / 20 }));
      assert.equal(out.length, px.data.length);
    }
  });
});

describe("perspective", () => {
  it("maps the four corners exactly and is invertible", () => {
    const src = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const dst = [
      { x: 10, y: 20 },
      { x: 200, y: 35 },
      { x: 180, y: 160 },
      { x: 25, y: 140 },
    ];
    const H = homography(src, dst);
    src.forEach((p, i) => {
      const q = applyH(H, p);
      assert.ok(Math.abs(q.x - dst[i].x) < 1e-6 && Math.abs(q.y - dst[i].y) < 1e-6);
    });
    const back = homography(dst, src);
    const mid = applyH(back, applyH(H, { x: 0.3, y: 0.7 }));
    assert.ok(Math.abs(mid.x - 0.3) < 1e-6 && Math.abs(mid.y - 0.7) < 1e-6);
  });
});

describe("measuring", () => {
  it("fit verdicts", () => {
    assert.equal(fitVerdict(220, 240).fits, true);
    assert.match(fitVerdict(220, 221).text, /Just fits/);
    assert.deepEqual([fitVerdict(220, 210).fits, fitVerdict(220, 210).spareCm], [false, -10]);
  });
  it("paint estimate", () => {
    // 2 px per cm: a 300 x 250 cm wall is 600 x 500 px.
    const est = paintLitres(600 * 500, 2, 2, 8);
    assert.deepEqual(est, { m2: 7.5, litres: 2 });
  });
});

describe("true-size 3D block", () => {
  it("writes a valid .glb at real scale", () => {
    const glb = makeGlb(shapeBoxes("sofa", 220, 85, 95), "#556b2f");
    const view = new DataView(glb);
    assert.equal(view.getUint32(0, true), 0x46546c67);
    assert.equal(view.getUint32(8, true), glb.byteLength);
    const jsonLen = view.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLen)));
    const acc = json.accessors[0];
    assert.ok(Math.abs(acc.max[0] - acc.min[0] - 2.2) < 1e-6, "2.2 m wide");
    assert.ok(Math.abs(acc.max[1] - 0.85) < 1e-6 && Math.abs(acc.min[1]) < 1e-6, "sits on the floor, 85 cm tall");
    const binLen = view.getUint32(20 + jsonLen, true);
    assert.equal(binLen, json.buffers[0].byteLength);
  });
});
