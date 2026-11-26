import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { apply, cutout, findHairline, fitTransform, LM, prepareProduct, type Img, type P } from "./photo-fit.ts";

function canvas(w: number, h: number, bg: [number, number, number]): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...bg, 255], i * 4);
  return { data, width: w, height: h };
}
function fill(img: Img, test: (x: number, y: number) => boolean, rgb: [number, number, number]) {
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (test(x, y)) img.data.set([...rgb, 255], (y * img.width + x) * 4);
}

describe("cut-out", () => {
  it("removes a plain backdrop and keeps a beige product", () => {
    const img = canvas(120, 100, [232, 230, 226]);
    fill(img, (x, y) => (x - 60) ** 2 / 900 + (y - 50) ** 2 / 400 < 1, [214, 196, 160]);
    const m = cutout(img);
    assert.equal(m[50 * 120 + 60], 1);
    assert.equal(m[5 * 120 + 5], 0);
  });
  it("clears the backdrop seen through glasses", () => {
    const img = canvas(120, 60, [235, 235, 235]);
    fill(img, (x, y) => Math.abs(Math.hypot(x - 35, y - 30) - 15) < 1.6 || Math.abs(Math.hypot(x - 85, y - 30) - 15) < 1.6 || (y === 30 && x > 50 && x < 70), [160, 130, 60]);
    const fit = prepareProduct(img, "glasses")!;
    assert.equal(fit.mask[30 * 120 + 35], 0, "lens centre is see-through");
    assert.equal(fit.mask[30 * 120 + 20], 1, "frame is kept");
  });
});

describe("wig on a mannequin", () => {
  // Light backdrop; dark hair; a beige mannequin face, neck and bust showing through.
  const W = 200;
  const H = 260;
  const img = canvas(W, H, [236, 236, 236]);
  fill(img, (x, y) => (x - 100) ** 2 / 3600 + (y - 90) ** 2 / 4900 < 1 || (y > 90 && y < 200 && x > 40 && x < 160), [30, 22, 18]);
  fill(img, (x, y) => (x - 100) ** 2 / 900 + (y - 105) ** 2 / 1600 < 1 || (y >= 140 && x > 85 && x < 115) || (y > 215 && Math.abs(x - 100) < 70), [222, 196, 170]);
  const fit = prepareProduct(img, "wig")!;
  it("finds and removes the mannequin", () => {
    assert.equal(fit.mannequin, true);
    assert.equal(fit.mask[105 * W + 100], 0, "mannequin face removed");
    assert.equal(fit.mask[60 * W + 100], 1, "hair kept");
  });
  it("puts the wig's hairline at the top of the face opening", () => {
    assert.ok(Math.abs(fit.anchors[0].y - 66) < 5, `hairline ${fit.anchors[0].y}`);
    assert.ok(Math.abs(fit.anchors[0].x - 100) < 4);
  });
});

describe("the shopper's hairline", () => {
  it("is found where forehead skin turns into hair", () => {
    const img = canvas(200, 260, [200, 200, 205]);
    fill(img, (x, y) => (x - 100) ** 2 / 3600 + (y - 130) ** 2 / 6400 < 1, [120, 80, 60]); // face, dark skin
    fill(img, (x, y) => y < 82 && (x - 100) ** 2 / 4200 + (y - 110) ** 2 / 8400 < 1, [25, 20, 18]); // hair down to y=82
    const lm: P[] = [];
    const set = (k: number, x: number, y: number) => (lm[k] = { x, y });
    set(LM.foreheadTop, 100, 90); set(LM.forehead, 100, 100); set(LM.browsMid, 100, 115); set(LM.foreheadL, 85, 100); set(LM.foreheadR, 115, 100);
    set(LM.chin, 100, 205);
    const hl = findHairline(img, lm);
    assert.equal(hl.found, true);
    assert.ok(Math.abs(hl.point.y - 82) <= 4, `hairline at ${hl.point.y}`);
  });
});

describe("fitting", () => {
  const lm: P[] = [];
  const set = (k: number, x: number, y: number) => (lm[k] = { x, y });
  set(LM.eyeLOuter, 80, 120); set(LM.eyeLInner, 95, 120); set(LM.eyeRInner, 105, 120); set(LM.eyeROuter, 120, 120);
  set(LM.irisL, 88, 120); set(LM.irisR, 112, 120);
  set(LM.foreheadTop, 100, 80); set(LM.chin, 100, 180); set(LM.cheekL, 60, 130); set(LM.cheekR, 140, 130); set(LM.browsMid, 100, 105);
  const hairline = { point: { x: 100, y: 72 }, found: true };
  it("wig: the face opening lands on the hairline", () => {
    const fit = { kind: "wig" as const, mask: new Uint8Array(1), width: 1, height: 1, mannequin: true, anchors: [{ x: 50, y: 20 }, { x: 10, y: 30 }, { x: 90, y: 30 }] };
    const p = apply(fitTransform(fit, lm, hairline), fit.anchors[0]);
    assert.ok(Math.abs(p.x - 100) < 1e-6 && Math.abs(p.y - 72) < 1e-6);
  });
  it("glasses: lenses on the eyes", () => {
    const fit = { kind: "glasses" as const, mask: new Uint8Array(1), width: 1, height: 1, mannequin: false, anchors: [{ x: 30, y: 10 }, { x: 70, y: 10 }] };
    const m = fitTransform(fit, lm, hairline);
    const a = apply(m, fit.anchors[0]);
    const b = apply(m, fit.anchors[1]);
    assert.ok(Math.abs(a.x - 88) < 1e-6 && Math.abs(b.x - 112) < 1e-6 && Math.abs(a.y - 120) < 1e-6);
  });
  it("hairline slider moves the piece down and up", () => {
    const fit = { kind: "hat" as const, mask: new Uint8Array(1), width: 1, height: 1, mannequin: false, anchors: [{ x: 0, y: 50 }, { x: 100, y: 50 }] };
    const y0 = apply(fitTransform(fit, lm, hairline, { lift: 0, size: 1 }), { x: 50, y: 50 }).y;
    const y1 = apply(fitTransform(fit, lm, hairline, { lift: 5, size: 1 }), { x: 50, y: 50 }).y;
    assert.ok(Math.abs(y1 - y0 - 5) < 1e-6, `moved ${y1 - y0}`);
  });
});
