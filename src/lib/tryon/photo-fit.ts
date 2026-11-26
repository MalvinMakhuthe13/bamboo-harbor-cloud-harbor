/**
 * Photo try-on: any product photo a shopper clicks goes on their head, fitted to their face
 * and their real hairline.
 *
 * 1. Cut the product out of its photo (shop photos are almost always on a plain background).
 * 2. Wigs on mannequin heads: remove the mannequin, keep the hair. The face opening that is
 *    left is the wig's hairline, and the mannequin's head width is the wig's size.
 * 3. Find the shopper's own hairline by walking up the forehead until skin becomes hair.
 * 4. Map product anchor points onto the shopper's (hairline, temples, eyes) and draw.
 *
 * Pure functions over RGBA buffers; no DOM, so they are tested on the real product photos.
 */
import { closeMask, edgeImage, labImage } from "../spaces/pixels.ts";
import { PLACEMENT } from "./placement.ts";

export type Img = { data: Uint8ClampedArray; width: number; height: number };
export type P = { x: number; y: number };
/** Canvas transform [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
export type Mat = [number, number, number, number, number, number];

export type FitKind = "wig" | "hat" | "glasses" | "generic";

export type ProductFit = {
  kind: FitKind;
  /** Product pixels to keep (1) after background and mannequin are removed. */
  mask: Uint8Array;
  width: number;
  height: number;
  /** Anchor points in the product photo, in the order the matching shopper anchors use. */
  anchors: P[];
  /** True when the product photo had a mannequin head that was removed. */
  mannequin: boolean;
};

// MediaPipe face mesh landmark indices.
export const LM = {
  foreheadTop: 10,
  forehead: 151,
  browsMid: 9,
  foreheadL: 108,
  foreheadR: 337,
  chin: 152,
  cheekL: 234,
  cheekR: 454,
  eyeLOuter: 33,
  eyeLInner: 133,
  eyeRInner: 362,
  eyeROuter: 263,
  irisL: 468,
  irisR: 473,
} as const;

// ---------- 1. cut-out ----------

/**
 * Background removal for shop photos on a plain or softly lit backdrop: grow from the border
 * over everything that looks like the backdrop. Enclosed backdrop (the inside of glasses) is
 * cleared too when `clearEnclosed` is set.
 */
export function cutout(img: Img, opts: { tolerance?: number; clearEnclosed?: boolean } = {}): Uint8Array {
  const { width: w, height: h } = img;
  const lab = labImage(img);
  const edges = edgeImage(lab.L, w, h);
  const t = opts.tolerance ?? 0.5;
  const stepTol = 1.6 + t * 2.4;
  const globalTol = 6 + t * 10;
  const edgeStop = 4 + t * 8;

  // Backdrop colour from the border.
  let bL = 0;
  let bA = 0;
  let bB = 0;
  let n = 0;
  const border: number[] = [];
  for (let x = 0; x < w; x += 4) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y += 4) border.push(y * w, y * w + w - 1);
  for (const i of border) {
    bL += lab.L[i];
    bA += lab.A[i];
    bB += lab.B[i];
    n++;
  }
  bL /= n;
  bA /= n;
  bB /= n;

  const bg = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const far = (i: number) => {
    const dl = (lab.L[i] - bL) * 0.8; // backdrops fall off a little in light, but grey hair highlights must not pass
    const da = lab.A[i] - bA;
    const db = lab.B[i] - bB;
    return Math.sqrt(dl * dl + da * da + db * db) > globalTol;
  };
  for (const i of border) {
    if (bg[i] || far(i)) continue;
    bg[i] = 1;
    queue[tail++] = i;
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 4; k++) {
      const nx = k === 0 ? x + 1 : k === 1 ? x - 1 : x;
      const ny = k === 2 ? y + 1 : k === 3 ? y - 1 : y;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (bg[j] || edges[j] > edgeStop) continue;
      const dl = lab.L[j] - lab.L[i];
      const da = lab.A[j] - lab.A[i];
      const db = lab.B[j] - lab.B[i];
      if (Math.sqrt(dl * dl + da * da + db * db) > stepTol) continue;
      if (far(j)) continue;
      bg[j] = 1;
      queue[tail++] = j;
    }
  }
  let mask: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = bg[i] ? 0 : 1;
  // Close hairline cracks where the backdrop leaked in, then fill holes the outside can't reach.
  mask = closeMask(mask, w, h, 2);
  if (!opts.clearEnclosed) mask = fillHoles(mask, w, h);
  if (opts.clearEnclosed) {
    // Backdrop seen through the product (lenses): anything close to the backdrop colour goes.
    for (let i = 0; i < mask.length; i++) if (mask[i] && !far(i) && edges[i] < edgeStop) mask[i] = 0;
  }
  return keepBig(mask, w, h, 0.02);
}

/** Fill every gap in the mask that is not connected to the image border. */
export function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  const push = (i: number) => {
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (y > 0) push(i - w);
    if (y < h - 1) push(i + w);
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = outside[i] ? 0 : 1;
  return out;
}

/** Keep connected parts at least `share` of the biggest part (drops dust and stray shadows). */
export function keepBig(mask: Uint8Array, w: number, h: number, share: number): Uint8Array {
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const queue = new Int32Array(w * h);
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s] >= 0) continue;
    const id = sizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = s;
    label[s] = id;
    let size = 0;
    while (head < tail) {
      const i = queue[head++];
      size++;
      const x = i % w;
      const y = (i - x) / w;
      if (x > 0 && mask[i - 1] && label[i - 1] < 0) (label[i - 1] = id), (queue[tail++] = i - 1);
      if (x < w - 1 && mask[i + 1] && label[i + 1] < 0) (label[i + 1] = id), (queue[tail++] = i + 1);
      if (y > 0 && mask[i - w] && label[i - w] < 0) (label[i - w] = id), (queue[tail++] = i - w);
      if (y < h - 1 && mask[i + w] && label[i + w] < 0) (label[i + w] = id), (queue[tail++] = i + w);
    }
    sizes.push(size);
  }
  const biggest = Math.max(0, ...sizes);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) if (label[i] >= 0 && sizes[label[i]] >= biggest * share) out[i] = 1;
  return out;
}

export function bbox(mask: Uint8Array, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

// ---------- 2. mannequin removal ----------

/**
 * Wig photos usually show a mannequin head. Its colour is taken from the bottom centre of the
 * product (neck or bust), grown through the product, and removed. What is left is hair.
 * Returns null when there is no mannequin (a wig photographed flat).
 */
export function removeMannequin(img: Img, product: Uint8Array): { hair: Uint8Array; mannequin: Uint8Array } | null {
  const { width: w, height: h } = img;
  const box = bbox(product, w, h);
  if (!box) return null;
  const lab = labImage(img);
  // Seed: lowest product pixels near the centre column.
  const cx = Math.round((box.x0 + box.x1) / 2);
  let seed = -1;
  for (let y = box.y1; y > box.y0 && seed < 0; y--) {
    for (let dx = 0; dx < (box.x1 - box.x0) * 0.1; dx++) {
      for (const x of [cx - dx, cx + dx]) {
        const i = y * w + x;
        if (product[i] && product[i - w] && product[i - 2 * w]) {
          seed = i - 4 * w;
          break;
        }
      }
      if (seed >= 0) break;
    }
  }
  if (seed < 0) return null;
  // Mannequins are smooth and light: reject when the seed area is dark or busy (that is hair).
  if (lab.L[seed] < 45) return null;
  let mL = 0;
  let mA = 0;
  let mB = 0;
  let n = 0;
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      const i = seed + dy * w + dx;
      mL += lab.L[i];
      mA += lab.A[i];
      mB += lab.B[i];
      n++;
    }
  }
  mL /= n;
  mA /= n;
  mB /= n;
  const man = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  queue[tail++] = seed;
  man[seed] = 1;
  const tol = 16;
  while (head < tail) {
    const i = queue[head++];
    const x = i % w;
    const y = (i - x) / w;
    for (let k = 0; k < 4; k++) {
      const nx = k === 0 ? x + 1 : k === 1 ? x - 1 : x;
      const ny = k === 2 ? y + 1 : k === 3 ? y - 1 : y;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (man[j] || !product[j]) continue;
      const dl = (lab.L[j] - mL) * 0.45; // shading on the mannequin face is fine
      const da = lab.A[j] - mA;
      const db = lab.B[j] - mB;
      if (Math.sqrt(dl * dl + da * da + db * db) > tol) continue;
      man[j] = 1;
      queue[tail++] = j;
    }
  }
  let manCount = 0;
  let prodCount = 0;
  for (let i = 0; i < man.length; i++) {
    manCount += man[i];
    prodCount += product[i];
  }
  if (manCount < prodCount * 0.05) return null;
  const hair = new Uint8Array(w * h);
  for (let i = 0; i < hair.length; i++) hair[i] = product[i] && !man[i] ? 1 : 0;
  return { hair: keepBig(hair, w, h, 0.03), mannequin: man };
}

// ---------- product anchors ----------

/**
 * Prepare a product photo for fitting. Anchor order per kind:
 * - wig: [hairline centre, left head edge, right head edge]
 * - hat: [bottom-left, bottom-right]
 * - glasses: [left lens centre, right lens centre]
 * - generic: [top-left, top-right] of the cut-out
 */
export function prepareProduct(img: Img, kind: FitKind): ProductFit | null {
  const { width: w, height: h } = img;
  const product = cutout(img, { clearEnclosed: kind === "glasses" });
  const box = bbox(product, w, h);
  if (!box) return null;

  if (kind === "wig") {
    const split = removeMannequin(img, product);
    if (split) {
      const man = split.mannequin;
      const mb = bbox(man, w, h);
      if (mb) {
        // The face opening: going down the centre, the first row where bare mannequin is wide
        // (not the thin strip of a centre parting) is the wig's hairline.
        const mcx = Math.round((mb.x0 + mb.x1) / 2);
        const wide = (box.x1 - box.x0) * 0.16;
        let hairlineY = mb.y0;
        let openingX = mcx;
        for (let y = mb.y0; y <= mb.y1; y++) {
          let l = mcx;
          let r = mcx;
          if (!man[y * w + mcx]) continue;
          while (l > 0 && man[y * w + l - 1]) l--;
          while (r < w - 1 && man[y * w + r + 1]) r++;
          if (r - l >= wide) {
            hairlineY = y;
            // Centre of the face opening a little lower, where it is fully open.
            const y2 = Math.min(mb.y1, y + Math.round(wide * 0.5));
            let l2 = mcx;
            let r2 = mcx;
            while (l2 > 0 && man[y2 * w + l2 - 1]) l2--;
            while (r2 < w - 1 && man[y2 * w + r2 + 1]) r2++;
            openingX = (l2 + r2) / 2;
            break;
          }
        }
        // Wig width just below the hairline = head width plus the hair's volume.
        const row = Math.min(box.y1, hairlineY + Math.round(Math.max(8, (hairlineY - box.y0) * 0.5)));
        let l = -1;
        let r = -1;
        for (let x = box.x0; x <= box.x1; x++) {
          if (!split.hair[row * w + x]) continue;
          if (l < 0) l = x;
          r = x;
        }
        if (l < 0) {
          l = box.x0;
          r = box.x1;
        }
        return {
          kind,
          mask: split.hair,
          width: w,
          height: h,
          mannequin: true,
          anchors: [
            { x: openingX, y: hairlineY },
            { x: l, y: row },
            { x: r, y: row },
          ],
        };
      }
    }
    // A flat wig photo: treat the top of the hair as a cap over the head.
    const width = box.x1 - box.x0;
    return {
      kind,
      mask: product,
      width: w,
      height: h,
      mannequin: false,
      anchors: [
        { x: (box.x0 + box.x1) / 2, y: box.y0 + width * 0.32 },
        { x: box.x0 + width * 0.18, y: box.y0 + width * 0.55 },
        { x: box.x1 - width * 0.18, y: box.y0 + width * 0.55 },
      ],
    };
  }
  if (kind === "hat") {
    // The band is where the crown meets the head: the widest row of the crown, above the brim.
    // The brim sticks out to one side low down, so look in the crown's height (top 75%) and use
    // the row whose span is widest without jumping out to the brim.
    const top = box.y0;
    const tall = box.y1 - box.y0;
    let bandY = Math.round(top + tall * 0.6);
    let bandL = box.x0;
    let bandR = box.x1;
    let prev = 0;
    for (let y = Math.round(top + tall * 0.2); y <= Math.round(top + tall * 0.78); y++) {
      let l = -1;
      let r = -1;
      for (let x = box.x0; x <= box.x1; x++) {
        if (!product[y * w + x]) continue;
        if (l < 0) l = x;
        r = x;
      }
      if (l < 0) continue;
      const span = r - l;
      if (prev && span > prev * 1.25) break; // the brim starts here
      prev = span;
      bandY = y;
      bandL = l;
      bandR = r;
    }
    return {
      kind,
      mask: product,
      width: w,
      height: h,
      mannequin: false,
      anchors: [
        { x: bandL, y: bandY },
        { x: bandR, y: bandY },
      ],
    };
  }
  if (kind === "glasses") {
    const bw = box.x1 - box.x0;
    const my = (box.y0 + box.y1) / 2;
    return {
      kind,
      mask: product,
      width: w,
      height: h,
      mannequin: false,
      anchors: [
        { x: box.x0 + bw * 0.25, y: my },
        { x: box.x0 + bw * 0.75, y: my },
      ],
    };
  }
  return {
    kind,
    mask: product,
    width: w,
    height: h,
    mannequin: false,
    anchors: [
      { x: box.x0, y: box.y0 },
      { x: box.x1, y: box.y0 },
    ],
  };
}

// ---------- 3. the shopper's hairline ----------

export type Hairline = { point: P; found: boolean };

/**
 * Walk up from the top of the forehead (face-mesh point 10) along the face's own "up" until
 * the colour stops being forehead skin. That is the real hairline: lower for a full fringe,
 * higher for a receding one. Bald or very fair: falls back to a typical forehead height.
 */
export function findHairline(img: Img, lm: P[]): Hairline {
  const { width: w, height: h } = img;
  const lab = labImage(img);
  const top = lm[LM.foreheadTop];
  const chin = lm[LM.chin];
  const faceH = Math.hypot(top.x - chin.x, top.y - chin.y);
  const ux = (top.x - chin.x) / faceH;
  const uy = (top.y - chin.y) / faceH;
  const sample = (x: number, y: number, r: number) => {
    let L = 0;
    let A = 0;
    let B = 0;
    let n = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const xx = Math.round(x + dx);
        const yy = Math.round(y + dy);
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const i = yy * w + xx;
        L += lab.L[i];
        A += lab.A[i];
        B += lab.B[i];
        n++;
      }
    }
    return n ? [L / n, A / n, B / n] : [0, 0, 0];
  };
  const r = Math.max(1, Math.round(faceH * 0.012));
  // Skin reference: mid-forehead and between the brows.
  const refs = [LM.forehead, LM.browsMid, LM.foreheadL, LM.foreheadR].map((k) => sample(lm[k].x, lm[k].y, r * 2));
  const skin = [0, 1, 2].map((c) => refs.reduce((s, v) => s + v[c], 0) / refs.length);
  const step = Math.max(1, faceH * 0.008);
  // Start a little below point 10: on some faces the mesh top already sits on the hair.
  const start = -faceH * 0.06;
  let run = 0;
  let first: P | null = null;
  for (let d = start; d < faceH * 0.5; d += step) {
    const x = top.x + ux * d;
    const y = top.y + uy * d;
    if (x < 0 || y < 0 || x >= w || y >= h) break;
    const [L, A, B] = sample(x, y, r);
    const dist = Math.sqrt(((L - skin[0]) * 0.6) ** 2 + (A - skin[1]) ** 2 + (B - skin[2]) ** 2);
    if (dist > 14) {
      if (run === 0) first = { x, y };
      run++;
      if (run >= 3 && first) return { point: first, found: true };
    } else {
      run = 0;
      first = null;
    }
  }
  return { point: { x: top.x + ux * faceH * 0.1, y: top.y + uy * faceH * 0.1 }, found: false };
}

// ---------- 4. fitting ----------

/**
 * Face size and axes from what stays visible under hats and wigs: the eyes and the chin.
 * (Cheek and forehead points move when a product covers them, which would skew learning.)
 * Ratios calibrated on bare faces: cheek width ≈ 1.49 × outer-eye distance ≈ 1.89 × nose-tip-to-chin
 * ≈ 1.19 × nose-bridge-to-chin, forehead-to-chin
 * ≈ 1.48 × eyes-to-chin, hairline ≈ 0.39 face heights above the eyes on average.
 */
const KW = 1.49;
const KH = 1.48;
const HAIR = 0.39;

export function faceFrame(lm: P[]) {
  const a = lm[LM.eyeLOuter];
  const b = lm[LM.eyeROuter];
  const left = a.x <= b.x ? a : b;
  const right = a.x <= b.x ? b : a;
  const eye = mid(left, right);
  const eo = Math.hypot(right.x - left.x, right.y - left.y) || 1;
  const ux = (right.x - left.x) / eo;
  const uy = (right.y - left.y) / eo;
  const chin = lm[LM.chin];
  // Face width from three independent measures, taking the middle one: a product hiding part
  // of the face nudges one of them, rarely all three the same way.
  const d = (i: number, j: number) => (lm[i] && lm[j] ? Math.hypot(lm[i].x - lm[j].x, lm[i].y - lm[j].y) : 0);
  const byEyes = eo * KW;
  const byNose = d(1, LM.chin) * 1.888;
  const byBridge = d(168, LM.chin) * 1.193;
  const est = [byEyes, byNose, byBridge].filter((v) => v > 0).sort((x, y) => x - y);
  const faceW = est.length === 3 ? est[1] : byEyes;
  const faceH = Math.hypot(chin.x - eye.x, chin.y - eye.y) * KH;
  return { ux, uy, vx: -uy, vy: ux, faceW, faceH, eye };
}

/** Where the hairline usually is, from the face alone: for photos where it is hidden. */
export function estimatedHairline(lm: P[]): Hairline {
  const f = faceFrame(lm);
  return { point: { x: f.eye.x - f.vx * f.faceH * HAIR, y: f.eye.y - f.vy * f.faceH * HAIR }, found: false };
}

/** Similarity (rotate + scale + move) from two point pairs. */
export function similarity2(s0: P, s1: P, d0: P, d1: P): Mat {
  const sx = s1.x - s0.x;
  const sy = s1.y - s0.y;
  const dx = d1.x - d0.x;
  const dy = d1.y - d0.y;
  const den = sx * sx + sy * sy || 1;
  const a = (sx * dx + sy * dy) / den;
  const b = (sx * dy - sy * dx) / den;
  return [a, b, -b, a, d0.x - (a * s0.x - b * s0.y), d0.y - (b * s0.x + a * s0.y)];
}

/** Affine from three point pairs. */
export function affine3(s: P[], d: P[]): Mat {
  const [p0, p1, p2] = s;
  const det = (p1.x - p0.x) * (p2.y - p0.y) - (p2.x - p0.x) * (p1.y - p0.y) || 1e-9;
  const solve = (v0: number, v1: number, v2: number) => {
    const a = ((v1 - v0) * (p2.y - p0.y) - (v2 - v0) * (p1.y - p0.y)) / det;
    const c = ((p1.x - p0.x) * (v2 - v0) - (p2.x - p0.x) * (v1 - v0)) / det;
    return [a, c, v0 - a * p0.x - c * p0.y];
  };
  const [a, c, e] = solve(d[0].x, d[1].x, d[2].x);
  const [b, dd, f] = solve(d[0].y, d[1].y, d[2].y);
  return [a, b, c, dd, e, f];
}

export function apply(m: Mat, p: P): P {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

export type FitTweak = {
  /** Hairline offset in % of face height: + moves the piece down, − up. */
  lift: number;
  /** Size multiplier. */
  size: number;
  /** Sideways shift in % of face width: + towards the image right. */
  dx?: number;
  /** Extra tilt in degrees, around the hairline. */
  roll?: number;
};

/** The shopper's adjustment on top of what was learned for this kind of product. */
export function withLearned(kind: FitKind, t: FitTweak): Required<FitTweak> {
  const L = PLACEMENT[kind] ?? { lift: 0, size: 1, dx: 0, roll: 0 };
  return { lift: L.lift + t.lift, size: L.size * t.size, dx: L.dx + (t.dx ?? 0), roll: L.roll + (t.roll ?? 0) };
}

/**
 * Where the product goes on the shopper: the transform from product-photo pixels to
 * shopper-image pixels. `lm` are face-mesh landmarks in shopper pixels.
 */
export function fitTransform(fit: ProductFit, lm: P[], hairline: Hairline, user: FitTweak = { lift: 0, size: 1 }, learned = true): Mat {
  const tweak = learned ? withLearned(fit.kind, user) : { lift: user.lift, size: user.size, dx: user.dx ?? 0, roll: user.roll ?? 0 };
  const base = baseTransform(fit, lm, hairline, tweak);
  // Learned / requested sideways shift and tilt, applied around the hairline.
  if (!tweak.dx && !tweak.roll) return base;
  const { ux, uy, faceW } = faceFrame(lm);
  const r = ((tweak.roll ?? 0) * Math.PI) / 180;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  const H = hairline.point;
  const sx = (ux * (tweak.dx ?? 0) * faceW) / 100;
  const sy = (uy * (tweak.dx ?? 0) * faceW) / 100;
  // p -> R(p - H) + H + shift
  const R: Mat = [c, sn, -sn, c, H.x - c * H.x + sn * H.y + sx, H.y - sn * H.x - c * H.y + sy];
  return compose(R, base);
}

/** a after b: p -> a(b(p)). */
export function compose(a: Mat, b: Mat): Mat {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function baseTransform(fit: ProductFit, lm: P[], hairline: Hairline, tweak: Required<FitTweak>): Mat {
  const { ux, uy, vx, vy, faceW, faceH } = faceFrame(lm);
  const eL = mid(lm[LM.eyeLOuter], lm[LM.eyeLInner]);
  const eR = mid(lm[LM.eyeRInner], lm[LM.eyeROuter]);
  const down = (tweak.lift / 100) * faceH;
  const H = { x: hairline.point.x + vx * down, y: hairline.point.y + vy * down };
  const s = tweak.size;
  const along = (p: P, k: number, v: number): P => ({ x: p.x + ux * k + vx * v, y: p.y + uy * k + vy * v });

  if (fit.kind === "wig") {
    // Hairline on hairline; the wig's width (head + hair volume) on the shopper's head plus the
    // same volume. One uniform scale, so the wig keeps its own shape.
    const pa = fit.anchors;
    const pw = Math.hypot(pa[2].x - pa[1].x, pa[2].y - pa[1].y) || 1;
    const target = faceW * 1.22 * s;
    const k = target / pw;
    const drop = (mid(pa[1], pa[2]).y - pa[0].y) * k;
    // The face opening (anchor 0) goes over the face; hair may hang unevenly around it.
    const c = along(H, (mid(pa[1], pa[2]).x - pa[0].x) * k, drop);
    return similarity2(pa[1], pa[2], along(c, -target / 2, 0), along(c, target / 2, 0));
  }
  if (fit.kind === "hat") {
    // A cap band rests a couple of centimetres above the brows, over the hairline, and wraps the head.
    const band = along(H, 0, faceH * 0.18);
    const half = faceW * 0.6 * s;
    return similarity2(fit.anchors[0], fit.anchors[1], along(band, -half, 0), along(band, half, 0));
  }
  if (fit.kind === "glasses") {
    const iL = lm[LM.irisL] ?? eL;
    const iR = lm[LM.irisR] ?? eR;
    const a = iL.x <= iR.x ? iL : iR;
    const b = iL.x <= iR.x ? iR : iL;
    const c = mid(a, b);
    const half = (Math.hypot(b.x - a.x, b.y - a.y) / 2) * s;
    return similarity2(fit.anchors[0], fit.anchors[1], along(c, -half, down * 0.3), along(c, half, down * 0.3));
  }
  return similarity2(fit.anchors[0], fit.anchors[1], along(H, -faceW * 0.6 * s, -faceH * 0.1), along(H, faceW * 0.6 * s, -faceH * 0.1));
}

/**
 * The part of the face hair must never cover: eyes, nose, mouth and cheeks. A fringe may fall
 * over the forehead down to the brows. Ellipse in shopper pixels, with its tilt.
 */
export function faceGuard(lm: P[]): { cx: number; cy: number; rx: number; ry: number; angle: number } {
  const L = lm[LM.cheekL];
  const R = lm[LM.cheekR];
  const brow = lm[LM.browsMid];
  const chin = lm[LM.chin];
  const faceW = Math.hypot(R.x - L.x, R.y - L.y);
  const eL = mid(lm[LM.eyeLOuter], lm[LM.eyeLInner]);
  const eR = mid(lm[LM.eyeRInner], lm[LM.eyeROuter]);
  const a = eL.x <= eR.x ? Math.atan2(eR.y - eL.y, eR.x - eL.x) : Math.atan2(eL.y - eR.y, eL.x - eR.x);
  const top = { x: brow.x, y: brow.y };
  const len = Math.hypot(chin.x - top.x, chin.y - top.y);
  return { cx: (top.x + chin.x) / 2, cy: (top.y + chin.y) / 2, rx: faceW * 0.43, ry: len * 0.56, angle: a };
}

function mid(a: P, b: P): P {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** Product pixels with the removed parts made transparent, softened at the edge. */
export function maskedRGBA(img: Img, mask: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const { width: w, height: h } = img;
  const out = new Uint8ClampedArray(img.data);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mask[i]) {
        // One-pixel soft edge.
        let edge = 0;
        if (x > 0 && !mask[i - 1]) edge++;
        if (x < w - 1 && !mask[i + 1]) edge++;
        if (y > 0 && !mask[i - w]) edge++;
        if (y < h - 1 && !mask[i + w]) edge++;
        out[i * 4 + 3] = edge ? 150 : 255;
      } else {
        out[i * 4 + 3] = 0;
      }
    }
  }
  return out;
}

/** Which fitting a product category uses; null when the 3D engine handles it better. */
export function fitKindFor(category: string): FitKind | null {
  if (category === "wig") return "wig";
  if (category === "hat") return "hat";
  if (category === "glasses") return "glasses";
  return null;
}
