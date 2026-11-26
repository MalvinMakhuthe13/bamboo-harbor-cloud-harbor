/**
 * What makes a try-on read as real rather than as a sticker, in pure functions (no DOM):
 *
 * - steady: landmarks smoothed with a One Euro filter, so the piece never jitters;
 * - shaped: the flat product photo is bent around the head as it turns (a cylinder wrap),
 *   instead of sliding across the face like a sticker;
 * - alive: hair below the crown lags, swings and settles with a damped spring, and hangs
 *   with gravity when the head tilts;
 * - lit: the piece takes the room's exposure, colour and light direction;
 * - hidden: the shopper's own hair is painted out from a background plate filled by
 *   push-pull, so a short wig really replaces long hair.
 *
 * Tested in node; drawn by live-render.ts.
 */
import { affine3, faceFrame, LM, type Img, type Mat, type P } from "./photo-fit.ts";

// ---------- steady: One Euro filter ----------

/**
 * One Euro filter (Casiez et al., CHI 2012): strong smoothing when still, little lag when
 * moving fast. One filter per coordinate, cutoff driven by speed.
 */
export class OneEuro {
  private x: Float64Array | null = null;
  private dx: Float64Array | null = null;
  private t = 0;
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  constructor(minCutoff = 1.4, beta = 0.012, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset() {
    this.x = null;
    this.dx = null;
  }

  /** Smooth a whole landmark list (pixels) at time `t` seconds. Missing points pass through. */
  points(pts: P[], t: number): P[] {
    const n = pts.length;
    const raw = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
      raw[i * 2] = pts[i]?.x ?? NaN;
      raw[i * 2 + 1] = pts[i]?.y ?? NaN;
    }
    const out = this.values(raw, t);
    const res: P[] = [];
    for (let i = 0; i < n; i++) if (pts[i]) res[i] = { x: out[i * 2], y: out[i * 2 + 1] };
    return res;
  }

  values(raw: Float64Array, t: number): Float64Array {
    if (!this.x || !this.dx || this.x.length !== raw.length || t <= this.t) {
      this.x = Float64Array.from(raw);
      this.dx = new Float64Array(raw.length);
      this.t = t;
      return Float64Array.from(raw);
    }
    const dt = Math.min(0.25, t - this.t);
    this.t = t;
    const ad = alpha(this.dCutoff, dt);
    const out = new Float64Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const v = raw[i];
      const prev = this.x[i];
      if (!Number.isFinite(v)) {
        out[i] = v;
        continue;
      }
      if (!Number.isFinite(prev)) {
        this.x[i] = v;
        this.dx[i] = 0;
        out[i] = v;
        continue;
      }
      const d = (v - prev) / dt;
      const ed = this.dx[i] + ad * (d - this.dx[i]);
      this.dx[i] = ed;
      const a = alpha(this.minCutoff + this.beta * Math.abs(ed), dt);
      const x = prev + a * (v - prev);
      this.x[i] = x;
      out[i] = x;
    }
    return out;
  }
}

function alpha(cutoff: number, dt: number) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

// ---------- shaped: head pose ----------

export type HeadPose = {
  /** Turn left/right, radians; positive when the nose moves towards +x in image pixels. */
  yaw: number;
  /** Nod, radians; positive when looking down. */
  pitch: number;
  /** Tilt of the eye line, radians. */
  roll: number;
  /** Centre of the skull at eye height (pixels). */
  center: P;
  faceW: number;
  faceH: number;
  /** Unit vectors across (u) and down (v) the face. */
  u: P;
  v: P;
};

export function headPose(lm: P[]): HeadPose {
  const f = faceFrame(lm);
  const L = lm[LM.cheekL];
  const R = lm[LM.cheekR];
  const nose = lm[1];
  const chin = lm[LM.chin];
  let yaw = 0;
  let pitch = 0;
  if (L && R && nose) {
    // Where the nose tip sits between the two cheek edges, measured along the eye line.
    const span = (R.x - L.x) * f.ux + (R.y - L.y) * f.uy;
    if (Math.abs(span) > 1) {
      const t = ((nose.x - L.x) * f.ux + (nose.y - L.y) * f.uy) / span;
      yaw = Math.asin(clamp((t - 0.5) * 2 * 0.92, -0.95, 0.95)) * Math.sign(span);
    }
    // Nose tip between the eyes and the chin: about 0.42 of the way when level.
    const down = (chin.x - f.eye.x) * f.vx + (chin.y - f.eye.y) * f.vy;
    if (down > 1) {
      const r = ((nose.x - f.eye.x) * f.vx + (nose.y - f.eye.y) * f.vy) / down;
      pitch = clamp((r - 0.42) * 2.2, -0.6, 0.6);
    }
  }
  const roll = Math.atan2(f.uy, f.ux);
  // The skull's turning axis sits behind the face, about a third of a face width deep; at
  // eye height its projection is roughly the eye midpoint shifted against the turn.
  const center = { x: f.eye.x - f.ux * Math.sin(yaw) * f.faceW * 0.33, y: f.eye.y - f.uy * Math.sin(yaw) * f.faceW * 0.33 };
  return { yaw, pitch, roll, center, faceW: f.faceW, faceH: f.faceH, u: { x: f.ux, y: f.uy }, v: { x: f.vx, y: f.vy } };
}

// ---------- alive: secondary motion ----------

/**
 * Hair tips as a damped spring hanging off the head. The head moves; the tips are pulled
 * along a moment later, overshoot a little and settle. Units are face widths, so the motion
 * looks the same near and far from the camera.
 */
export class Sway {
  /** Offset of the hair tips from where the head would carry them, in face widths. */
  off: P = { x: 0, y: 0 };
  private vel: P = { x: 0, y: 0 };
  private last: P | null = null;
  private t = 0;
  stiffness: number;
  damping: number;
  constructor(stiffness = 38, damping = 7.5) {
    this.stiffness = stiffness;
    this.damping = damping;
  }

  reset() {
    this.off = { x: 0, y: 0 };
    this.vel = { x: 0, y: 0 };
    this.last = null;
    this.history = [];
  }

  private lastYaw = 0;
  /** Recent offsets, newest first, so lower hair can follow a moment later (a wave). */
  history: P[] = [];

  /** Offset as it was `ago` steps back (0 = now). */
  at(ago: number): P {
    const i = Math.min(this.history.length - 1, Math.max(0, Math.round(ago)));
    return this.history[i] ?? this.off;
  }

  /**
   * Feed the head centre (pixels), face width, time (s) and head turn (radians); returns
   * the tip offset. Turning the head whips the hair the other way.
   */
  step(center: P, faceW: number, t: number, amount = 1, yaw = 0): P {
    const w = Math.max(1, faceW);
    const pos = { x: center.x / w, y: center.y / w };
    if (!this.last || t <= this.t || t - this.t > 0.5) {
      this.last = pos;
      this.t = t;
      this.lastYaw = yaw;
      return this.off;
    }
    let dt = t - this.t;
    this.t = t;
    const move = { x: pos.x - this.last.x + (yaw - this.lastYaw) * 0.45, y: pos.y - this.last.y };
    this.lastYaw = yaw;
    this.last = pos;
    // The tips stay where they were in the world while the head moves: that is the lag.
    this.off.x -= move.x * amount;
    this.off.y -= move.y * amount * 0.6;
    // Integrate in small steps for stability at low frame rates.
    while (dt > 0) {
      const h = Math.min(dt, 1 / 120);
      dt -= h;
      const ax = -this.stiffness * this.off.x - this.damping * this.vel.x;
      const ay = -this.stiffness * this.off.y - this.damping * this.vel.y;
      this.vel.x += ax * h;
      this.vel.y += ay * h;
      this.off.x += this.vel.x * h;
      this.off.y += this.vel.y * h;
    }
    const lim = 0.35;
    this.off.x = clamp(this.off.x, -lim, lim);
    this.off.y = clamp(this.off.y, -lim * 0.5, lim * 0.5);
    this.history.unshift({ ...this.off });
    if (this.history.length > 12) this.history.length = 12;
    return this.off;
  }
}

// ---------- shaped + alive: the warp grid ----------

export type WarpOpts = {
  cols: number;
  rows: number;
  /** Row (0..1 of the art height) below which the piece is free to move: the crown for hair. */
  freeFrom: number;
  /** 0 for rigid pieces (glasses), up to 1 for long loose hair. */
  looseness: number;
  /** How much the piece wraps round the head when it turns (0 flat, 1 full cylinder). */
  wrap: number;
};

export function warpOptsFor(kind: string, artH: number, hairlineRow: number | null, hairLength = 1): WarpOpts {
  if (kind === "wig") {
    const crown = hairlineRow != null && artH > 0 ? clamp(hairlineRow / artH, 0.05, 0.6) : 0.25;
    return { cols: 8, rows: 10, freeFrom: crown, looseness: clamp(0.55 * hairLength + 0.35, 0.3, 1), wrap: 1 };
  }
  if (kind === "hat") return { cols: 8, rows: 6, freeFrom: 1, looseness: 0, wrap: 0.85 };
  if (kind === "glasses") return { cols: 8, rows: 3, freeFrom: 1, looseness: 0, wrap: 0.55 };
  return { cols: 6, rows: 6, freeFrom: 1, looseness: 0, wrap: 0.6 };
}

/**
 * Where every grid point of the product art lands on screen: the fitted transform `m`, then
 * the turn of the head (points rotate on a cylinder round the skull axis, so the near side
 * widens and the far side folds away), then the hanging and swinging of loose hair.
 */
/** Sway for a grid point: `w` 0 at the crown .. 1 at the tips, `u` 0 left .. 1 right. */
export type SwayField = P | ((w: number, u: number) => P);

export function warpGrid(m: Mat, artW: number, artH: number, pose: HeadPose, sway: SwayField, o: WarpOpts): P[] {
  const swayAt = typeof sway === "function" ? sway : () => sway;
  const pts: P[] = [];
  const R = pose.faceW * 0.62;
  const Rv = pose.faceH * 0.75;
  const { u, v, center: c } = pose;
  const yaw = pose.yaw * o.wrap;
  const pitch = pose.pitch * o.wrap * 0.5;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // Gravity: loose hair hangs back towards straight down when the head tilts.
  const hang = -pose.roll * 0.55;
  // The crown row's centre, in the head's frame: loose hair swings about it.
  const pv = { x: m[0] * artW * 0.5 + m[2] * o.freeFrom * artH + m[4], y: m[1] * artW * 0.5 + m[3] * o.freeFrom * artH + m[5] };
  const pivotX = (pv.x - c.x) * u.x + (pv.y - c.y) * u.y;
  const pivotY = (pv.x - c.x) * v.x + (pv.y - c.y) * v.y;
  for (let j = 0; j <= o.rows; j++) {
    const ty = j / o.rows;
    const w = o.looseness > 0 ? smooth(clamp((ty - o.freeFrom) / Math.max(0.05, 1 - o.freeFrom), 0, 1)) : 0;
    for (let i = 0; i <= o.cols; i++) {
      const ax = (i / o.cols) * artW;
      const ay = ty * artH;
      const p = { x: m[0] * ax + m[2] * ay + m[4], y: m[1] * ax + m[3] * ay + m[5] };
      // Into the head's frame.
      let x = (p.x - c.x) * u.x + (p.y - c.y) * u.y;
      let y = (p.x - c.x) * v.x + (p.y - c.y) * v.y;
      // Turn: a point at across-offset x on a cylinder of radius R has depth sqrt(R²-x²).
      if (yaw !== 0) {
        const s = clamp(x / R, -1, 1);
        const z = R * Math.sqrt(1 - s * s);
        x = x * cy + z * sy;
      }
      if (pitch !== 0) {
        const s = clamp(y / Rv, -1, 1);
        const z = Rv * Math.sqrt(1 - s * s) * 0.5;
        y = y * cp + z * sp;
      }
      if (w > 0) {
        const k = w * o.looseness;
        // Hang: rotate about the crown row.
        const a = hang * k;
        const rx = x - pivotX;
        const ry = y - pivotY;
        const nx = rx * Math.cos(a) - ry * Math.sin(a) + pivotX;
        const ny = rx * Math.sin(a) + ry * Math.cos(a) + pivotY;
        const sw = swayAt(w, i / o.cols);
        x = nx + sw.x * pose.faceW * k * Math.pow(w, 0.5);
        y = ny + sw.y * pose.faceW * k * Math.pow(w, 0.5);
      }
      pts.push({ x: c.x + x * u.x + y * v.x, y: c.y + x * u.y + y * v.y });
    }
  }
  return pts;
}

/** The art-space grid matching `warpGrid`. */
export function artGrid(artW: number, artH: number, o: WarpOpts): P[] {
  const pts: P[] = [];
  for (let j = 0; j <= o.rows; j++) for (let i = 0; i <= o.cols; i++) pts.push({ x: (i / o.cols) * artW, y: (j / o.rows) * artH });
  return pts;
}

/** The two triangles of every grid cell as [art, screen] affine maps. */
export function cellTriangles(src: P[], dst: P[], cols: number, rows: number): { tri: P[]; m: Mat }[] {
  const out: { tri: P[]; m: Mat }[] = [];
  const at = (i: number, j: number) => j * (cols + 1) + i;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const c = at(i, j + 1);
      const d = at(i + 1, j + 1);
      for (const [p, q, r] of [
        [a, b, d],
        [a, d, c],
      ]) {
        out.push({ tri: [dst[p], dst[q], dst[r]], m: affine3([src[p], src[q], src[r]], [dst[p], dst[q], dst[r]]) });
      }
    }
  }
  return out;
}

// ---------- lit: the room's light ----------

export type SceneLight = {
  /** Exposure gain for the piece (1 = as photographed). */
  gain: number;
  /** Per-channel white balance gains, mean 1. */
  tint: [number, number, number];
  /** -1 (lit from image left) .. 1 (lit from image right). */
  side: number;
  /** 0..1, how dark the scene is (adds softness and a little grain). */
  dim: number;
};

/**
 * Light read off the frame, independent of skin tone: exposure from the frame's bright end,
 * white balance from its brightest pixels, direction from the two halves of the face.
 */
export function sceneLight(img: Img, lm: P[]): SceneLight {
  const { data, width: w, height: h } = img;
  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 6000)));
  let n = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      hist[luma(data[i], data[i + 1], data[i + 2])]++;
      n++;
    }
  }
  const pct = (q: number) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= q * n) return v;
    }
    return 255;
  };
  const p95 = pct(0.95);
  const p90 = pct(0.9);
  let r = 0;
  let g = 0;
  let b = 0;
  let k = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const l = luma(data[i], data[i + 1], data[i + 2]);
      if (l >= p90 && l < 254) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        k++;
      }
    }
  }
  let tint: [number, number, number] = [1, 1, 1];
  if (k > 10) {
    const m = (r + g + b) / 3 / k || 1;
    // Only part of the cast is applied: the camera has already corrected some of it.
    const t = (c: number) => clamp(1 + (c / k / m - 1) * 0.6, 0.85, 1.15);
    tint = [t(r), t(g), t(b)];
  }
  // Light direction from the two cheeks.
  let side = 0;
  const L = lm[LM.cheekL];
  const R = lm[LM.cheekR];
  const nose = lm[1] ?? lm[LM.browsMid];
  if (L && R && nose) {
    const half = (a: P, bb: P) => {
      let s = 0;
      let c = 0;
      for (let t = 0.25; t <= 0.75; t += 0.05) {
        const x = Math.round(a.x + (bb.x - a.x) * t);
        const y = Math.round(a.y + (bb.y - a.y) * t);
        for (let dy = -2; dy <= 2; dy++) {
          const yy = y + dy * 2;
          if (x < 0 || yy < 0 || x >= w || yy >= h) continue;
          const i = (yy * w + x) * 4;
          s += luma(data[i], data[i + 1], data[i + 2]);
          c++;
        }
      }
      return c ? s / c : 0;
    };
    const ll = half(L, nose);
    const lr = half(R, nose);
    if (ll + lr > 20) side = clamp(((lr - ll) / (lr + ll)) * 3, -1, 1) * (R.x >= L.x ? 1 : -1);
  }
  const gain = clamp(Math.pow(Math.max(40, p95) / 235, 0.8), 0.5, 1.08);
  return { gain, tint, side, dim: clamp((150 - p95) / 110, 0, 1) };
}

function luma(r: number, g: number, b: number) {
  return Math.min(255, Math.round(0.299 * r + 0.587 * g + 0.114 * b));
}

/** Ease towards a new light reading so the piece never flickers. */
export function blendLight(a: SceneLight | null, b: SceneLight, k = 0.25): SceneLight {
  if (!a) return b;
  const mix = (x: number, y: number) => x + (y - x) * k;
  return {
    gain: mix(a.gain, b.gain),
    tint: [mix(a.tint[0], b.tint[0]), mix(a.tint[1], b.tint[1]), mix(a.tint[2], b.tint[2])],
    side: mix(a.side, b.side),
    dim: mix(a.dim, b.dim),
  };
}

// ---------- hidden: fill behind the shopper's own hair ----------

/**
 * Fill unknown pixels (alpha 0) of an RGBA plate from the known ones: push-pull
 * (Gortler et al. 1996). Halve until known pixels cover everything, then pull back up,
 * keeping known pixels exact. Smooth, fast, and good enough for background behind hair.
 */
export function pushPullFill(img: Img): Img {
  const levels: Img[] = [img];
  let cur = img;
  while (cur.width > 1 || cur.height > 1) {
    const w = Math.max(1, cur.width >> 1);
    const h = Math.max(1, cur.height >> 1);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const sx = Math.min(cur.width - 1, x * 2 + dx);
            const sy = Math.min(cur.height - 1, y * 2 + dy);
            const i = (sy * cur.width + sx) * 4;
            const wa = cur.data[i + 3] / 255;
            r += cur.data[i] * wa;
            g += cur.data[i + 1] * wa;
            b += cur.data[i + 2] * wa;
            a += wa;
          }
        }
        const o = (y * w + x) * 4;
        if (a > 0) {
          out[o] = r / a;
          out[o + 1] = g / a;
          out[o + 2] = b / a;
          out[o + 3] = Math.min(255, a * 255);
        }
      }
    }
    cur = { data: out, width: w, height: h };
    levels.push(cur);
    if (w === 1 && h === 1) break;
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l];
    const coarse = levels[l + 1];
    const d = fine.data;
    for (let y = 0; y < fine.height; y++) {
      for (let x = 0; x < fine.width; x++) {
        const i = (y * fine.width + x) * 4;
        const a = d[i + 3] / 255;
        if (a >= 1) continue;
        // Bilinear from the coarser level, so filled areas are smooth rather than blocky.
        const fx = clamp((x + 0.5) / 2 - 0.5, 0, coarse.width - 1);
        const fy = clamp((y + 0.5) / 2 - 0.5, 0, coarse.height - 1);
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(coarse.width - 1, x0 + 1);
        const y1 = Math.min(coarse.height - 1, y0 + 1);
        const tx = fx - x0;
        const ty = fy - y0;
        const cd = coarse.data;
        const q = (xx: number, yy: number) => (yy * coarse.width + xx) * 4;
        for (let c = 0; c < 3; c++) {
          const top = cd[q(x0, y0) + c] * (1 - tx) + cd[q(x1, y0) + c] * tx;
          const bot = cd[q(x0, y1) + c] * (1 - tx) + cd[q(x1, y1) + c] * tx;
          d[i + c] = d[i + c] * a + (top * (1 - ty) + bot * ty) * (1 - a);
        }
        d[i + 3] = 255;
      }
    }
  }
  return img;
}

// ---------- a personal piece from a photoreal render ----------

/**
 * After the GPU server has drawn the shopper really wearing the piece, keep only what it
 * added (the new hair, the hat) so it can be worn live: pixels that differ from the original
 * photo, inside the head region, outside the face. Returns an alpha mask (0..255).
 */
export function addedRegion(before: Img, after: Img, lm: P[], kind: string): Uint8Array {
  const { width: w, height: h } = before;
  const out = new Uint8Array(w * h);
  const pose = headPose(lm);
  const g = pose;
  const top = kind === "glasses" ? 0.55 : kind === "hat" ? 1.1 : 1.0;
  const bottom = kind === "glasses" ? 0.35 : kind === "hat" ? 0.1 : 1.6;
  const halfW = kind === "glasses" ? 0.62 : kind === "hat" ? 0.85 : 1.05;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - g.center.x;
      const dy = y - g.center.y;
      const a = (dx * g.u.x + dy * g.u.y) / g.faceW;
      const b = (dx * g.v.x + dy * g.v.y) / g.faceH;
      if (Math.abs(a) > halfW || b < -top || b > bottom) continue;
      const i = (y * w + x) * 4;
      const d =
        Math.abs(before.data[i] - after.data[i]) + Math.abs(before.data[i + 1] - after.data[i + 1]) + Math.abs(before.data[i + 2] - after.data[i + 2]);
      out[y * w + x] = d > 60 ? 255 : d > 30 ? Math.round(((d - 30) / 30) * 255) : 0;
    }
  }
  // Clean speckle: a pixel stays only if most of its neighbourhood changed too.
  const clean = new Uint8Array(w * h);
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      let s = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) s += out[(y + dy) * w + x + dx];
      clean[y * w + x] = s / 25 > 110 ? Math.min(255, out[y * w + x] + 60) : 0;
    }
  }
  return clean;
}

function smooth(t: number) {
  return t * t * (3 - 2 * t);
}

export function clamp(v: number, a: number, b: number) {
  return v < a ? a : v > b ? b : v;
}
