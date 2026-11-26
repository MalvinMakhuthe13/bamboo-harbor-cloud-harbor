/**
 * Clothes from a flat-lay product photo, worn live on the shopper's body.
 *
 * This is the classic try-on recipe written from the papers, not borrowed code:
 * 1. Read the garment: cut it out, find collar, shoulder seams, body column and each sleeve
 *    (the geometric-matching stage of VITON / CP-VTON, with measured landmarks instead of
 *    a learned matcher).
 * 2. Fit the body to the shopper's pose: shoulders, torso length and lean (affine).
 * 3. Skin the sleeves to the arms like a game character's mesh (linear blend skinning with
 *    an upper-arm and a forearm bone), so sleeves follow raised or bent arms.
 * 4. live-render.ts then lays the shopper's own folds and light over it (shading
 *    transfer), puts hands, hair and chin in front, and paints their old top out.
 *
 * Pure functions over RGBA buffers; tested on the real product photos.
 */
import { closeMask } from "../spaces/pixels.ts";
import { bbox, cutout, fillHoles, keepBig, type Img, type Mat, type P } from "./photo-fit.ts";
import { clamp } from "./realism-core.ts";

export type Sleeve = {
  /** Where the sleeve joins the body (garment pixels). */
  root: P;
  /** Unit direction down the sleeve as it lies in the photo. */
  dir: P;
  /** Length from root to cuff, pixels. */
  length: number;
  /** Flat width across the sleeve, pixels (about half its circumference). */
  width: number;
};

export type GarmentFit = {
  /** Per pixel: 0 empty, 1 body, 2 image-left sleeve, 3 image-right sleeve. */
  part: Uint8Array;
  /** Outline length over √area: about 4–6 for a clean cut-out, much more when it failed. */
  ragged: number;
  width: number;
  height: number;
  mask: Uint8Array;
  /** Top of the collar, centre. */
  neck: P;
  shoulderL: P;
  shoulderR: P;
  /** Centre line of the body column and its half width. */
  cx: number;
  torsoHalf: number;
  hemY: number;
  /** Row where short sleeves end and the body starts (null when sleeves hang alongside). */
  armpitY: number | null;
  sleeveL: Sleeve | null;
  sleeveR: Sleeve | null;
};

/** MediaPipe pose landmark indices. */
export const POSE = { shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16, hipL: 23, hipR: 24 } as const;

export type PosePoint = P & { visibility?: number };

export function prepareGarment(img: Img): GarmentFit | null {
  const { width: w, height: h } = img;
  let mask = cutout(img, { tolerance: 0.55 });
  // Pale fabric on a pale backdrop leaves cracks: close them, then fill what is enclosed.
  mask = fillHoles(closeMask(keepBig(mask, w, h, 0.05), w, h, Math.max(3, Math.round(Math.min(w, h) / 70))), w, h);
  mask = keepBig(mask, w, h, 0.25);
  // Pull the outline in by a pixel or two so no rim of backdrop rides along as a halo.
  for (let pass = 0; pass < Math.max(1, Math.round(Math.min(w, h) / 400)); pass++) {
    const next = new Uint8Array(mask);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (mask[i] && (!mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w])) next[i] = 0;
      }
    mask = next;
  }
  const box = bbox(mask, w, h);
  if (!box || box.x1 - box.x0 < w * 0.15 || box.y1 - box.y0 < h * 0.15) return null;
  const H = box.y1 - box.y0;
  const extents = (y: number): [number, number] | null => {
    const yy = Math.round(clamp(y, 0, h - 1));
    let l = -1;
    let r = -1;
    for (let x = box.x0; x <= box.x1; x++) {
      if (!mask[yy * w + x]) continue;
      if (l < 0) l = x;
      r = x;
    }
    return l < 0 ? null : [l, r];
  };
  // Collar: the topmost garment row.
  const neckY = box.y0;
  // Shoulder seams: the full width a little below the top.
  const ys = box.y0 + H * 0.1;
  const sr = extents(ys);
  if (!sr) return null;
  const shoulderHalf = (sr[1] - sr[0]) / 2;
  const cx = (sr[0] + sr[1]) / 2;
  // The run through the centre line on a row (an open neckline is bridged).
  const run = (y: number): [number, number] | null => {
    const yy = Math.round(clamp(y, 0, h - 1));
    let x = Math.round(cx);
    if (!mask[yy * w + x]) {
      let found = -1;
      for (let d = 1; d < shoulderHalf * 0.5 && found < 0; d++) {
        if (mask[yy * w + x + d]) found = x + d;
        else if (mask[yy * w + x - d]) found = x - d;
      }
      if (found < 0) return null;
      x = found;
    }
    let l = x;
    let r = x;
    while (l > 0 && mask[yy * w + l - 1]) l--;
    while (r < w - 1 && mask[yy * w + r + 1]) r++;
    return [l, r];
  };
  // Armpit: where the width profile drops sharply (sleeves sticking out end there).
  const prof: { y: number; half: number }[] = [];
  for (let y = box.y0 + H * 0.1; y < box.y0 + H * 0.9; y += Math.max(1, H / 100)) {
    const r = run(y);
    if (r) prof.push({ y, half: Math.max(0, Math.min(cx - r[0], r[1] - cx)) });
  }
  let armpitY = -1;
  let bestDrop = 0;
  const win = Math.max(2, Math.round(prof.length * 0.05));
  for (let i = 0; i + win < prof.length; i++) {
    if (prof[i].y > box.y0 + H * 0.6) break;
    const drop = prof[i].half - prof[i + win].half;
    if (drop > bestDrop) {
      bestDrop = drop;
      armpitY = prof[i + win].y;
    }
  }
  const sticksOut = bestDrop > shoulderHalf * 0.1;
  const below = prof.filter((q) => q.y > (sticksOut ? armpitY : box.y0 + H * 0.45) && q.y < box.y0 + H * 0.85).map((q) => q.half);
  below.sort((a, b) => a - b);
  const median = below.length ? below[Math.floor(below.length / 2)] : shoulderHalf * 0.85;
  // Sleeves lying alongside the body join the run, so cap the body at the shoulders.
  const torsoHalf = clamp(sticksOut ? median : Math.min(median, shoulderHalf * 0.84), shoulderHalf * 0.55, sticksOut ? shoulderHalf * 1.3 : shoulderHalf * 0.98);
  // Dropped-shoulder tees are wider than their top slope: the seam is where the outline
  // first reaches the body's width.
  let seamY = ys;
  if (sticksOut && torsoHalf > shoulderHalf) {
    for (let y = ys; y < armpitY; y++) {
      const e = extents(y);
      if (e && Math.min(cx - e[0], e[1] - cx) >= torsoHalf * 0.97) {
        seamY = y;
        break;
      }
    }
  }
  // Sleeves hanging alongside widen the top row; the real seam is just past the body.
  const seamHalf = sticksOut ? Math.max(shoulderHalf, torsoHalf) : Math.min(shoulderHalf, torsoHalf * 1.08);
  const sleeveTop = ys;

  const sleeveBottom = sticksOut ? armpitY - H * 0.01 : box.y1;

  // Hem: the lowest row whose centre is garment.
  let hemY = box.y1;
  for (let y = box.y1; y > box.y0; y--) {
    if (mask[y * w + Math.round(cx)]) {
      hemY = y;
      break;
    }
  }

  const shoulderL = { x: cx - seamHalf, y: seamY };
  const shoulderR = { x: cx + seamHalf, y: seamY };
  const sleeve = (side: -1 | 1): Sleeve | null => {
    // Sleeve pixels: outside the body column on this side.
    let sx = 0;
    let sy = 0;
    let n = 0;
    const edge = torsoHalf * 1.06;
    const pts: P[] = [];
    const step = Math.max(1, Math.round(Math.min(w, h) / 220));
    for (let y = Math.round(sleeveTop); y <= sleeveBottom; y += step) {
      for (let x = box.x0; x <= box.x1; x += step) {
        if (!mask[y * w + x]) continue;
        const d = (x - cx) * side;
        if (d <= edge) continue;
        sx += x;
        sy += y;
        n++;
        pts.push({ x, y });
      }
    }
    if (n < 30) return null;
    const root = sticksOut ? { x: cx + side * torsoHalf, y: seamY } : { x: cx + side * torsoHalf, y: ys + (shoulderHalf - torsoHalf) * 0.3 };
    const cen = { x: sx / n, y: sy / n };
    let dx = cen.x - root.x;
    let dy = cen.y - root.y;
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl;
    dy /= dl;
    // Cuff: far from the root and far out from the body (so a tee's cuff wins over the
    // armpit end of the sleeve).
    const score = (p: P) => Math.hypot(p.x - root.x, p.y - root.y) + 2 * Math.max(0, (p.x - cx) * side - torsoHalf);
    let best = 0;
    for (const p of pts) best = Math.max(best, score(p));
    let ex = 0;
    let ey = 0;
    let m = 0;
    let far = 0;
    for (const p of pts) {
      if (score(p) > best * 0.9) {
        far = Math.max(far, Math.hypot(p.x - root.x, p.y - root.y));
        ex += p.x;
        ey += p.y;
        m++;
      }
    }
    if (m) {
      const ux = ex / m - root.x;
      const uy = ey / m - root.y;
      const ul = Math.hypot(ux, uy) || 1;
      dx = ux / ul;
      dy = uy / ul;
      far = Math.max(far, ul);
    }
    // Width across the sleeve: the spread of its pixels either side of the axis.
    const across: number[] = [];
    for (const p of pts) {
      const t = (p.x - root.x) * dx + (p.y - root.y) * dy;
      if (t > far * 0.3 && t < far * 0.8) across.push((p.x - root.x) * -dy + (p.y - root.y) * dx);
    }
    across.sort((a, b) => a - b);
    const width = across.length > 4 ? across[Math.floor(across.length * 0.95)] - across[Math.floor(across.length * 0.05)] : far * 0.4;
    return { root, dir: { x: dx, y: dy }, length: far, width };
  };

  // A clean flat-lay cut-out has a smooth outline; a failed one is ragged and holed.
  let edge = 0;
  let area = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      area++;
      if (!mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) edge++;
    }
  }
  const ragged = edge / Math.sqrt(Math.max(1, area));
  // Split into parts that move on their own: body (1), image-left sleeve (2), right (3).
  const part = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const out = Math.abs(x - cx) - torsoHalf * 1.02;
      part[i] = out > 0 && y >= sleeveTop && y <= sleeveBottom ? (x < cx ? 2 : 3) : 1;
    }
  }
  // Too ragged to wear convincingly (pale fabric on a pale backdrop, busy shot).
  if (ragged > 5.5) return null;
  return {
    part,
    ragged,
    width: w,
    height: h,
    mask,
    neck: { x: cx, y: neckY },
    armpitY: sticksOut ? armpitY : null,
    shoulderL,
    shoulderR,
    cx,
    torsoHalf,
    hemY,
    sleeveL: sleeve(-1),
    sleeveR: sleeve(1),
  };
}

export type BodyFrame = {
  /** Outer shoulder points (seam positions) on screen, image-left first. */
  sL: P;
  sR: P;
  hipMid: P;
  elbowL: P | null;
  elbowR: P | null;
  wristL: P | null;
  wristR: P | null;
  shoulderW: number;
  /** The shoulder joints themselves (the arm's axis starts here, inside the seam). */
  jL: P;
  jR: P;
};

/**
 * The shopper's body from pose landmarks (pixels). Pose joints sit inside the body; a
 * shoulder seam is about 12% of the shoulder span further out.
 */
export function bodyFrame(pose: PosePoint[]): BodyFrame | null {
  const a = pose[POSE.shoulderL];
  const b = pose[POSE.shoulderR];
  const ha = pose[POSE.hipL];
  const hb = pose[POSE.hipR];
  if (!a || !b) return null;
  // Image-left first, and keep each arm with its shoulder.
  const leftIsA = a.x <= b.x;
  const sl = leftIsA ? a : b;
  const sr = leftIsA ? b : a;
  const vis = (p?: PosePoint) => (p && (p.visibility ?? 1) > 0.35 ? p : null);
  const eL = vis(pose[leftIsA ? POSE.elbowL : POSE.elbowR]);
  const eR = vis(pose[leftIsA ? POSE.elbowR : POSE.elbowL]);
  const wL = vis(pose[leftIsA ? POSE.wristL : POSE.wristR]);
  const wR = vis(pose[leftIsA ? POSE.wristR : POSE.wristL]);
  const span = Math.hypot(sr.x - sl.x, sr.y - sl.y) || 1;
  const ux = (sr.x - sl.x) / span;
  const uy = (sr.y - sl.y) / span;
  const out = span * 0.12;
  const mid = { x: (sl.x + sr.x) / 2, y: (sl.y + sr.y) / 2 };
  let hipMid: P;
  if (ha && hb && (ha.visibility ?? 1) > 0.3 && (hb.visibility ?? 1) > 0.3) hipMid = { x: (ha.x + hb.x) / 2, y: (ha.y + hb.y) / 2 };
  else hipMid = { x: mid.x - uy * span * 1.45, y: mid.y + ux * span * 1.45 }; // typical torso length
  return {
    sL: { x: sl.x - ux * out, y: sl.y - uy * out },
    sR: { x: sr.x + ux * out, y: sr.y + uy * out },
    hipMid,
    elbowL: eL,
    elbowR: eR,
    wristL: wL,
    wristR: wR,
    shoulderW: span * 1.24,
    jL: { x: sl.x, y: sl.y },
    jR: { x: sr.x, y: sr.y },
  };
}

export type GarmentTweak = { size: number; length: number };

/**
 * Body transform: garment shoulder seams onto the shopper's, and the garment's own drop
 * from shoulders to hips onto the shopper's torso (length and lean).
 */
export function bodyTransform(g: GarmentFit, b: BodyFrame, tweak: GarmentTweak = { size: 1, length: 1 }): Mat {
  const gMid = { x: (g.shoulderL.x + g.shoulderR.x) / 2, y: (g.shoulderL.y + g.shoulderR.y) / 2 };
  const gSpan = Math.hypot(g.shoulderR.x - g.shoulderL.x, g.shoulderR.y - g.shoulderL.y) || 1;
  const pSpan = Math.hypot(b.sR.x - b.sL.x, b.sR.y - b.sL.y) || 1;
  const pMid = { x: (b.sL.x + b.sR.x) / 2, y: (b.sL.y + b.sR.y) / 2 };
  const torso = Math.hypot(b.hipMid.x - pMid.x, b.hipMid.y - pMid.y);
  // The shopper's shoulder-to-hip drop in garment pixels.
  const drop = (torso / pSpan) * gSpan;
  const s = tweak.size;
  const halfG = gSpan / 2;
  const src = [
    { x: gMid.x - halfG, y: gMid.y },
    { x: gMid.x + halfG, y: gMid.y },
    { x: gMid.x, y: gMid.y + drop },
  ];
  const pc = pMid;
  const dst = [
    { x: pc.x + (b.sL.x - pc.x) * s, y: pc.y + (b.sL.y - pc.y) * s },
    { x: pc.x + (b.sR.x - pc.x) * s, y: pc.y + (b.sR.y - pc.y) * s },
    { x: pc.x + (b.hipMid.x - pc.x) * tweak.length, y: pc.y + (b.hipMid.y - pc.y) * tweak.length },
  ];
  return affine(src, dst);
}

function affine(s: P[], d: P[]): Mat {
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

const ap = (m: Mat, p: P): P => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const rot = (p: P, c: P, a: number): P => {
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  const x = p.x - c.x;
  const y = p.y - c.y;
  return { x: c.x + x * cs - y * sn, y: c.y + x * sn + y * cs };
};
const ang = (v: P) => Math.atan2(v.y, v.x);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};

export type GarmentGrid = { cols: number; rows: number; src: P[]; dst: P[]; torso: P[] };

/**
 * Where every point of the garment photo lands on the shopper: body affine, then each sleeve
 * rotated with the upper arm about the shoulder and with the forearm about the elbow,
 * blended smoothly into the body at the armhole.
 */
export function garmentGrid(g: GarmentFit, b: BodyFrame, tweak?: GarmentTweak, cols = 24, rows = 28, only: "all" | "body" | "L" | "R" = "all"): GarmentGrid {
  const m = bodyTransform(g, b, tweak);
  const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const side = (sl: Sleeve | null, shoulder: P, elbow: P | null, wrist: P | null, joint: P) => {
    if (!sl || !elbow) return null;
    const rootS = ap(m, sl.root);
    const upper = Math.hypot(elbow.x - shoulder.x, elbow.y - shoulder.y) / scale; // garment px
    const restDir = { x: ap(m, { x: sl.root.x + sl.dir.x, y: sl.root.y + sl.dir.y }).x - rootS.x, y: ap(m, { x: sl.root.x + sl.dir.x, y: sl.root.y + sl.dir.y }).y - rootS.y };
    const a1 = clamp(wrap(ang({ x: elbow.x - rootS.x, y: elbow.y - rootS.y }) - ang(restDir)), -2.2, 2.2);
    const elbowAfter = rot(ap(m, { x: sl.root.x + sl.dir.x * upper, y: sl.root.y + sl.dir.y * upper }), rootS, a1);
    let a2 = 0;
    if (wrist && sl.length > upper * 1.1) {
      a2 = wrap(ang({ x: wrist.x - elbow.x, y: wrist.y - elbow.y }) - ang({ x: elbowAfter.x - rootS.x, y: elbowAfter.y - rootS.y }));
    }
    // A flat sleeve is about half its circumference wide; on the arm it wraps round, so it
    // narrows to roughly 1.5 × the arm's visible width, centred on the arm's axis.
    const restLen = Math.hypot(restDir.x, restDir.y) || 1;
    const ud = { x: restDir.x / restLen, y: restDir.y / restLen };
    const un = { x: -ud.y, y: ud.x };
    const armW = b.shoulderW * 0.2;
    const squeeze = clamp((armW * 1.5) / Math.max(1, sl.width * scale), 0.45, 1);
    const shift = { x: (joint.x - shoulder.x) * 0.7, y: (joint.y - shoulder.y) * 0.7 };
    return { sl, rootS, upper, a1, a2, elbowAfter, elbow, ud, un, squeeze, shift };
  };
  const L = side(g.sleeveL, b.sL, b.elbowL, b.wristL, b.jL);
  const R = side(g.sleeveR, b.sR, b.elbowR, b.wristR, b.jR);
  const band = Math.max(4, g.torsoHalf * 0.3);

  const box = bbox(g.mask, g.width, g.height) ?? { x0: 0, y0: 0, x1: g.width - 1, y1: g.height - 1 };
  const x0 = box.x0 - 2;
  const y0 = box.y0 - 2;
  const W = box.x1 - box.x0 + 4;
  const H = box.y1 - box.y0 + 4;
  const src: P[] = [];
  const dst: P[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const p = { x: x0 + (i / cols) * W, y: y0 + (j / rows) * H };
      src.push(p);
      let q = ap(m, p);
      const s = only === "body" ? null : only === "L" ? L : only === "R" ? R : p.x < g.cx ? L : R;
      if (s && only !== "all") {
        // A sleeve drawn on its own turns as one piece with the arm.
        const along = (p.x - s.sl.root.x) * s.sl.dir.x + (p.y - s.sl.root.y) * s.sl.dir.y;
        // Wrap: narrow the sleeve about its own axis (fully from a little past the root).
        const dq = { x: q.x - s.rootS.x, y: q.y - s.rootS.y };
        const ta = dq.x * s.ud.x + dq.y * s.ud.y;
        const tn = dq.x * s.un.x + dq.y * s.un.y;
        const sq = 1 + (s.squeeze - 1) * smooth(ta / (s.sl.width * scale * 0.6));
        const wrapped = { x: s.rootS.x + s.ud.x * ta + s.un.x * tn * sq, y: s.rootS.y + s.ud.y * ta + s.un.y * tn * sq };
        let r = rot(wrapped, s.rootS, s.a1);
        const ws = smooth(ta / (s.sl.width * scale * 0.6));
        r = { x: r.x + s.shift.x * ws, y: r.y + s.shift.y * ws };
        if (s.a2) {
          const wf = smooth((along - s.upper * 0.85) / (s.upper * 0.3));
          if (wf > 0) {
            const moved = { x: r.x + (s.elbow.x - s.elbowAfter.x), y: r.y + (s.elbow.y - s.elbowAfter.y) };
            const turned = rot(moved, s.elbow, s.a2);
            r = { x: r.x + (turned.x - r.x) * wf, y: r.y + (turned.y - r.y) * wf };
          }
        }
        q = r;
      } else if (s) {
        const out = Math.abs(p.x - g.cx) - g.torsoHalf;
        // Inside the armhole region the body wins; out along the sleeve the arm wins.
        const along = (p.x - s.sl.root.x) * s.sl.dir.x + (p.y - s.sl.root.y) * s.sl.dir.y;
        // A short sleeve ends at the armpit: the body below it never turns with the arm.
        const above = g.armpitY == null ? 1 : smooth((g.armpitY - p.y) / (band * 1.6));
        const w = smooth(out / band + 0.5) * smooth(along / (band * 1.5) + 0.3) * above;
        if (w > 0) {
          let r = rot(q, s.rootS, s.a1);
          if (s.a2) {
            const wf = smooth((along - s.upper * 0.85) / (s.upper * 0.3));
            if (wf > 0) {
              // forearm: carried to the real elbow, then turned with the forearm
              const moved = { x: r.x + (s.elbow.x - s.elbowAfter.x), y: r.y + (s.elbow.y - s.elbowAfter.y) };
              const turned = rot(moved, s.elbow, s.a2);
              r = { x: r.x + (turned.x - r.x) * wf, y: r.y + (turned.y - r.y) * wf };
            }
          }
          q = { x: q.x + (r.x - q.x) * w, y: q.y + (r.y - q.y) * w };
        }
      }
      dst.push(q);
    }
  }
  // The torso panel on screen (for hand occlusion): shoulders and hem corners.
  const torso = [
    ap(m, { x: g.cx - g.torsoHalf, y: g.shoulderL.y }),
    ap(m, { x: g.cx + g.torsoHalf, y: g.shoulderR.y }),
    ap(m, { x: g.cx + g.torsoHalf, y: g.hemY }),
    ap(m, { x: g.cx - g.torsoHalf, y: g.hemY }),
  ];
  return { cols, rows, src, dst, torso };
}
