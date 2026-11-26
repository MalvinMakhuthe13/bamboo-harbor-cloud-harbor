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
  type SwayField,
  type SceneLight,
} from "@/lib/tryon/realism-core";
import { SEG, type Labels } from "@/lib/tryon/segment";
import { bodyFrame, garmentGrid, type BodyFrame, type GarmentFit, type GarmentTweak, type PosePoint } from "@/lib/tryon/garment";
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

/** A top from a flat-lay photo, worn on the body. */
export type GarmentPiece = { key: string; art: HTMLCanvasElement; fit: GarmentFit; parts?: [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement] };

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
  private swayR = new Sway(32, 6.6);
  private poseEuro = new OneEuro(1.0, 0.02);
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
    this.poseEuro.reset();
    this.sway.reset();
    this.swayR.reset();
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
      this.swayR.reset();
      this.capColor = null;
    }
    const lm = o.still ? rawLm : this.euro.points(rawLm, o.t);
    const pose = headPose(lm);
    // Hair: two sides on slightly different springs (hair never moves as one block), and
    // lower hair follows a few frames late, so motion travels down it like a wave.
    let swing: SwayField = { x: 0, y: 0 };
    if (!o.still && piece.kind === "wig") {
      this.sway.step(pose.center, pose.faceW, o.t, o.motion ?? 1, pose.yaw);
      this.swayR.step(pose.center, pose.faceW, o.t, o.motion ?? 1, pose.yaw);
      const a = this.sway;
      const b = this.swayR;
      swing = (w, u) => {
        const ago = w * 5;
        const l = a.at(ago);
        const r = b.at(ago);
        const t = u * u * (3 - 2 * u);
        return { x: l.x + (r.x - l.x) * t, y: l.y + (r.y - l.y) * t };
      };
    }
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
    if (this.realism && labels && piece.kind === "wig") this.hideHair(ctx, frame, labels, W, H, !!o.still, lm, this.rootColor(piece));

    // 5. Contact shadow on the skin and hair below the piece, then the piece.
    if (this.realism) this.castShadow(ctx, lw, lh, W, H, pose, piece.kind, labels);
    ctx.drawImage(this.layer, 0, 0, lw, lh, 0, 0, W, H);
  }

  private capColor: [number, number, number] | null = null;
  /** The wig's colour at the roots (top fifth of the opaque art), worked out once. */
  private rootColor(piece: Piece): [number, number, number] | null {
    if (this.capColor) return this.capColor;
    const g = piece.art.getContext("2d", { willReadFrequently: true });
    if (!g) return null;
    const { width: w, height: h } = piece.art;
    const d = g.getImageData(0, 0, w, h).data;
    let r = 0;
    let gg = 0;
    let b = 0;
    let n = 0;
    let top = h;
    for (let y = 0; y < h && top === h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 200) top = y;
    for (let y = top; y < top + h * 0.2 && y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (d[i + 3] < 200) continue;
        r += d[i];
        gg += d[i + 1];
        b += d[i + 2];
        n++;
      }
    }
    if (!n) return null;
    // Roots are darker than the lit surface of the hair.
    this.capColor = [Math.round((r / n) * 0.7), Math.round((gg / n) * 0.7), Math.round((b / n) * 0.7)];
    return this.capColor;
  }

  /**
   * A top on the body: fitted and skinned to the pose, then made to belong: the shopper's
   * own folds and light laid over it, hands, hair and chin in front, their old top gone.
   */
  drawGarment(
    ctx: CanvasRenderingContext2D,
    frame: CanvasImageSource,
    piece: GarmentPiece,
    rawPose: PosePoint[],
    tweak: GarmentTweak,
    o: { t: number; still?: boolean; labels?: Labels | null },
  ) {
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    if (!W || !H) return;
    if (piece.key !== this.pieceKey) {
      this.pieceKey = piece.key;
      this.poseEuro.reset();
    }
    const pose = o.still ? rawPose : (this.poseEuro.points(rawPose, o.t) as PosePoint[]).map((p, i) => (p ? { ...p, visibility: rawPose[i]?.visibility } : p));
    const body = bodyFrame(pose);
    if (!body) return;
    // Long sleeves hanging free move as their own pieces; short sleeves sewn along an
    // armhole bend with the body as one blended mesh (a rigid sleeve would flap inwards).
    const parts = piece.parts && piece.fit.armpitY == null ? piece.parts : null;
    const grid = garmentGrid(piece.fit, body, tweak, 24, 28, parts ? "body" : "all");
    const res = o.still ? 1 : 0.8;
    const lw = Math.round(W * res);
    const lh = Math.round(H * res);
    const L = fit(this.layer, lw, lh).getContext("2d");
    if (!L) return;
    L.setTransform(1, 0, 0, 1, 0, 0);
    L.clearRect(0, 0, lw, lh);
    const scaleDst = (pts: P[]) => pts.map((p) => ({ x: p.x * res, y: p.y * res }));
    if (parts) {
      // Body first, then each sleeve as its own piece turned with its arm (no fabric is
      // stretched between a raised arm and the hip).
      drawMesh(L, parts[0], grid.src, scaleDst(grid.dst), grid.cols, grid.rows);
      for (const [side, art] of [
        ["L", parts[1]],
        ["R", parts[2]],
      ] as const) {
        const sg = garmentGrid(piece.fit, body, tweak, 16, 20, side);
        drawMesh(L, art, sg.src, scaleDst(sg.dst), sg.cols, sg.rows);
      }
    } else {
      drawMesh(L, piece.art, grid.src, scaleDst(grid.dst), grid.cols, grid.rows);
    }

    const mid = { x: (body.sL.x + body.sR.x) / 2, y: (body.sL.y + body.sR.y) / 2 };
    const span = Math.hypot(body.sR.x - body.sL.x, body.sR.y - body.sL.y) || 1;
    const u = { x: (body.sR.x - body.sL.x) / span, y: (body.sR.y - body.sL.y) / span };
    const bodyPose: HeadPose = { yaw: 0, pitch: 0, roll: 0, center: mid, faceW: span * 0.8, faceH: span, u, v: { x: -u.y, y: u.x } };

    const labels = o.labels ?? null;
    if (this.realism) {
      // Light first (needs the frame read), then the shopper's own folds.
      const k = Math.min(1, 200 / Math.max(W, H));
      const sw = Math.max(1, Math.round(W * k));
      const sh = Math.max(1, Math.round(H * k));
      const g = fit(this.small, sw, sh).getContext("2d", { willReadFrequently: true });
      if (g && (o.still || !this.light || this.frameNo % 8 === 0)) {
        g.drawImage(frame, 0, 0, sw, sh);
        const read = sceneLight(g.getImageData(0, 0, sw, sh), []);
        this.light = o.still ? read : blendLight(this.light, { ...read, side: this.light?.side ?? 0 });
      }
      this.frameNo++;
      this.shade(L, lw, lh, bodyPose, "generic", res);
      this.foldsFrom(L, lw, lh, frame, W, H, labels, body);
      if (labels) this.occludeBody(L, lw, lh, labels, W, H, body);
      if (labels) this.hideClothes(ctx, frame, labels, W, H, grid.torso, L, lw, lh, body);
      this.castShadow(ctx, lw, lh, W, H, bodyPose, "glasses", labels);
    }
    ctx.drawImage(this.layer, 0, 0, lw, lh, 0, 0, W, H);
  }

  private folds = mk();
  /**
   * Shading transfer: the shopper's own top already has the folds, creases and shadows of
   * their body and pose in this light. Its fine light-and-dark (luminance over a blurred
   * copy) is laid over the new garment, so it creases where they bend and moves as they do.
   */
  private foldsFrom(L: CanvasRenderingContext2D, lw: number, lh: number, frame: CanvasImageSource, W: number, H: number, labels: Labels | null, body: BodyFrame) {
    const k = Math.min(1, 240 / Math.max(W, H));
    const sw = Math.max(1, Math.round(W * k));
    const sh = Math.max(1, Math.round(H * k));
    const g = fit(this.small, sw, sh).getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.drawImage(frame, 0, 0, sw, sh);
    const px = g.getImageData(0, 0, sw, sh).data;
    const lum = new Float32Array(sw * sh);
    for (let i = 0; i < sw * sh; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2] + 1;
    // Knit, print and weave of the old top are finer than a fold: smooth them away first.
    lum.set(boxBlur(lum, sw, sh, Math.max(1, Math.round(sw / 80))));
    // Only the shopper's own clothes carry folds worth copying; skin, hair and the room
    // stay neutral (soft-edged, so no outline of the old top shows).
    let weight: Float32Array | null = null;
    let cl: Float32Array | null = null;
    if (labels) {
      cl = new Float32Array(sw * sh);
      for (let y = 0; y < sh; y++) {
        const ly = Math.min(labels.height - 1, Math.floor((y / sh) * labels.height));
        for (let x = 0; x < sw; x++) {
          const lx = Math.min(labels.width - 1, Math.floor((x / sw) * labels.width));
          // Only the top half of the outfit: trousers below the hips fold differently.
          const belowHips = y / k > body.hipMid.y + body.shoulderW * 0.15;
          cl[y * sw + x] = !belowHips && labels.data[ly * labels.width + lx] === SEG.clothes ? 1 : 0;
        }
      }
      weight = boxBlur(cl, sw, sh, Math.max(2, Math.round(sw / 80)));
    }
    // Blur over the clothes only (normalised convolution), so skin or the room next to the
    // old top never reads as a fold.
    const masked = (r: number) => {
      if (!cl) return boxBlur(lum, sw, sh, r);
      const num = new Float32Array(sw * sh);
      for (let i = 0; i < sw * sh; i++) num[i] = lum[i] * cl[i];
      const a = boxBlur(num, sw, sh, r);
      const b = boxBlur(cl, sw, sh, r);
      for (let i = 0; i < sw * sh; i++) a[i] = b[i] > 0.05 ? a[i] / b[i] : lum[i];
      return a;
    };
    const blur = masked(Math.max(3, Math.round(sw / 30)));
    const wide = masked(Math.max(6, Math.round(sw / 10)));
    const out = new ImageData(sw, sh);
    for (let i = 0; i < sw * sh; i++) {
      // fine folds, plus a little of the broad shading (one side of the body in shadow)
      const v = clamp((lum[i] / blur[i]) * Math.pow(blur[i] / wide[i], 0.25), 0.72, 1.28);
      const k = weight ? clamp((weight[i] - 0.5) * 2, 0, 1) : 0.6;
      const grey = clamp(128 + (v - 1) * 0.7 * k * 255, 0, 255);
      out.data[i * 4] = grey;
      out.data[i * 4 + 1] = grey;
      out.data[i * 4 + 2] = grey;
      out.data[i * 4 + 3] = 255;
    }
    fit(this.folds, sw, sh).getContext("2d")?.putImageData(out, 0, 0);
    const C = fit(this.copy, lw, lh).getContext("2d");
    if (!C) return;
    C.clearRect(0, 0, lw, lh);
    C.drawImage(this.layer, 0, 0);
    L.save();
    L.globalCompositeOperation = "overlay";
    L.imageSmoothingEnabled = true;
    L.drawImage(this.folds, 0, 0, sw, sh, 0, 0, lw, lh);
    L.globalCompositeOperation = "destination-in";
    L.drawImage(this.copy, 0, 0);
    L.restore();
  }

  /** Hands and forearms over the chest, hair over the shoulders and the chin over the collar stay in front. */
  private occludeBody(L: CanvasRenderingContext2D, lw: number, lh: number, labels: Labels, W: number, H: number, body: BodyFrame) {
    const { width: sw, height: sh, data } = labels;
    const kx = sw / W;
    // Skin counts as "in front" only along a forearm or at a hand: the chest showing in an
    // open collar is behind the new top, not in front of it.
    const segs: [P, P][] = [];
    for (const [e, w] of [
      [body.elbowL, body.wristL],
      [body.elbowR, body.wristR],
    ] as const) {
      if (!w) continue;
      const a = e ?? w;
      // the hand reaches past the wrist
      const hx = w.x + (w.x - a.x) * 0.45;
      const hy = w.y + (w.y - a.y) * 0.45;
      segs.push([{ x: a.x * kx, y: a.y * kx }, { x: hx * kx, y: hy * kx }]);
    }
    const reach = body.shoulderW * 0.16 * kx;
    const g = fit(this.occ, sw, sh).getContext("2d");
    if (!g) return;
    const img = g.createImageData(sw, sh);
    let any = false;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const l = data[y * sw + x];
        let front = l === SEG.hair || l === SEG.faceSkin;
        if (!front && l === SEG.bodySkin) for (const [a, b] of segs) if (segDist(x, y, a, b) < reach) front = true;
        if (front) {
          img.data[(y * sw + x) * 4 + 3] = 255;
          any = true;
        }
      }
    }
    if (!any) return;
    g.putImageData(img, 0, 0);
    L.save();
    L.globalCompositeOperation = "destination-out";
    L.drawImage(this.occ, 0, 0, sw, sh, 0, 0, lw, lh);
    L.restore();
  }

  private clothesFill = mk();
  /**
   * The shopper's old top showing past the new one (a wider shirt, a higher collar) is
   * painted out from the pixels around it: neck skin fills a collar, the room fills a side.
   */
  private hideClothes(
    ctx: CanvasRenderingContext2D,
    frame: CanvasImageSource,
    labels: Labels,
    W: number,
    H: number,
    torso: P[],
    L: CanvasRenderingContext2D,
    lw: number,
    lh: number,
    body: BodyFrame,
  ) {
    const { width: sw, height: sh, data } = labels;
    const kx = sw / W;
    // The torso panel reaching up to the neck (an old collar shows above a lower neckline).
    const up = body.shoulderW * 0.28;
    const n = { x: (torso[1].y - torso[0].y) / (Math.hypot(torso[1].x - torso[0].x, torso[1].y - torso[0].y) || 1), y: -(torso[1].x - torso[0].x) / (Math.hypot(torso[1].x - torso[0].x, torso[1].y - torso[0].y) || 1) };
    const poly = [
      { x: (torso[0].x + n.x * up) * kx, y: (torso[0].y + n.y * up) * kx },
      { x: (torso[1].x + n.x * up) * kx, y: (torso[1].y + n.y * up) * kx },
      { x: torso[2].x * kx, y: torso[2].y * kx },
      { x: torso[3].x * kx, y: torso[3].y * kx },
    ];
    // Arms are not the old top: sleeves on an arm stay (layered), the arm is never erased.
    const arms: [P, P][] = [];
    const sh0 = [body.sL, body.sR];
    const el = [body.elbowL, body.elbowR];
    const wr = [body.wristL, body.wristR];
    for (let s = 0; s < 2; s++) {
      const e = el[s];
      if (!e) continue;
      arms.push([{ x: sh0[s].x * kx, y: sh0[s].y * kx }, { x: e.x * kx, y: e.y * kx }]);
      const w = wr[s];
      if (w) arms.push([{ x: e.x * kx, y: e.y * kx }, { x: w.x * kx, y: w.y * kx }]);
    }
    const armR = body.shoulderW * 0.15 * kx;
    const g = fit(this.small, sw, sh).getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.drawImage(frame, 0, 0, sw, sh);
    const px = g.getImageData(0, 0, sw, sh);
    // What the new garment already covers needs no painting.
    const cov = fit(this.copy, sw, sh).getContext("2d", { willReadFrequently: true });
    if (!cov) return;
    cov.clearRect(0, 0, sw, sh);
    cov.drawImage(L.canvas, 0, 0, lw, lh, 0, 0, sw, sh);
    const covered = cov.getImageData(0, 0, sw, sh).data;
    const remove = new Uint8Array(sw * sh);
    let any = false;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const i = y * sw + x;
        if (data[i] !== SEG.clothes || covered[i * 4 + 3] > 200) continue;
        // Wider than the new top, but never below its hem (a longer shirt tail may show).
        // Above the shoulder line only the neck (an old collar) is painted, not beside it.
        const aboveShoulders = inside(poly, x, y, 1, 1) && !inside([poly[3], poly[2], { x: torso[1].x * kx, y: torso[1].y * kx }, { x: torso[0].x * kx, y: torso[0].y * kx }], x, y, 1, 1);
        if (aboveShoulders) {
          // fine: within the neck band
        } else if (!inside([{ x: torso[0].x * kx, y: torso[0].y * kx }, { x: torso[1].x * kx, y: torso[1].y * kx }, poly[2], poly[3]], x, y, 1.3, 1)) continue;
        let onArm = false;
        for (const [a, b] of arms) if (segDist(x, y, a, b) < armR) onArm = true;
        if (onArm) continue;
        remove[i] = 1;
        any = true;
      }
    }
    if (!any) return;
    const plate = { data: new Uint8ClampedArray(px.data), width: sw, height: sh };
    for (let i = 0; i < sw * sh; i++) if (remove[i] || data[i] === SEG.clothes) plate.data[i * 4 + 3] = 0;
    const filled = pushPullFill(plate);
    const out = new ImageData(sw, sh);
    for (let i = 0; i < sw * sh; i++) {
      if (!remove[i]) continue;
      out.data[i * 4] = filled.data[i * 4];
      out.data[i * 4 + 1] = filled.data[i * 4 + 1];
      out.data[i * 4 + 2] = filled.data[i * 4 + 2];
      out.data[i * 4 + 3] = 255;
    }
    fit(this.clothesFill, sw, sh).getContext("2d")?.putImageData(out, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.clothesFill, 0, 0, sw, sh, 0, 0, W, H);
    ctx.restore();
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
  private hideHair(ctx: CanvasRenderingContext2D, frame: CanvasImageSource, labels: Labels, W: number, H: number, still: boolean, lm: P[], cap: [number, number, number] | null) {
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
      const reach = pose.faceW * 1.6 * kx;
      // The skull: centred above the eyes, a little wider than the face.
      const skull = {
        cx: pose.center.x - pose.v.x * pose.faceH * 0.2,
        cy: pose.center.y - pose.v.y * pose.faceH * 0.2,
        rx: pose.faceW * 0.56,
        ry: pose.faceH * 0.66,
        c: pose.u.x,
        s: pose.u.y,
      };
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
        // Grow the hair mask by two pixels: an afro's soft edge must not leave a halo.
        let near = hair;
        for (let d = 1; d <= 2 && !near; d++) {
          near =
            data[i - d] === SEG.hair || data[i + d] === SEG.hair || data[i - d * sw] === SEG.hair || data[i + d * sw] === SEG.hair;
        }
        if (!near) continue;
        const o = i * 4;
        // Inside the skull the wig sits: fill with its root colour, so a wig smaller than
        // the shopper's volume never leaves a dent of wall in the head. Outside the skull
        // (the afro's volume) the room behind comes back.
        const sx = (x / kx - skull.cx) * skull.c + (y / kx - skull.cy) * skull.s;
        const sy = -(x / kx - skull.cx) * skull.s + (y / kx - skull.cy) * skull.c;
        const inSkull = (sx / skull.rx) ** 2 + (sy / skull.ry) ** 2 < 1;
        if (inSkull && cap) {
          out.data[o] = cap[0];
          out.data[o + 1] = cap[1];
          out.data[o + 2] = cap[2];
        } else {
          out.data[o] = filled.data[o];
          out.data[o + 1] = filled.data[o + 1];
          out.data[o + 2] = filled.data[o + 2];
        }
        out.data[o + 3] = hair ? 255 : 170;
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

/** Is (x, y) inside the quad `poly`, scaled about its centre by `k`? */
function inside(poly: P[], x: number, y: number, k: number, ky = k) {
  const cx = poly.reduce((a, p) => a + p.x, 0) / poly.length;
  const cy = poly.reduce((a, p) => a + p.y, 0) / poly.length;
  const px = cx + (x - cx) / k;
  const py = cy + (y - cy) / ky;
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    let n = 0;
    for (let x = -r; x < w + r; x++) {
      if (x + r < w && x + r >= 0) {
        acc += src[y * w + x + r];
        n++;
      }
      if (x - r - 1 >= 0) {
        acc -= src[y * w + x - r - 1];
        n--;
      }
      if (x >= 0 && x < w) tmp[y * w + x] = acc / Math.max(1, n);
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    let n = 0;
    for (let y = -r; y < h + r; y++) {
      if (y + r < h && y + r >= 0) {
        acc += tmp[(y + r) * w + x];
        n++;
      }
      if (y - r - 1 >= 0) {
        acc -= tmp[(y - r - 1) * w + x];
        n--;
      }
      if (y >= 0 && y < h) out[y * w + x] = acc / Math.max(1, n);
    }
  }
  return out;
}

function segDist(x: number, y: number, a: P, b: P) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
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
