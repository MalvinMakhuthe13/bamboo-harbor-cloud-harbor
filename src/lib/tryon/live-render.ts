/**
 * Draws a piece into the shopper's camera frame so it belongs there: bent round the head,
 * swinging with motion, lit by the room, shadowing the skin under it, tucked behind hands and
 * fringes, and (for wigs) with the shopper's own hair painted out from behind.
 */
import { compose, faceFrame, faceGuard, fitTransform, similarity2, LM, type FitKind, type FitTweak, type Hairline, type Mat, type P } from "@/lib/tryon/photo-fit";
import {
  artGrid,
  blendLight,
  cellTriangles,
  clamp,
  headPose,
  OneEuro,
  pushPullFill,
  sceneLight,
  Sway,
  warpGrid,
  warpOptsFor,
  type HeadPose,
  type SceneLight,
} from "@/lib/tryon/realism-core";
import { SEG, type Labels } from "@/lib/tryon/segment";
import type { Prepared } from "@/lib/tryon/photo-layer";

/** Anything wearable: a cut-out product photo, or a personal piece from a photoreal render. */
export type Piece = {
  key: string;
  kind: FitKind;
  art: HTMLCanvasElement;
  /** Row of the art where loose hair starts (the wig's hairline), if known. */
  crownRow: number | null;
  place: (lm: P[], hairline: Hairline, tweak: FitTweak) => Mat;
};

export function pieceFromProduct(key: string, p: Prepared): Piece {
  return {
    key,
    kind: p.fit.kind,
    art: p.art,
    crownRow: p.fit.kind === "wig" ? p.fit.anchors[0]?.y ?? null : null,
    place: (lm, hl, tw) => fitTransform(p.fit, lm, hl, tw),
  };
}

/**
 * A piece cut from a photoreal render of this shopper: it already has their head's shape and
 * light. It is carried by the eye corners from the photo it was made on to the live face.
 */
export function personalPiece(key: string, kind: FitKind, art: HTMLCanvasElement, lm0: P[]): Piece {
  const a0 = lm0[LM.eyeLOuter];
  const b0 = lm0[LM.eyeROuter];
  const f0 = faceFrame(lm0);
  const crown = kind === "wig" ? f0.eye.y - f0.faceH * 0.39 : null;
  return {
    key,
    kind,
    art,
    crownRow: crown,
    place: (lm, _hl, tw) => {
      const base = similarity2(a0, b0, lm[LM.eyeLOuter], lm[LM.eyeROuter]);
      const f = faceFrame(lm);
      const s = tw.size;
      const lift = (tw.lift / 100) * f.faceH;
      // size about the eyes, then move along the face's down direction
      const S: Mat = [s, 0, 0, s, f.eye.x * (1 - s) + f.vx * lift, f.eye.y * (1 - s) + f.vy * lift];
      return compose(S, base);
    },
  };
}

type Canvas = HTMLCanvasElement;
const mk = () => document.createElement("canvas");
function fit(c: Canvas, w: number, h: number) {
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

export class LiveRenderer {
  private euro = new OneEuro();
  private sway = new Sway();
  private light: SceneLight | null = null;
  private pieceKey = "";
  private layer = mk();
  private shadow = mk();
  private copy = mk();
  private occ = mk();
  private person = mk();
  private hair = mk();
  private plate = mk();
  private plateFilled = mk();
  private small = mk();
  private plateData: ImageData | null = null;
  private labelsSeen: Labels | null = null;
  private frameNo = 0;
  /** Off for screenshots in tests that want the bare fit. */
  realism = true;

  reset() {
    this.euro.reset();
    this.sway.reset();
    this.light = null;
    this.plateData = null;
  }

  /**
   * Draw `piece` onto `ctx` (same pixel space as `lm`). `frame` is the picture underneath
   * (video or still), read at low resolution for light and the hair plate. `labels` are the
   * latest segmentation of that frame, if any.
   */
  draw(
    ctx: CanvasRenderingContext2D,
    frame: CanvasImageSource,
    piece: Piece,
    rawLm: P[],
    hairline: Hairline,
    tweak: FitTweak,
    o: { t: number; still?: boolean; labels?: Labels | null; hairLength?: number; motion?: number },
  ) {
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    if (!W || !H) return;
    if (piece.key !== this.pieceKey) {
      this.pieceKey = piece.key;
      this.sway.reset();
    }
    const lm = o.still ? rawLm : this.euro.points(rawLm, o.t);
    const pose = headPose(lm);
    const swing = o.still || piece.kind !== "wig" ? { x: 0, y: 0 } : this.sway.step(pose.center, pose.faceW, o.t, o.motion ?? 1);
    const m = piece.place(lm, hairline, tweak);

    // Light: read every few frames from a small copy of the frame.
    if (this.realism && (o.still || !this.light || this.frameNo % 8 === 0)) {
      const k = Math.min(1, 200 / Math.max(W, H));
      const sw = Math.max(1, Math.round(W * k));
      const sh = Math.max(1, Math.round(H * k));
      const g = fit(this.small, sw, sh).getContext("2d", { willReadFrequently: true });
      if (g) {
        g.drawImage(frame, 0, 0, sw, sh);
        const read = sceneLight(g.getImageData(0, 0, sw, sh), lm.map((p) => (p ? { x: p.x * k, y: p.y * k } : p)));
        this.light = o.still ? read : blendLight(this.light, read);
      }
    }
    this.frameNo++;

    // 1. The piece on its own layer, bent and swinging.
    const res = o.still ? 1 : 0.8;
    const lw = Math.round(W * res);
    const lh = Math.round(H * res);
    const L = fit(this.layer, lw, lh).getContext("2d");
    if (!L) return;
    L.setTransform(1, 0, 0, 1, 0, 0);
    L.clearRect(0, 0, lw, lh);
    const opts = warpOptsFor(piece.kind, piece.art.height, piece.crownRow, o.hairLength ?? 1);
    const src = artGrid(piece.art.width, piece.art.height, opts);
    const dst = warpGrid(m, piece.art.width, piece.art.height, pose, swing, opts).map((p) => ({ x: p.x * res, y: p.y * res }));
    drawMesh(L, piece.art, src, dst, opts.cols, opts.rows);

    if (this.realism) this.shade(L, lw, lh, pose, piece.kind, res);

    // 2. Faces stay clear of hair.
    if (piece.kind === "wig") cutFace(L, lm, res);

    // 3. Hands (and, for glasses, a fringe) in front of the piece.
    const labels = o.labels ?? null;
    if (this.realism && labels) this.occlude(L, lw, lh, labels, lm, W, H, piece.kind);

    // 4. Under a wig, the shopper's own hair goes.
    if (this.realism && labels && piece.kind === "wig") this.hideHair(ctx, frame, labels, W, H, !!o.still, lm);

    // 5. Contact shadow on the skin and hair below the piece, then the piece.
    if (this.realism) this.castShadow(ctx, lw, lh, W, H, pose, piece.kind, labels);
    ctx.drawImage(this.layer, 0, 0, lw, lh, 0, 0, W, H);
  }

  /** Room exposure, colour and the light's side, painted only over the piece. */
  private shade(L: CanvasRenderingContext2D, w: number, h: number, pose: HeadPose, kind: FitKind, res: number) {
    const li = this.light;
    if (!li) return;
    // Exposure and colour cast as one multiply over the piece; the piece's own alpha is put
    // back afterwards from a copy (multiply alone would paint the empty pixels too).
    const [r, g, b] = li.tint;
    const top = Math.max(r, g, b);
    const ch = (v: number) => Math.round(clamp((255 * li.gain * v) / top, 0, 255));
    if (li.gain < 0.995 || top - Math.min(r, g, b) > 0.01) {
      const C = fit(this.copy, w, h).getContext("2d");
      if (C) {
        C.clearRect(0, 0, w, h);
        C.drawImage(this.layer, 0, 0);
        L.save();
        L.globalCompositeOperation = "multiply";
        L.fillStyle = `rgb(${ch(r)},${ch(g)},${ch(b)})`;
        L.fillRect(0, 0, w, h);
        L.globalCompositeOperation = "destination-in";
        L.drawImage(this.copy, 0, 0);
        L.restore();
      }
    }
    L.save();
    L.globalCompositeOperation = "source-atop";
    // Light from one side: the far side of the piece falls into shade.
    if (Math.abs(li.side) > 0.05) {
      const half = pose.faceW * 0.9 * res;
      const c0 = { x: pose.center.x * res, y: pose.center.y * res };
      const dir = li.side > 0 ? 1 : -1;
      const gr = L.createLinearGradient(
        c0.x - pose.u.x * half * dir,
        c0.y - pose.u.y * half * dir,
        c0.x + pose.u.x * half * dir,
        c0.y + pose.u.y * half * dir,
      );
      const a = clamp(Math.abs(li.side) * (kind === "glasses" ? 0.18 : 0.32), 0, 0.3);
      gr.addColorStop(0, `rgba(0,0,0,${a.toFixed(3)})`);
      gr.addColorStop(0.55, "rgba(0,0,0,0)");
      gr.addColorStop(1, `rgba(255,248,235,${(a * 0.35).toFixed(3)})`);
      L.fillStyle = gr;
      L.fillRect(0, 0, w, h);
    }
    L.restore();
  }

  /** Cut the piece where a hand (or, over glasses, hair) is in front of it. */
  private occlude(L: CanvasRenderingContext2D, lw: number, lh: number, labels: Labels, lm: P[], W: number, H: number, kind: FitKind) {
    const { width: sw, height: sh, data } = labels;
    const kx = sw / W;
    const ky = sh / H;
    const f = faceFrame(lm);
    const chin = lm[LM.chin];
    // Hands count only above the chin line: the neck under a wig is not in front of it.
    const cy = chin ? chin.y * ky : sh;
    const g = fit(this.occ, sw, sh).getContext("2d");
    if (!g) return;
    const img = g.createImageData(sw, sh);
    let any = false;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const l = data[y * sw + x];
        // Distance below the chin along the face's down direction.
        const below = (x - (chin?.x ?? 0) * kx) * f.vx + (y - cy) * f.vy;
        const hand = l === SEG.bodySkin && below < -2;
        const fringe = kind === "glasses" && l === SEG.hair;
        if (hand || fringe) {
          img.data[(y * sw + x) * 4 + 3] = 255;
          any = true;
        }
      }
    }
    if (!any) return;
    g.putImageData(img, 0, 0);
    L.save();
    L.globalCompositeOperation = "destination-out";
    L.imageSmoothingEnabled = true;
    L.drawImage(this.occ, 0, 0, sw, sh, 0, 0, lw, lh);
    L.restore();
  }

  /** Paint the shopper's own hair out with what is behind it (learned while they move). */
  private hideHair(ctx: CanvasRenderingContext2D, frame: CanvasImageSource, labels: Labels, W: number, H: number, still: boolean, lm: P[]) {
    const { width: sw, height: sh, data } = labels;
    const sg = fit(this.small, sw, sh).getContext("2d", { willReadFrequently: true });
    const pg = fit(this.plate, sw, sh).getContext("2d", { willReadFrequently: true });
    if (!sg || !pg) return;
    const fresh = this.labelsSeen !== labels;
    this.labelsSeen = labels;
    if (fresh || still || !this.plateData) {
      sg.drawImage(frame, 0, 0, sw, sh);
      const px = sg.getImageData(0, 0, sw, sh).data;
      if (!this.plateData || this.plateData.width !== sw || this.plateData.height !== sh) this.plateData = new ImageData(sw, sh);
      const pd = this.plateData.data;
      for (let i = 0; i < sw * sh; i++) {
        if (data[i] !== SEG.background) continue;
        const o = i * 4;
        // Background seen now: blend it in (fast at first, then steady).
        const k = pd[o + 3] === 0 ? 1 : 0.3;
        pd[o] += (px[o] - pd[o]) * k;
        pd[o + 1] += (px[o + 1] - pd[o + 1]) * k;
        pd[o + 2] += (px[o + 2] - pd[o + 2]) * k;
        pd[o + 3] = 255;
      }
      // Fill what has never been seen from its surroundings, then keep only the hair pixels.
      const filled = pushPullFill({ data: new Uint8ClampedArray(pd), width: sw, height: sh });
      const out = new ImageData(sw, sh);
      // Only hair round this head, and never inside the face (a misread brow stays a brow).
      const kx = sw / W;
      const g = faceGuard(lm);
      const gc = Math.cos(-g.angle);
      const gs = Math.sin(-g.angle);
      const pose = headPose(lm);
      const reach = pose.faceW * 1.5 * kx;
      const hcx = pose.center.x * kx;
      const hcy = pose.center.y * kx;
      for (let i = 0; i < sw * sh; i++) {
        const x = i % sw;
        const y = (i / sw) | 0;
        if (Math.hypot(x - hcx, (y - hcy) * 0.75) > reach) continue;
        const ex = (x / kx - g.cx) * gc - (y / kx - g.cy) * gs;
        const ey = (x / kx - g.cx) * gs + (y / kx - g.cy) * gc;
        if ((ex / g.rx) ** 2 + (ey / g.ry) ** 2 < 1) continue;
        const hair = data[i] === SEG.hair;
        // Grow the hair mask by a pixel so no rim of the old hair is left.
        const near =
          hair ||
          data[i - 1] === SEG.hair ||
          data[i + 1] === SEG.hair ||
          data[i - sw] === SEG.hair ||
          data[i + sw] === SEG.hair;
        if (!near) continue;
        const o = i * 4;
        out.data[o] = filled.data[o];
        out.data[o + 1] = filled.data[o + 1];
        out.data[o + 2] = filled.data[o + 2];
        out.data[o + 3] = hair ? 255 : 150;
      }
      fit(this.plateFilled, sw, sh).getContext("2d")?.putImageData(out, 0, 0);
    }
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.plateFilled, 0, 0, sw, sh, 0, 0, W, H);
    ctx.restore();
  }

  /** Soft shadow of the piece, only where it lands on the person (never on the wall). */
  private castShadow(ctx: CanvasRenderingContext2D, lw: number, lh: number, W: number, H: number, pose: HeadPose, kind: FitKind, labels: Labels | null) {
    const S = fit(this.shadow, lw, lh).getContext("2d");
    if (!S) return;
    const k = lw / W;
    const side = this.light?.side ?? 0;
    const down = kind === "hat" ? 0.045 : kind === "glasses" ? 0.025 : 0.02;
    const blur = pose.faceW * k * (kind === "glasses" ? 0.025 : 0.06);
    const offX = (-side * 0.03 * pose.faceW + pose.v.x * down * pose.faceH) * k;
    const offY = (pose.v.y * down * pose.faceH) * k;
    S.setTransform(1, 0, 0, 1, 0, 0);
    S.clearRect(0, 0, lw, lh);
    // Draw the piece far off-canvas so only its shadow lands here.
    S.save();
    S.shadowColor = `rgba(20,12,6,${kind === "glasses" ? 0.32 : 0.42})`;
    S.shadowBlur = blur;
    S.shadowOffsetX = offX + lw * 2;
    S.shadowOffsetY = offY;
    S.drawImage(this.layer, -lw * 2, 0);
    S.restore();
    if (labels) {
      const { width: sw, height: sh, data } = labels;
      const g = fit(this.person, sw, sh).getContext("2d");
      if (g) {
        const img = g.createImageData(sw, sh);
        for (let i = 0; i < sw * sh; i++) if (data[i] !== SEG.background) img.data[i * 4 + 3] = 255;
        g.putImageData(img, 0, 0);
        S.save();
        S.globalCompositeOperation = "destination-in";
        S.drawImage(this.person, 0, 0, sw, sh, 0, 0, lw, lh);
        S.restore();
      }
    }
    // The piece itself covers its own shadow.
    S.save();
    S.globalCompositeOperation = "destination-out";
    S.drawImage(this.layer, 0, 0);
    S.restore();
    ctx.drawImage(this.shadow, 0, 0, lw, lh, 0, 0, W, H);
  }
}

/** Draw `img` through a triangle mesh (art grid → screen grid). */
export function drawMesh(g: CanvasRenderingContext2D, img: Canvas, src: P[], dst: P[], cols: number, rows: number) {
  for (const { tri, m } of cellTriangles(src, dst, cols, rows)) {
    // Grow each triangle a little so neighbouring cells overlap and no seams show.
    const cx = (tri[0].x + tri[1].x + tri[2].x) / 3;
    const cy = (tri[0].y + tri[1].y + tri[2].y) / 3;
    g.save();
    g.beginPath();
    for (let i = 0; i < 3; i++) {
      const dx = tri[i].x - cx;
      const dy = tri[i].y - cy;
      const d = Math.hypot(dx, dy) || 1;
      const x = tri[i].x + (dx / d) * 0.9;
      const y = tri[i].y + (dy / d) * 0.9;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.clip();
    g.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    g.drawImage(img, 0, 0);
    g.restore();
  }
}

function cutFace(g: CanvasRenderingContext2D, lm: P[], res: number) {
  const guard = faceGuard(lm);
  g.save();
  g.globalCompositeOperation = "destination-out";
  g.setTransform(res, 0, 0, res, 0, 0);
  g.save();
  g.translate(guard.cx, guard.cy);
  g.rotate(guard.angle);
  g.scale(guard.rx, guard.ry);
  const grad = g.createRadialGradient(0, 0, 0.8, 0, 0, 1.08);
  grad.addColorStop(0, "rgba(0,0,0,1)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.beginPath();
  g.arc(0, 0, 1.08, 0, Math.PI * 2);
  g.fill();
  g.restore();
  // The back of a wig hangs behind the neck: cut a soft column under the chin so the neck
  // stays in front of it. Locks falling over the shoulders stay.
  const chin = lm[LM.chin];
  if (chin) {
    const f = faceFrame(lm);
    const half = f.faceW * 0.3;
    g.translate(chin.x, chin.y);
    g.rotate(Math.atan2(f.uy, f.ux));
    const across = g.createLinearGradient(-half * 1.3, 0, half * 1.3, 0);
    across.addColorStop(0, "rgba(0,0,0,0)");
    across.addColorStop(0.25, "rgba(0,0,0,1)");
    across.addColorStop(0.75, "rgba(0,0,0,1)");
    across.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = across;
    g.fillRect(-half * 1.3, -f.faceH * 0.18, half * 2.6, f.faceH * 1.05);
  }
  g.restore();
}
