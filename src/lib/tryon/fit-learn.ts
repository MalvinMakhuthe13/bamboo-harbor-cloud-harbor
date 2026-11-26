/**
 * Learning how products really sit: given a photo (or video frame) of someone actually wearing
 * a product, find the fit adjustment (lift, size, sideways shift, tilt) at which the shop's
 * product photo best lines up with what is on their head. Many such examples, averaged per
 * kind of product, become `placement.ts`.
 *
 * Pure functions on RGBA buffers: runs in Node for training, and could run in the app
 * ("auto-fit from a photo of you wearing it").
 */
import { edgeImage, labImage } from "../spaces/pixels.ts";
import { apply, fitTransform, type FitTweak, type Hairline, type Img, type Mat, type P, type ProductFit } from "./photo-fit.ts";

export type Art = { fit: ProductFit; rgba: Img };

/** Draw the product (with its alpha) into `dst` through transform m. Used to build test examples. */
export function composite(dst: Img, art: Img, m: Mat): void {
  const inv = invert(m);
  const { width: W, height: H } = dst;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = apply(inv, { x, y });
      const sx = Math.floor(p.x);
      const sy = Math.floor(p.y);
      if (sx < 0 || sy < 0 || sx >= art.width || sy >= art.height) continue;
      const j = (sy * art.width + sx) * 4;
      const a = art.data[j + 3] / 255;
      if (a <= 0) continue;
      const o = (y * W + x) * 4;
      dst.data[o] = dst.data[o] * (1 - a) + art.data[j] * a;
      dst.data[o + 1] = dst.data[o + 1] * (1 - a) + art.data[j + 1] * a;
      dst.data[o + 2] = dst.data[o + 2] * (1 - a) + art.data[j + 2] * a;
    }
  }
}

function invert(m: Mat): Mat {
  const det = m[0] * m[3] - m[2] * m[1] || 1e-12;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

type Samples = { pts: P[]; L: Float32Array; A: Float32Array; B: Float32Array; rim: P[] };

/** A few thousand opaque product pixels with their colour, to compare against the photo. */
function sampleArt(art: Img, max = 2500): Samples {
  const opaque: number[] = [];
  for (let i = 0; i < art.width * art.height; i++) if (art.data[i * 4 + 3] > 200) opaque.push(i);
  const step = Math.max(1, Math.floor(opaque.length / max));
  const lab = labImage(art);
  const pts: P[] = [];
  const L: number[] = [];
  const A: number[] = [];
  const B: number[] = [];
  for (let k = 0; k < opaque.length; k += step) {
    const i = opaque[k];
    pts.push({ x: i % art.width, y: Math.floor(i / art.width) });
    L.push(lab.L[i]);
    A.push(lab.A[i]);
    B.push(lab.B[i]);
  }
  // The product's outline: where it meets transparency. A worn product shows an edge there.
  const rim: P[] = [];
  const W = art.width;
  const isIn = (i: number) => art.data[i * 4 + 3] > 200;
  for (let y = 1; y < art.height - 1; y += 2) {
    for (let x = 1; x < W - 1; x += 2) {
      const i = y * W + x;
      if (isIn(i) && (!isIn(i - 1) || !isIn(i + 1) || !isIn(i - W) || !isIn(i + W))) rim.push({ x, y });
    }
  }
  const rstep = Math.max(1, Math.floor(rim.length / 800));
  return { pts, L: Float32Array.from(L), A: Float32Array.from(A), B: Float32Array.from(B), rim: rim.filter((_, k) => k % rstep === 0) };
}

/**
 * How badly the product, placed with m, disagrees with the photo: mean colour difference over
 * product pixels (lightness down-weighted: real lighting differs from the studio shot), with a
 * penalty for falling off the photo.
 */
export function fitCost(photoLab: ReturnType<typeof labImage>, W: number, H: number, s: Samples, m: Mat, edges?: Float32Array): number {
  let sum = 0;
  let n = 0;
  let off = 0;
  // Brightness may differ between studio and street: compare after matching mean lightness.
  let dL = 0;
  const idx: number[] = [];
  for (let k = 0; k < s.pts.length; k++) {
    const q = apply(m, s.pts[k]);
    const x = Math.round(q.x);
    const y = Math.round(q.y);
    if (x < 0 || y < 0 || x >= W || y >= H) {
      off++;
      idx.push(-1);
      continue;
    }
    const i = y * W + x;
    idx.push(i);
    dL += photoLab.L[i] - s.L[k];
  }
  const inside = s.pts.length - off;
  if (inside < s.pts.length * 0.5) return 1e9;
  dL /= inside;
  for (let k = 0; k < idx.length; k++) {
    const i = idx[k];
    if (i < 0) continue;
    const l = (photoLab.L[i] - s.L[k] - dL) * 0.6;
    const a = photoLab.A[i] - s.A[k];
    const b = photoLab.B[i] - s.B[k];
    sum += Math.min(40, Math.sqrt(l * l + a * a + b * b));
    n++;
  }
  let edge = 0;
  if (edges && s.rim.length) {
    // Outline agreement: the photo should change sharply along the product's outline.
    let e = 0;
    let en = 0;
    for (const p of s.rim) {
      const q = apply(m, p);
      const x = Math.round(q.x);
      const y = Math.round(q.y);
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
      let g = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) g = Math.max(g, edges[(y + dy) * W + x + dx]);
      e += Math.min(20, g) / 20;
      en++;
    }
    edge = en ? (1 - e / en) * 12 : 12;
  }
  return sum / n + edge + (off / s.pts.length) * 40;
}

export type Registration = { tweak: Required<FitTweak>; cost: number; baseline: number };

/**
 * Search lift, size, sideways shift and tilt for the best match (coarse grid, then refine).
 * Tweaks are measured on the raw fit (nothing learned applied), so they can be averaged
 * into what is learned.
 */
export function register(photo: Img, lm: P[], hairline: Hairline, art: Art): Registration {
  const lab = labImage(photo);
  const edges = edgeImage(lab.L, photo.width, photo.height);
  const s = sampleArt(art.rgba);
  const cost = (t: Required<FitTweak>) => fitCost(lab, photo.width, photo.height, s, fitTransform(art.fit, lm, hairline, t, false), edges);
  let best: Required<FitTweak> = { lift: 0, size: 1, dx: 0, roll: 0 };
  const baseline = cost(best);
  let bestC = baseline;
  for (let lift = -15; lift <= 15; lift += 3) {
    for (let size = 0.75; size <= 1.3; size += 0.05) {
      for (let dx = -10; dx <= 10; dx += 5) {
        const t = { lift, size, dx, roll: 0 };
        const c = cost(t);
        if (c < bestC) {
          bestC = c;
          best = t;
        }
      }
    }
  }
  // Coordinate descent with shrinking steps.
  const steps = { lift: 1.5, size: 0.025, dx: 2.5, roll: 4 };
  for (let round = 0; round < 6; round++) {
    let improved = true;
    while (improved) {
      improved = false;
      for (const key of ["lift", "size", "dx", "roll"] as const) {
        for (const dir of [-1, 1]) {
          const t = { ...best, [key]: best[key] + dir * steps[key] };
          const c = cost(t);
          if (c < bestC - 1e-6) {
            bestC = c;
            best = t;
            improved = true;
          }
        }
      }
    }
    steps.lift /= 2;
    steps.size /= 2;
    steps.dx /= 2;
    steps.roll /= 2;
  }
  return { tweak: best, cost: bestC, baseline };
}

/** Robust average of many registrations: the median of each parameter. */
export function summarise(regs: Registration[]): { lift: number; size: number; dx: number; roll: number; examples: number } {
  const med = (v: number[]) => {
    const a = [...v].sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  const r = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    lift: r(med(regs.map((x) => x.tweak.lift)), 2),
    size: r(med(regs.map((x) => x.tweak.size)), 3),
    dx: r(med(regs.map((x) => x.tweak.dx)), 2),
    roll: r(med(regs.map((x) => x.tweak.roll)), 2),
    examples: regs.length,
  };
}
