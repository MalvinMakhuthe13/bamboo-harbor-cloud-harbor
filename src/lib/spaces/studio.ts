/**
 * The Spaces studio: a photo of a room, a house or a car, and layers of changes on it.
 * Framework-free DOM + canvas, so it can be mounted by React and tested on its own.
 */
import {
  applyFabric,
  applyH,
  brush,
  closeMask,
  edgeImage,
  featherMask,
  growRegion,
  homography,
  labImage,
  makeTile,
  maskArea,
  paintLitres,
  pxPerCm,
  recolor,
  type Pixels,
} from "./pixels.ts";
import { drawShape } from "./shapes.ts";
import type { Pt, SpaceProduct } from "./types.ts";

export type Mode = "tap" | "add" | "erase" | "measure" | "move" | "compare";

type SurfaceLayer = {
  id: string;
  type: "surface";
  product: SpaceProduct;
  mask: Uint8Array;
  alpha: Float32Array | null;
};
type PlacedLayer = {
  id: string;
  type: "placed";
  product: SpaceProduct;
  quad: Pt[]; // tl, tr, br, bl in photo pixels
  art: HTMLCanvasElement | HTMLImageElement;
};
type Layer = SurfaceLayer | PlacedLayer;

export type Measure = { a: Pt; b: Pt; px: number };

export type StudioInfo = {
  hasPhoto: boolean;
  mode: Mode;
  layers: { id: string; name: string; type: Layer["type"]; target: string }[];
  activeId: string | null;
  /** Pixels per cm from the reference line, if one is set. */
  scale: number | null;
  /** The last line drawn in measure mode, waiting to be named. */
  pendingMeasure: Measure | null;
  /** Paint estimate for the active paint layer, when a scale is known. */
  paint: { m2: number; litres: number } | null;
  width: number;
  height: number;
};

export type StudioOptions = {
  onChange?: (info: StudioInfo) => void;
  /** Optional AI segmenter; returns a 0/1 mask at photo size, or null to fall back. */
  smartSelect?: (image: HTMLCanvasElement, at: Pt) => Promise<Uint8Array | null>;
  maxEdge?: number;
};

const HANDLE = 22;

export class SpacesStudio {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private opts: StudioOptions;
  private photo: HTMLCanvasElement | null = null;
  private base: Pixels | null = null;
  private lab: ReturnType<typeof labImage> | null = null;
  private edges: Float32Array | null = null;
  private layers: Layer[] = [];
  private activeId: string | null = null;
  private mode: Mode = "tap";
  private tolerance = 0.5;
  private brushSize = 18;
  private useSmart = false;
  private composite: ImageData | null = null;
  private dirty = true;
  private split = 0.5;
  private scale: number | null = null;
  private refLine: Measure | null = null;
  private pending: Measure | null = null;
  private drag: { kind: "corner" | "body" | "line" | "brush" | "split"; index?: number; start?: Pt; quad?: Pt[] } | null = null;
  private seq = 0;
  private raf = 0;

  constructor(canvas: HTMLCanvasElement, opts: StudioOptions = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is not available.");
    this.ctx = ctx;
    this.opts = opts;
    canvas.style.touchAction = "none";
    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
  }

  dispose() {
    this.canvas.removeEventListener("pointerdown", this.onDown);
    this.canvas.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    cancelAnimationFrame(this.raf);
  }

  // ---------- photo ----------

  loadImage(source: CanvasImageSource & { width: number; height: number }) {
    const max = this.opts.maxEdge ?? 1280;
    const sw = (source as HTMLVideoElement).videoWidth || source.width;
    const sh = (source as HTMLVideoElement).videoHeight || source.height;
    const k = Math.min(1, max / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * k));
    const h = Math.max(1, Math.round(sh * k));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.drawImage(source, 0, 0, w, h);
    this.photo = c;
    const img = g.getImageData(0, 0, w, h);
    this.base = { data: img.data, width: w, height: h };
    this.lab = null;
    this.edges = null;
    this.layers = [];
    this.activeId = null;
    this.scale = null;
    this.refLine = null;
    this.pending = null;
    this.canvas.width = w;
    this.canvas.height = h;
    this.dirty = true;
    this.render();
  }

  hasPhoto() {
    return Boolean(this.base);
  }

  private ensureAnalysis() {
    if (!this.base || this.lab) return;
    this.lab = labImage(this.base);
    this.edges = edgeImage(this.lab.L, this.base.width, this.base.height);
  }

  // ---------- products and layers ----------

  /** Make `product` the active change. Surfaces wait for a tap; placed pieces appear at once. */
  use(product: SpaceProduct, artOverride?: HTMLImageElement) {
    if (!this.base) return;
    const active = this.active();
    // Same kind of change, different product: swap the product on the active layer.
    if (active && active.type === "surface" && product.tool !== "place" && active.product.tool !== "place") {
      active.product = product;
      this.dirty = true;
      this.render();
      return;
    }
    if (product.tool === "place") {
      const art = artOverride ?? (product.shape ? drawShape(product.shape, product.color, 512, this.aspectOf(product) * 512) : null);
      if (!art) return;
      const quad = this.initialQuad(product, art);
      const layer: PlacedLayer = { id: `L${++this.seq}`, type: "placed", product, quad, art };
      this.layers.push(layer);
      this.activeId = layer.id;
      this.mode = "move";
    } else {
      const n = this.base.width * this.base.height;
      const layer: SurfaceLayer = { id: `L${++this.seq}`, type: "surface", product, mask: new Uint8Array(n), alpha: null };
      this.layers.push(layer);
      this.activeId = layer.id;
      this.mode = "tap";
    }
    this.dirty = true;
    this.render();
  }

  /** Start a fresh layer for the next tap, keeping the current one as it is. */
  newLayer(product: SpaceProduct) {
    this.activeId = null;
    this.use(product);
  }

  removeLayer(id: string) {
    this.layers = this.layers.filter((l) => l.id !== id);
    if (this.activeId === id) this.activeId = this.layers.at(-1)?.id ?? null;
    this.dirty = true;
    this.render();
  }

  select(id: string) {
    const layer = this.layers.find((l) => l.id === id);
    if (!layer) return;
    this.activeId = id;
    this.mode = layer.type === "placed" ? "move" : "tap";
    this.render();
  }

  clearAll() {
    this.layers = [];
    this.activeId = null;
    this.dirty = true;
    this.render();
  }

  setMode(mode: Mode) {
    this.mode = mode;
    if (mode !== "measure") this.pending = null;
    this.render();
  }

  setTolerance(v: number) {
    this.tolerance = v;
  }

  setBrush(px: number) {
    this.brushSize = px;
  }

  setSmart(on: boolean) {
    this.useSmart = on;
  }

  /** Name the pending line as a known length; everything placed afterwards is sized by it. */
  setReference(cm: number) {
    if (!this.pending || !(cm > 0)) return;
    this.refLine = this.pending;
    this.scale = pxPerCm(this.pending.a, this.pending.b, cm);
    this.pending = null;
    // Re-size placed pieces that have real dimensions.
    for (const layer of this.layers) {
      if (layer.type !== "placed" || !layer.product.widthCm) continue;
      const c = centre(layer.quad);
      const w = layer.product.widthCm * this.scale;
      const h = w * this.aspectOf(layer.product, layer.art);
      layer.quad = rectQuad(c, w, h);
    }
    this.render();
  }

  /** Length in cm of the pending line, using the reference scale. */
  pendingCm(): number | null {
    if (!this.pending || !this.scale) return null;
    return this.pending.px / this.scale;
  }

  dismissMeasure() {
    this.pending = null;
    this.render();
  }

  private active(): Layer | null {
    return this.layers.find((l) => l.id === this.activeId) ?? null;
  }

  /** Height over width: from the real size, else from the cut-out photo, else square. */
  private aspectOf(p: SpaceProduct, art?: { width: number; height: number }): number {
    if (p.widthCm && p.heightCm) return p.heightCm / p.widthCm;
    if (art && art.width) return art.height / art.width;
    return 1;
  }

  private initialQuad(p: SpaceProduct, art?: { width: number; height: number }): Pt[] {
    const W = this.base?.width ?? 100;
    const H = this.base?.height ?? 100;
    let w = W * (p.shape?.startsWith("rim") ? 0.18 : 0.42);
    if (this.scale && p.widthCm) w = p.widthCm * this.scale;
    const h = w * this.aspectOf(p, art);
    // Spread new pieces out so they do not stack, and stand floor pieces on the floor.
    const placed = this.layers.filter((l) => l.type === "placed").length;
    const x = Math.min(W - w / 2, Math.max(w / 2, W / 2 + ((placed % 3) - 1) * W * 0.22));
    const floor = /floor/i.test(p.target);
    const atWindow = /window/i.test(p.target);
    const y = floor ? Math.min(H - h / 2, H * 0.88 - h / 2) : atWindow ? Math.max(h / 2, H * 0.08 + h / 2) : H * 0.62;
    return rectQuad({ x, y }, w, h);
  }

  // ---------- pointer ----------

  private toPhoto(e: PointerEvent): Pt {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * this.canvas.width,
      y: ((e.clientY - r.top) / r.height) * this.canvas.height,
    };
  }

  private handleRadius(): number {
    const r = this.canvas.getBoundingClientRect();
    return (HANDLE * this.canvas.width) / Math.max(1, r.width);
  }

  private onDown = (e: PointerEvent) => {
    if (!this.base) return;
    const p = this.toPhoto(e);
    this.canvas.setPointerCapture?.(e.pointerId);
    const active = this.active();

    if (this.mode === "compare") {
      this.split = p.x / this.canvas.width;
      this.drag = { kind: "split" };
      this.render();
      return;
    }
    if (this.mode === "measure") {
      this.pending = { a: p, b: p, px: 0 };
      this.drag = { kind: "line" };
      return;
    }
    if (active?.type === "placed") {
      const hr = this.handleRadius();
      const corner = active.quad.findIndex((q) => Math.hypot(q.x - p.x, q.y - p.y) < hr);
      if (corner >= 0) {
        this.drag = { kind: "corner", index: corner };
        return;
      }
      if (inside(active.quad, p)) {
        this.drag = { kind: "body", start: p, quad: active.quad.map((q) => ({ ...q })) };
        return;
      }
      // A tap outside the active piece selects another placed piece under the finger.
      const hit = [...this.layers].reverse().find((l) => l.type === "placed" && inside(l.quad, p));
      if (hit) {
        this.select(hit.id);
        this.drag = { kind: "body", start: p, quad: (hit as PlacedLayer).quad.map((q) => ({ ...q })) };
      }
      return;
    }
    if (active?.type === "surface") {
      if (this.mode === "add" || this.mode === "erase") {
        brush(active.mask, this.base.width, this.base.height, p, this.brushSize, this.mode === "add" ? 1 : 0);
        active.alpha = null;
        this.drag = { kind: "brush" };
        this.dirty = true;
        this.render();
        return;
      }
      void this.tapSurface(active, p);
    }
  };

  private onMove = (e: PointerEvent) => {
    if (!this.drag || !this.base) return;
    const p = this.toPhoto(e);
    const active = this.active();
    if (this.drag.kind === "split") {
      this.split = Math.min(1, Math.max(0, p.x / this.canvas.width));
    } else if (this.drag.kind === "line" && this.pending) {
      this.pending.b = p;
      this.pending.px = Math.hypot(p.x - this.pending.a.x, p.y - this.pending.a.y);
    } else if (this.drag.kind === "corner" && active?.type === "placed" && this.drag.index != null) {
      active.quad[this.drag.index] = p;
    } else if (this.drag.kind === "body" && active?.type === "placed" && this.drag.start && this.drag.quad) {
      const dx = p.x - this.drag.start.x;
      const dy = p.y - this.drag.start.y;
      active.quad = this.drag.quad.map((q) => ({ x: q.x + dx, y: q.y + dy }));
    } else if (this.drag.kind === "brush" && active?.type === "surface") {
      brush(active.mask, this.base.width, this.base.height, p, this.brushSize, this.mode === "add" ? 1 : 0);
      active.alpha = null;
      this.dirty = true;
    }
    this.scheduleRender();
  };

  private onUp = () => {
    if (!this.drag) return;
    const kind = this.drag.kind;
    this.drag = null;
    if (kind === "line" && this.pending && this.pending.px < 6) this.pending = null;
    this.render();
  };

  private async tapSurface(layer: SurfaceLayer, p: Pt) {
    if (!this.base || !this.photo) return;
    const { width: w, height: h } = this.base;
    let region: Uint8Array | null = null;
    if (this.useSmart && this.opts.smartSelect) {
      try {
        region = await this.opts.smartSelect(this.photo, p);
        if (region) {
          const share = maskArea(region) / (w * h);
          if (share < 0.001 || share > 0.97) region = null;
        }
      } catch {
        region = null;
      }
    }
    if (!region) {
      this.ensureAnalysis();
      if (!this.lab || !this.edges) return;
      region = closeMask(growRegion(this.lab, this.edges, w, h, p, { tolerance: this.tolerance }), w, h, 2);
    }
    for (let i = 0; i < region.length; i++) if (region[i]) layer.mask[i] = 1;
    layer.alpha = null;
    this.dirty = true;
    this.render();
  }

  // ---------- drawing ----------

  private scheduleRender() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private rebuild() {
    if (!this.base) return;
    const { width: w, height: h } = this.base;
    let current: Pixels = this.base;
    let buf: Uint8ClampedArray | null = null;
    for (const layer of this.layers) {
      if (layer.type !== "surface") continue;
      if (!layer.alpha) layer.alpha = featherMask(layer.mask, w, h, 1.5);
      if (maskArea(layer.mask) === 0) continue;
      const out: Uint8ClampedArray = new Uint8ClampedArray(current.data.length);
      const p = layer.product;
      if (p.tool === "fabric") {
        const tile = makeTile(p.pattern ?? "plain", p.color, p.accent, 64);
        // About 8 pattern repeats across the photo, or 25 cm repeats once the scale is known.
        const period = this.scale ? 25 * this.scale : Math.max(24, w / 8);
        applyFabric(current, layer.alpha, tile, (x, y) => ({ x: x / period, y: y / period }), out);
      } else {
        recolor(current, layer.alpha, p.color, p.finish ?? "satin", out);
      }
      buf = out;
      current = { data: out, width: w, height: h };
    }
    this.composite = new ImageData(new Uint8ClampedArray(buf ?? this.base.data), w, h);
    this.dirty = false;
  }

  /** Draw the composite (and optionally the editing guides) into a context. */
  private paint(g: CanvasRenderingContext2D, guides: boolean) {
    if (!this.base || !this.composite || !this.photo) return;
    g.putImageData(this.composite, 0, 0);
    for (const layer of this.layers) {
      if (layer.type === "placed") drawWarped(g, layer.art, layer.quad);
    }
    if (!guides) return;
    const w = this.base.width;
    const h = this.base.height;
    if (this.mode === "compare") {
      const x = Math.round(this.split * w);
      g.drawImage(this.photo, 0, 0, x, h, 0, 0, x, h);
      g.fillStyle = "#fff";
      g.fillRect(x - 1.5, 0, 3, h);
      label(g, "Before", 12, 24, w);
      label(g, "After", w - 70, 24, w);
      return;
    }
    const active = this.active();
    const lw = Math.max(2, w / 400);
    if (active?.type === "surface" && maskArea(active.mask) > 0) {
      outline(g, active.mask, w, h);
    }
    if (active?.type === "placed") {
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = lw;
      g.setLineDash([lw * 4, lw * 3]);
      g.beginPath();
      active.quad.forEach((q, i) => (i ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
      g.closePath();
      g.stroke();
      g.setLineDash([]);
      const hr = this.handleRadius() * 0.38;
      for (const q of active.quad) {
        g.fillStyle = "#fff";
        g.beginPath();
        g.arc(q.x, q.y, hr, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = "#14110e";
        g.stroke();
      }
      if (active.product.widthCm) {
        const top = midpoint(active.quad[0], active.quad[1]);
        const cm = this.scale ? Math.round(dist(active.quad[0], active.quad[1]) / this.scale) : null;
        const text = cm
          ? `${active.product.widthCm} cm wide · drawn at ${cm} cm`
          : `${active.product.widthCm} cm wide · set a known length to size it`;
        label(g, text, top.x - text.length * 3.6, top.y - 14, w);
      }
    }
    if (this.refLine) drawLine(g, this.refLine, `${Math.round(this.refLine.px / (this.scale ?? 1))} cm`, "#e8b53b", lw);
    if (this.pending) {
      const cm = this.pendingCm();
      drawLine(g, this.pending, cm ? `${Math.round(cm)} cm` : "?", "#7ee2a8", lw);
    }
  }

  render() {
    const g = this.ctx;
    if (!this.base) {
      g.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.emit();
      return;
    }
    if (this.dirty) this.rebuild();
    this.paint(g, true);
    this.emit();
  }

  /** The finished picture, without handles or guides. */
  async toBlob(watermark?: string): Promise<Blob | null> {
    if (!this.base) return null;
    if (this.dirty) this.rebuild();
    const c = document.createElement("canvas");
    c.width = this.base.width;
    c.height = this.base.height;
    const g = c.getContext("2d");
    if (!g) return null;
    this.paint(g, false);
    if (watermark) label(g, watermark, 12, c.height - 14, c.width);
    return new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.9));
  }

  info(): StudioInfo {
    const active = this.active();
    let paint: StudioInfo["paint"] = null;
    if (active?.type === "surface" && active.product.tool === "paint" && this.scale && active.product.coverM2PerL) {
      paint = paintLitres(maskArea(active.mask), this.scale, 2, active.product.coverM2PerL);
    }
    return {
      hasPhoto: Boolean(this.base),
      mode: this.mode,
      layers: this.layers.map((l) => ({ id: l.id, name: l.product.name, type: l.type, target: l.product.target })),
      activeId: this.activeId,
      scale: this.scale,
      pendingMeasure: this.pending ? { ...this.pending } : null,
      paint,
      width: this.base?.width ?? 0,
      height: this.base?.height ?? 0,
    };
  }

  private emit() {
    this.opts.onChange?.(this.info());
  }

  /** Test hook: the selection mask of the active surface layer. */
  activeMaskArea(): number {
    const a = this.active();
    return a?.type === "surface" ? maskArea(a.mask) : 0;
  }
}

// ---------- helpers ----------

function rectQuad(c: Pt, w: number, h: number): Pt[] {
  return [
    { x: c.x - w / 2, y: c.y - h / 2 },
    { x: c.x + w / 2, y: c.y - h / 2 },
    { x: c.x + w / 2, y: c.y + h / 2 },
    { x: c.x - w / 2, y: c.y + h / 2 },
  ];
}

function centre(q: Pt[]): Pt {
  return { x: (q[0].x + q[1].x + q[2].x + q[3].x) / 4, y: (q[0].y + q[1].y + q[2].y + q[3].y) / 4 };
}

function midpoint(a: Pt, b: Pt): Pt {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function dist(a: Pt, b: Pt) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function inside(q: Pt[], p: Pt): boolean {
  let hit = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    if (q[i].y > p.y !== q[j].y > p.y && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) hit = !hit;
  }
  return hit;
}

/** Draw an image into a quadrilateral with perspective, as a grid of small affine triangles. */
function drawWarped(g: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, quad: Pt[]) {
  const iw = img.width;
  const ih = img.height;
  const H = homography(
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
    quad,
  );
  const N = 10;
  const at = (u: number, v: number) => applyH(H, { x: u, y: v });
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const u0 = i / N;
      const v0 = j / N;
      const u1 = (i + 1) / N;
      const v1 = (j + 1) / N;
      const p00 = at(u0, v0);
      const p10 = at(u1, v0);
      const p11 = at(u1, v1);
      const p01 = at(u0, v1);
      tri(g, img, [u0 * iw, v0 * ih], [u1 * iw, v0 * ih], [u1 * iw, v1 * ih], p00, p10, p11);
      tri(g, img, [u0 * iw, v0 * ih], [u1 * iw, v1 * ih], [u0 * iw, v1 * ih], p00, p11, p01);
    }
  }
}

function tri(
  g: CanvasRenderingContext2D,
  img: CanvasImageSource,
  s0: number[],
  s1: number[],
  s2: number[],
  d0: Pt,
  d1: Pt,
  d2: Pt,
) {
  // Grow the clip triangle a hair so neighbouring triangles leave no seams.
  const cx = (d0.x + d1.x + d2.x) / 3;
  const cy = (d0.y + d1.y + d2.y) / 3;
  const grow = (p: Pt) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const l = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / l) * 0.6, y: p.y + (dy / l) * 0.6 };
  };
  const e0 = grow(d0);
  const e1 = grow(d1);
  const e2 = grow(d2);
  g.save();
  g.beginPath();
  g.moveTo(e0.x, e0.y);
  g.lineTo(e1.x, e1.y);
  g.lineTo(e2.x, e2.y);
  g.closePath();
  g.clip();
  // Affine transform mapping source triangle to destination triangle.
  const [x0, y0] = s0;
  const [x1, y1] = s1;
  const [x2, y2] = s2;
  const den = x0 * (y2 - y1) - x1 * y2 + x2 * y1 + (x1 - x2) * y0;
  if (Math.abs(den) < 1e-9) {
    g.restore();
    return;
  }
  const a = -(y0 * (d2.x - d1.x) - y1 * d2.x + y2 * d1.x + (y1 - y2) * d0.x) / den;
  const b = (y1 * d2.y + y0 * (d1.y - d2.y) - y2 * d1.y + (y2 - y1) * d0.y) / den;
  const c = (x0 * (d2.x - d1.x) - x1 * d2.x + x2 * d1.x + (x1 - x2) * d0.x) / den;
  const d = -(x1 * d2.y + x0 * (d1.y - d2.y) - x2 * d1.y + (x2 - x1) * d0.y) / den;
  const e = (x0 * (y2 * d1.x - y1 * d2.x) + y0 * (x1 * d2.x - x2 * d1.x) + (x2 * y1 - x1 * y2) * d0.x) / den;
  const f = (x0 * (y2 * d1.y - y1 * d2.y) + y0 * (x1 * d2.y - x2 * d1.y) + (x2 * y1 - x1 * y2) * d0.y) / den;
  g.transform(a, b, c, d, e, f);
  g.drawImage(img, 0, 0);
  g.restore();
}

function outline(g: CanvasRenderingContext2D, mask: Uint8Array, w: number, h: number) {
  // A light tint plus a border, so the shopper sees exactly what was picked.
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      const edge = !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w];
      if (edge) {
        const j = i * 4;
        d[j] = 255;
        d[j + 1] = 255;
        d[j + 2] = 255;
      }
    }
  }
  g.putImageData(img, 0, 0);
}

function drawLine(g: CanvasRenderingContext2D, m: Measure, text: string, color: string, lw: number) {
  g.strokeStyle = color;
  g.lineWidth = lw * 1.5;
  g.beginPath();
  g.moveTo(m.a.x, m.a.y);
  g.lineTo(m.b.x, m.b.y);
  g.stroke();
  for (const p of [m.a, m.b]) {
    g.fillStyle = color;
    g.beginPath();
    g.arc(p.x, p.y, lw * 3, 0, Math.PI * 2);
    g.fill();
  }
  const mid = midpoint(m.a, m.b);
  label(g, text, mid.x + 8, mid.y - 8, g.canvas.width);
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number) {
  const size = Math.max(12, Math.round(w / 48));
  g.font = `600 ${size}px system-ui, sans-serif`;
  const tw = g.measureText(text).width;
  const px = Math.max(4, Math.min(x, w - tw - 12));
  g.fillStyle = "rgba(20,17,14,0.72)";
  g.fillRect(px - 6, y - size, tw + 12, size + 8);
  g.fillStyle = "#f3eadf";
  g.fillText(text, px, y);
}
