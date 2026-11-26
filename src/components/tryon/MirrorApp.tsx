import { useEffect, useMemo, useRef, useState } from "react";
import { Nav } from "@/components/site/Nav";
import { CATEGORY_LABEL, CATEGORY_ORDER, findProduct } from "@/lib/tryon/catalog";
import type { EngineHandle } from "@/lib/tryon/engine";
import { fetchProductImage } from "@/lib/tryon/image-proxy";
import { matchSize, priorFromHeight } from "@/lib/tryon/math";
import { fitKindFor, type Hairline, type P } from "@/lib/tryon/photo-fit";
import { LiveRenderer, personalPiece, pieceFromProduct, type GarmentPiece, type Piece } from "@/lib/tryon/live-render";
import type { PosePoint } from "@/lib/tryon/garment";
import { hairlineFrom, prepareFromUrl, prepareGarmentFromUrl, stillLandmarks, stillPose, type Prepared } from "@/lib/tryon/photo-layer";
import { addedRegion } from "@/lib/tryon/realism-core";
import { seeItReal } from "@/lib/tryon/see-real";
import { LiveSegmenter, segmentStill, type Labels } from "@/lib/tryon/segment";
import { trackedShopUrl } from "@/lib/tryon/referral";
import { useWardrobe } from "@/lib/tryon/store";
import type {
  Category,
  FitResult,
  LiveMetrics,
  NailShape,
  Product,
  TryEvent,
  TryonState,
  WigStyle,
} from "@/lib/tryon/types";

/**
 * The mirror. Everything runs on the shopper's phone: MediaPipe tracks face,
 * hands and body; Three.js draws the piece with hair and cloth physics; the
 * fit maths turns the scan into centimetres and a size. Product photos are bent
 * round the head, swing, take the room's light and tuck behind hands (live-render).
 * Nothing is streamed to a paid model, so a live try-on costs nothing per second;
 * "See it real" sends one photo to ISIBUKO's own render server when asked.
 */

const WIG_STYLES: WigStyle[] = ["straight", "bob", "braids"];
const NAIL_SHAPES: NailShape[] = ["almond", "square", "stiletto"];

type Shot = { url: string; productName: string; real?: RealShot };
type Still = { photo: HTMLCanvasElement; lm: P[] | null; hairline: Hairline | null; labels?: Labels | null; pose?: PosePoint[] | null };
/** A photoreal render, with what is needed to wear its new hair or hat live. */
type RealShot = { before: HTMLCanvasElement; after: HTMLCanvasElement; lm: P[]; productId: string; category: string; ms: number };

const SAMPLES = [
  { id: "a", label: "Sample A", src: "/people/shopper-a.jpg" },
  { id: "b", label: "Sample B", src: "/people/shopper-b.jpg" },
];

async function fetchRemote(url: string): Promise<string | null> {
  try {
    const res = await fetchProductImage({ data: { url } });
    return res.ok ? res.dataUrl : null;
  } catch {
    return null;
  }
}

async function imageAsDataUrl(src: string): Promise<string | null> {
  if (src.startsWith("data:")) return src;
  if (/^https?:\/\//.test(src) && new URL(src, location.href).origin !== location.origin) return fetchRemote(src);
  try {
    const img = await loadImg(src);
    const k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.92);
  } catch {
    return null;
  }
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = src;
  });
}

export function MirrorApp({ initialProductId }: { initialProductId?: string }) {
  const { data, commit } = useWardrobe();
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<EngineHandle | null>(null);
  const stateRef = useRef<TryonState | null>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const stillRef = useRef<HTMLCanvasElement>(null);
  const lmRef = useRef<P[] | null>(null);
  const preparedRef = useRef<Prepared | null>(null);
  const photoOnRef = useRef(false);
  const tweakRef = useRef({ lift: 0, size: 1 });
  const rendererRef = useRef<LiveRenderer | null>(null);
  const stillRendererRef = useRef<LiveRenderer | null>(null);
  const segRef = useRef<LiveSegmenter | null>(null);
  /** Personal pieces made from photoreal renders, by product id. */
  const personalRef = useRef(new Map<string, Piece>());
  const pieceRef = useRef<Piece | null>(null);
  const garmentRef = useRef<GarmentPiece | null>(null);
  const poseRef = useRef<PosePoint[] | null>(null);
  const lookRef = useRef({ hairLength: 1, motion: 1 });
  const garmentTweakRef = useRef({ size: 1, length: 1 });

  const [activeId, setActiveId] = useState(initialProductId ?? "");
  const [filter, setFilter] = useState<Category | "all">("all");
  const [status, setStatus] = useState("Getting the mirror ready…");
  const [metrics, setMetrics] = useState<LiveMetrics | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shot, setShot] = useState<Shot | null>(null);

  const product = findProduct(data.products, activeId || undefined);

  const [color, setColor] = useState(product.color);
  const [style, setStyle] = useState<WigStyle>(product.style ?? "straight");
  const [nailShape, setNailShape] = useState<NailShape>(product.nailShape ?? "almond");
  const [hairLength, setHairLength] = useState(1);
  const [sway, setSway] = useState(0.55);
  const [wigLift, setWigLift] = useState(0);
  const [chosenSize, setChosenSize] = useState<string | null>(null);
  const [usePhoto, setUsePhoto] = useState(true);
  const [fitSize, setFitSize] = useState(1);
  const [garmentLength, setGarmentLength] = useState(1);
  const [photoState, setPhotoState] = useState<"none" | "loading" | "ready" | "failed">("none");
  const [still, setStill] = useState<Still | null>(null);
  const [real, setReal] = useState<"idle" | "working" | "off" | "error">("idle");
  const [realMsg, setRealMsg] = useState("");
  const [personalOn, setPersonalOn] = useState<string | null>(null);

  // Reset the look controls whenever a different piece goes on.
  useEffect(() => {
    setColor(product.color);
    setStyle(product.style ?? "straight");
    setNailShape(product.nailShape ?? "almond");
    setChosenSize(null);
  }, [product.id, product.color, product.style, product.nailShape]);

  // Head pieces with a photo are worn as the photo itself: cut out and fitted to the face.
  const fitKind = product.image ? fitKindFor(product.category) : null;
  // Tops with a flat-lay photo are worn as that photo, fitted and skinned to the body.
  const isGarment = Boolean(product.image && product.category === "shirt");
  useEffect(() => {
    preparedRef.current = null;
    garmentRef.current = null;
    if ((!fitKind && !isGarment) || !product.image) {
      setPhotoState("none");
      return;
    }
    let live = true;
    setPhotoState("loading");
    if (isGarment) {
      void prepareGarmentFromUrl(product.id, product.image, fetchRemote).then((g) => {
        if (!live) return;
        garmentRef.current = g ? { key: product.id, art: g.art, fit: g.fit, parts: g.parts } : null;
        setPhotoState(g ? "ready" : "failed");
      });
    } else if (fitKind) {
      void prepareFromUrl(product.id, product.image, fitKind, fetchRemote).then((prepared) => {
        if (!live) return;
        preparedRef.current = prepared;
        setPhotoState(prepared ? "ready" : "failed");
      });
    }
    return () => {
      live = false;
    };
  }, [product.id, product.image, fitKind, isGarment]);
  const photoOn = Boolean((fitKind || isGarment) && usePhoto && photoState === "ready");
  photoOnRef.current = photoOn;
  tweakRef.current = { lift: wigLift * 3, size: fitSize };
  garmentTweakRef.current = { size: fitSize, length: garmentLength };
  lookRef.current = { hairLength, motion: sway * 1.8 };
  // What is worn: this shopper's own photoreal piece if they made one, else the product photo.
  const personal = personalOn === product.id ? personalRef.current.get(product.id) ?? null : null;
  pieceRef.current = personal ?? (photoOn && preparedRef.current ? pieceFromProduct(product.id, preparedRef.current) : null);
  const garmentOn = photoOn && isGarment;
  const garmentOnRef = useRef(false);
  garmentOnRef.current = garmentOn;

  // Every adjustment a shopper makes to a photo try-on is a lesson in how it should sit.
  useEffect(() => {
    if (!photoOn || (wigLift === 0 && fitSize === 1)) return;
    const t = setTimeout(() => {
      commit((current) => ({
        ...current,
        events: [
          {
            id: `${Date.now()}-tw`,
            at: Date.now(),
            productId: product.id,
            productName: product.name,
            size: null,
            source: "live-scan" as const,
            kind: "fit-tweak" as const,
            category: product.category,
            tweak: { lift: wigLift * 3, size: fitSize },
          },
          ...current.events,
        ].slice(0, 200),
      }));
    }, 2500);
    return () => clearTimeout(t);
    // Only the values matter; the product is read when the timer fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wigLift, fitSize, photoOn]);

  const body = metrics?.body ?? priorFromHeight(data.heightCm, data.headCircCm);
  const fit: FitResult | null = useMemo(
    () =>
      product.sizes.length
        ? matchSize(product.sizes, {
            chestCm: body.chestCm,
            waistCm: body.waistCm,
            shoulderCm: body.shoulderCm,
            headCircCm: body.headCircCm,
            wristCm: body.wristCm,
            fingerCm: body.fingerCm,
            faceWidthCm: body.faceWidthCm,
            hipCm: body.hipCm,
          })
        : null,
    [product.sizes, body],
  );
  const wornLabel = chosenSize ?? fit?.size ?? null;
  const worn = product.sizes.find((row) => row.label === wornLabel) ?? null;

  // The engine reads this every frame, so it lives in a ref, not in React state.
  stateRef.current = {
    productId: product.id,
    category: product.category,
    color,
    material: product.material,
    style,
    nailShape,
    wigSize: 1,
    wigLift,
    hairLength,
    sway,
    heightCm: data.heightCm,
    headCircCm: data.headCircCm,
    wornChest: worn?.chest ?? null,
    wornWaist: worn?.waist ?? null,
    wornHip: worn?.hip ?? null,
    // The photo needs a real face to sit on; until one is seen the 3D piece stays on.
    photoFit: photoOn && camOn && Boolean(isGarment ? metrics?.pose : metrics?.face),
  };

  useEffect(() => {
    const stage = stageRef.current;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!stage || !video || !canvas) return;
    let handle: EngineHandle | null = null;
    let dead = false;
    // Loaded in the browser only: the trackers and WebGL have no business on the server.
    void import("@/lib/tryon/engine")
      .then(({ startEngine }) => {
        if (dead) return;
        handle = startEngine({
          stage,
          video,
          canvas,
          getState: () => stateRef.current as TryonState,
          onMetrics: (next) => setMetrics(next),
          onStatus: (next) => setStatus(next),
          onPose: (marks) => {
            const v = videoRef.current;
            poseRef.current = marks && v?.videoWidth ? marks.map((p) => ({ x: p.x * v.videoWidth, y: p.y * v.videoHeight, visibility: p.visibility })) : null;
          },
          onFace: (marks) => {
            const v = videoRef.current;
            lmRef.current = marks && v?.videoWidth ? marks.map((p) => ({ x: p.x * v.videoWidth, y: p.y * v.videoHeight })) : null;
          },
        });
        engineRef.current = handle;
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : "This browser could not start the 3D mirror.");
      });
    return () => {
      dead = true;
      handle?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Live photo layer: follows the face every frame, finds the hairline every few frames.
  useEffect(() => {
    let raf = 0;
    let frame = 0;
    let hairline: Hairline | null = null;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const ov = overlayRef.current;
      const three = canvasRef.current;
      const video = videoRef.current;
      if (!ov || !three || !video) return;
      const g = ov.getContext("2d");
      if (!g) return;
      // Sit exactly where the 3D layer sits (the engine cover-fits it to the video).
      for (const key of ["left", "top", "width", "height"] as const) {
        if (ov.style[key] !== three.style[key]) ov.style[key] = three.style[key];
      }
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const lm = lmRef.current;
      const piece = pieceRef.current;
      const garment = garmentOnRef.current ? garmentRef.current : null;
      const pose = poseRef.current;
      if (vw && vh && garment && pose) {
        if (ov.width !== vw || ov.height !== vh) {
          ov.width = vw;
          ov.height = vh;
        }
        g.clearRect(0, 0, vw, vh);
        if (!segRef.current) segRef.current = new LiveSegmenter();
        segRef.current.feed(video, vw, vh);
        if (!rendererRef.current) rendererRef.current = new LiveRenderer();
        rendererRef.current.drawGarment(g, video, garment, pose, garmentTweakRef.current, { t: performance.now() / 1000, labels: segRef.current.latest });
        return;
      }
      if (!vw || !vh || !piece || !lm || garment) {
        if (ov.width) g.clearRect(0, 0, ov.width, ov.height);
        hairline = null;
        rendererRef.current?.reset();
        return;
      }
      if (ov.width !== vw || ov.height !== vh) {
        ov.width = vw;
        ov.height = vh;
      }
      if (!hairline || frame++ % 6 === 0) hairline = hairlineFrom(video, vw, vh, lm);
      g.clearRect(0, 0, vw, vh);
      // Segmentation (hands, hair, skin) runs beside the draw loop on a small copy.
      if (!segRef.current) segRef.current = new LiveSegmenter();
      segRef.current.feed(video, vw, vh);
      if (!rendererRef.current) rendererRef.current = new LiveRenderer();
      rendererRef.current.draw(g, video, piece, lm, hairline, tweakRef.current, {
        t: performance.now() / 1000,
        labels: segRef.current.latest,
        hairLength: lookRef.current.hairLength,
        motion: lookRef.current.motion,
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Still photo: redraw whenever the piece or the fit changes.
  useEffect(() => {
    const c = stillRef.current;
    if (!still || !c) return;
    c.width = still.photo.width;
    c.height = still.photo.height;
    const g = c.getContext("2d");
    if (!g) return;
    g.drawImage(still.photo, 0, 0);
    if (!stillRendererRef.current) stillRendererRef.current = new LiveRenderer();
    if (garmentOn && garmentRef.current && still.pose) {
      stillRendererRef.current.drawGarment(g, still.photo, garmentRef.current, still.pose, { size: fitSize, length: garmentLength }, {
        t: 0,
        still: true,
        labels: still.labels ?? null,
      });
      return;
    }
    const piece = pieceRef.current;
    if (!piece || !still.lm || !still.hairline) return;
    stillRendererRef.current.draw(g, still.photo, piece, still.lm, still.hairline, { lift: wigLift * 3, size: fitSize }, {
      t: 0,
      still: true,
      labels: still.labels ?? null,
    });
  }, [still, photoOn, photoState, product.id, wigLift, fitSize, personalOn, garmentOn, garmentLength]);

  async function useStill(src: string | File) {
    setError(null);
    try {
      const img = new Image();
      const url = typeof src === "string" ? src : URL.createObjectURL(src);
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("photo"));
        img.src = url;
      });
      const k = Math.min(1, 960 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d")?.drawImage(img, 0, 0, c.width, c.height);
      setStatus("Finding you in the photo…");
      const [lm, pose] = await Promise.all([stillLandmarks(c), stillPose(c)]);
      if (!lm && !pose) {
        setError("No one found in that photo. (The finders download once, so the first try needs internet.)");
        return;
      }
      setStill({ photo: c, lm, hairline: lm ? hairlineFrom(c, c.width, c.height, lm) : null, pose });
      setStatus(pose ? "Your photo. Tap a top, hat, wig or glasses." : "Your photo. Tap a hat, wig or glasses.");
      // Hands, hair and skin in the photo, so pieces can tuck behind them.
      void segmentStill(c).then((labels) => setStill((cur) => (cur && cur.photo === c ? { ...cur, labels } : cur)));
    } catch {
      setError("That photo could not be opened.");
    }
  }

  async function openCamera() {
    setError(null);
    try {
      await engineRef.current?.startCamera();
      setCamOn(true);
    } catch {
      setError("The camera did not open. Allow camera access for this site and try again.");
    }
  }

  function closeCamera() {
    engineRef.current?.stopCamera();
    setCamOn(false);
  }

  function log(kind: TryEvent["kind"], target: Product, size: string | null) {
    commit((current) => ({
      ...current,
      events: [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          at: Date.now(),
          productId: target.id,
          productName: target.name,
          size,
          source: metrics?.body.source ?? "height-prior",
          kind,
        },
        ...current.events,
      ].slice(0, 200),
    }));
  }

  function wear(next: Product) {
    setActiveId(next.id);
    setShot(null);
    log("try", next, null);
  }

  /** Mirror the camera frame and the 3D layer into one picture, the way the shopper sees it. */
  function snapshot() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (still && stillRef.current) {
      const c = stillRef.current;
      setShot({ url: c.toDataURL("image/jpeg", 0.9), productName: product.name });
      log("snapshot", product, wornLabel);
      return;
    }
    if (!canvas) return;
    // Wait for the engine's next render so the WebGL buffer still holds the frame.
    requestAnimationFrame(() => {
      const w = canvas.width;
      const h = canvas.height;
      if (!w || !h) return;
      const full = document.createElement("canvas");
      full.width = w;
      full.height = h;
      const fctx = full.getContext("2d");
      if (!fctx) return;
      fctx.translate(w, 0);
      fctx.scale(-1, 1);
      if (camOn && video?.videoWidth) fctx.drawImage(video, 0, 0, w, h);
      else {
        fctx.fillStyle = "#14110e";
        fctx.fillRect(0, 0, w, h);
      }
      fctx.drawImage(canvas, 0, 0, w, h);
      if (camOn && photoOn && overlayRef.current?.width) fctx.drawImage(overlayRef.current, 0, 0, w, h);

      // The 3D layer is cover-fitted and overflows the frame; keep only what the shopper saw.
      const stage = stageRef.current?.getBoundingClientRect();
      const box = canvas.getBoundingClientRect();
      const k = box.width ? w / box.width : 1;
      const sx = stage ? Math.max(0, (stage.left - box.left) * k) : 0;
      const sy = stage ? Math.max(0, (stage.top - box.top) * k) : 0;
      const sw = stage ? Math.min(w - sx, stage.width * k) : w;
      const sh = stage ? Math.min(h - sy, stage.height * k) : h;
      const out = document.createElement("canvas");
      out.width = Math.round(sw);
      out.height = Math.round(sh);
      const ctx = out.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(full, sx, sy, sw, sh, 0, 0, out.width, out.height);
      const bar = Math.max(36, Math.round(out.height * 0.07));
      ctx.fillStyle = "rgba(20,17,14,0.55)";
      ctx.fillRect(0, out.height - bar, out.width, bar);
      ctx.fillStyle = "#f3eadf";
      ctx.font = `600 ${Math.round(bar * 0.42)}px system-ui, sans-serif`;
      ctx.fillText(`Isibuko · ${product.name}${wornLabel ? ` · ${wornLabel}` : ""}`, Math.round(bar * 0.4), out.height - Math.round(bar * 0.36));
      setShot({ url: out.toDataURL("image/jpeg", 0.9), productName: product.name });
      log("snapshot", product, wornLabel);
    });
  }

  /**
   * Photoreal render on ISIBUKO's own GPU server: the shopper really wearing the piece, with
   * their own light, hair and shape. For hats, wigs and glasses the new piece can then be
   * worn live, so the photoreal look moves with them at no further cost.
   */
  async function seeReal() {
    setRealMsg("");
    const video = videoRef.current;
    let src: HTMLCanvasElement | HTMLVideoElement | null = null;
    let lm: P[] | null = null;
    if (still) {
      src = still.photo;
      lm = still.lm;
    } else if (camOn && video?.videoWidth && lmRef.current) {
      src = video;
      lm = lmRef.current;
    }
    if (!src || !lm) {
      setReal("error");
      setRealMsg("Open the camera (face in frame) or pick a photo first.");
      return;
    }
    if (!product.image) {
      setReal("error");
      setRealMsg("This piece has no product photo to render from.");
      return;
    }
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.width;
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.height;
    const k = Math.min(1, 1024 / Math.max(sw, sh));
    const before = document.createElement("canvas");
    before.width = Math.round(sw * k);
    before.height = Math.round(sh * k);
    before.getContext("2d")?.drawImage(src, 0, 0, before.width, before.height);
    const lm0 = lm.map((p) => (p ? { x: p.x * k, y: p.y * k } : p));
    setReal("working");
    try {
      const productUrl = await imageAsDataUrl(product.image);
      if (!productUrl) throw new Error("photo");
      const res = await seeItReal({
        data: { person: before.toDataURL("image/jpeg", 0.9), product: productUrl, category: product.category, name: product.name },
      });
      if (!res.ok) {
        setReal(res.off ? "off" : "error");
        setRealMsg(res.error);
        return;
      }
      const img = await loadImg(res.image);
      const after = document.createElement("canvas");
      after.width = before.width;
      after.height = before.height;
      after.getContext("2d")?.drawImage(img, 0, 0, after.width, after.height);
      setShot({
        url: after.toDataURL("image/jpeg", 0.92),
        productName: product.name,
        real: { before, after, lm: lm0, productId: product.id, category: product.category, ms: res.ms },
      });
      setReal("idle");
      log("snapshot", product, wornLabel);
    } catch {
      setReal("error");
      setRealMsg("The product photo could not be read.");
    }
  }

  /** Keep only what the render added (the new hair, the hat) and wear it live. */
  function wearRealLive(r: RealShot) {
    const kind = fitKindFor(r.category);
    if (!kind) return;
    const read = (c: HTMLCanvasElement) => {
      const d = c.getContext("2d")?.getImageData(0, 0, c.width, c.height);
      return d ? { data: d.data, width: c.width, height: c.height } : null;
    };
    const a = read(r.before);
    const b = read(r.after);
    if (!a || !b) return;
    const mask = addedRegion(a, b, r.lm, kind);
    const art = document.createElement("canvas");
    art.width = b.width;
    art.height = b.height;
    const out = new ImageData(new Uint8ClampedArray(b.data), b.width, b.height);
    for (let i = 0; i < mask.length; i++) out.data[i * 4 + 3] = mask[i];
    art.getContext("2d")?.putImageData(out, 0, 0);
    personalRef.current.set(r.productId, personalPiece(`personal:${r.productId}:${Date.now()}`, kind, art, r.lm));
    setPersonalOn(r.productId);
    setShot(null);
    setStatus("Wearing your photoreal piece live. Move, turn and tilt.");
  }

  async function shareShot() {
    if (!shot) return;
    try {
      const blob = await (await fetch(shot.url)).blob();
      const file = new File([blob], `isibuko-${product.id}.jpg`, { type: "image/jpeg" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `Me in ${shot.productName}` });
        return;
      }
    } catch {
      /* fall through to download */
    }
    const a = document.createElement("a");
    a.href = shot.url;
    a.download = `isibuko-${product.id}.jpg`;
    a.click();
  }

  function buy() {
    const url = trackedShopUrl(product, wornLabel);
    if (!url) return;
    log("shop-click", product, wornLabel);
    window.open(url, "_blank", "noopener");
  }

  const shopUrl = trackedShopUrl(product, wornLabel);
  const pieces = data.products
    .filter((item) => filter === "all" || item.category === filter)
    .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
  const presentCategories = CATEGORY_ORDER.filter((cat) => data.products.some((p) => p.category === cat));
  const tracking = metrics
    ? [
        metrics.face ? "face" : null,
        metrics.hands ? `${metrics.hands} hand${metrics.hands > 1 ? "s" : ""}` : null,
        metrics.pose ? "body" : null,
      ].filter(Boolean)
    : [];

  return (
    <main className="min-h-screen bg-paper text-ink">
      <Nav />
      <div className="mx-auto max-w-6xl px-5 py-6">
        <p className="text-sm tracking-widest text-clay uppercase">Live mirror · runs on your phone</p>
        <h1 className="font-display mt-2 max-w-3xl text-3xl leading-tight md:text-5xl">
          Wear it before you buy it.
        </h1>

        <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <section className="min-w-0">
            <div
              ref={stageRef}
              className="relative aspect-[3/4] w-full scale-x-[-1] overflow-hidden rounded-[28px] bg-ink md:aspect-[4/3]"
            >
              <video
                ref={videoRef}
                className={`absolute inset-0 h-full w-full object-cover ${camOn ? "" : "opacity-0"}`}
                autoPlay
                muted
                playsInline
              />
              <canvas ref={canvasRef} className="absolute" />
              <canvas ref={overlayRef} className="pointer-events-none absolute" />
              {still && (
                // The stage is mirrored for the live camera; a photo is shown the right way round.
                <canvas ref={stillRef} className="absolute inset-0 h-full w-full scale-x-[-1] bg-ink object-contain" />
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {camOn ? (
                <button type="button" className="min-h-11 rounded-full border border-line/60 px-5" onClick={closeCamera}>
                  Camera off
                </button>
              ) : (
                <button type="button" className="min-h-11 rounded-full bg-ink px-5 text-paper" onClick={() => void openCamera()}>
                  Open camera
                </button>
              )}
              <button type="button" className="min-h-11 rounded-full bg-ink px-5 text-paper" onClick={snapshot}>
                Take a picture
              </button>
              <button
                type="button"
                className="min-h-11 rounded-full border border-ink px-5 disabled:opacity-50"
                disabled={real === "working"}
                onClick={() => void seeReal()}
              >
                {real === "working" ? "Rendering…" : "See it real"}
              </button>
              {shopUrl ? (
                <button type="button" className="min-h-11 rounded-full bg-clay px-5 text-paper" onClick={buy}>
                  Buy{wornLabel ? ` size ${wornLabel}` : ""}
                  {product.priceZar ? ` · R${product.priceZar.toLocaleString("en-ZA")}` : ""}
                </button>
              ) : null}
              {metrics && (
                <span className="text-xs text-ink-muted">
                  {tracking.length ? `Tracking ${tracking.join(", ")}` : camOn ? "Step into frame" : "Mannequin"} ·{" "}
                  {metrics.fps} fps
                </span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-ink-muted">No camera? Try on a photo:</span>
              <label className="inline-flex min-h-10 cursor-pointer items-center rounded-full border border-line/40 px-4">
                Upload a selfie
                <input
                  type="file"
                  accept="image/*"
                  capture="user"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void useStill(f);
                  }}
                />
              </label>
              {SAMPLES.map((s) => (
                <button key={s.id} type="button" className="min-h-10 rounded-full border border-line/40 px-4" onClick={() => void useStill(s.src)}>
                  {s.label}
                </button>
              ))}
              {still && (
                <button type="button" className="min-h-10 rounded-full bg-ink px-4 text-paper" onClick={() => setStill(null)}>
                  Back to live
                </button>
              )}
            </div>
            {still && !fitKind && !isGarment && (
              <p className="mt-2 text-sm text-ink-muted">On a photo you can try tops, hats, wigs and glasses. The live camera does everything.</p>
            )}
            {still && isGarment && !still.pose && (
              <p className="mt-2 text-sm text-ink-muted">Tops need your shoulders in the photo. Try a half-body picture.</p>
            )}
            {realMsg && (
              <p className="mt-2 text-sm text-clay">
                {realMsg}
                {real === "off" && " The live mirror keeps working; photoreal renders switch on once the ISIBUKO render server is set up."}
              </p>
            )}
            {personalOn === product.id && (
              <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-ink-muted">Wearing your photoreal version.</span>
                <button type="button" className="min-h-10 rounded-full border border-line/40 px-4" onClick={() => setPersonalOn(null)}>
                  Back to the product photo
                </button>
              </p>
            )}
            {error ? (
              <p className="mt-3 text-sm text-clay">{error}</p>
            ) : (
              <p className="mt-3 text-sm text-ink-muted">{status}</p>
            )}

            {shot && (
              <div className="mt-4 rounded-3xl border border-line/30 p-3">
                <img src={shot.url} alt={`You wearing ${shot.productName}`} className="w-full rounded-2xl" />
                {shot.real && (
                  <p className="mt-2 text-xs text-ink-muted">
                    Photoreal render, {(shot.real.ms / 1000).toFixed(1)} s.
                    {fitKindFor(shot.real.category) ? "" : " Clothes render on photos for now; live photoreal clothes come with the streaming model."}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {shot.real && fitKindFor(shot.real.category) && camOn && !still && (
                    <button type="button" className="min-h-11 rounded-full bg-clay px-5 text-paper" onClick={() => shot.real && wearRealLive(shot.real)}>
                      Wear this live
                    </button>
                  )}
                  <button type="button" className="min-h-11 rounded-full bg-ink px-5 text-paper" onClick={() => void shareShot()}>
                    Share or save
                  </button>
                  <button type="button" className="min-h-11 rounded-full border border-line/60 px-5" onClick={() => setShot(null)}>
                    Close
                  </button>
                </div>
              </div>
            )}
          </section>

          <aside className="min-w-0 space-y-5">
            <div>
              <p className="text-xs tracking-wide text-ink-muted uppercase">{CATEGORY_LABEL[product.category]}</p>
              <h2 className="font-display text-2xl leading-tight">{product.name}</h2>
              <p className="mt-1 text-sm text-ink-muted">{product.blurb}</p>
            </div>

            <div>
              <h3 className="text-sm font-semibold">Your size</h3>
              {fit ? (
                <>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {product.sizes.map((row) => (
                      <button
                        key={row.label}
                        type="button"
                        onClick={() => setChosenSize(row.label)}
                        className={`min-h-10 min-w-12 rounded-full border px-3 text-sm ${
                          row.label === wornLabel ? "border-ink bg-ink text-paper" : "border-line/40"
                        }`}
                      >
                        {row.label}
                        {row.label === fit.size ? " ✓" : ""}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-sm">
                    Best match <strong>{fit.size}</strong>
                    {body.source === "live-scan" ? " from your live scan." : " from your height. Open the camera for a scan."}
                  </p>
                  {fit.warning && <p className="mt-1 text-sm text-clay">{fit.warning}</p>}
                  <p className="mt-1 text-xs text-ink-muted">{fit.detail}</p>
                </>
              ) : (
                <p className="mt-1 text-sm text-ink-muted">One size. It follows your face, hands or body live.</p>
              )}
            </div>

            {!shopUrl && (
              <p className="text-xs text-ink-muted">
                No shop link on this piece yet. Paste the product page on the Rail to get a Buy button.
              </p>
            )}

            <div className="space-y-3">
              <h3 className="text-sm font-semibold">Adjust the look</h3>
              {(fitKind || isGarment) && (
                <div className="space-y-3 rounded-2xl border border-line/30 p-3">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setUsePhoto(true)}
                      className={`min-h-10 flex-1 rounded-full border px-3 text-sm ${usePhoto ? "border-ink bg-ink text-paper" : "border-line/40"}`}
                    >
                      Product photo
                    </button>
                    <button
                      type="button"
                      onClick={() => setUsePhoto(false)}
                      className={`min-h-10 flex-1 rounded-full border px-3 text-sm ${!usePhoto ? "border-ink bg-ink text-paper" : "border-line/40"}`}
                    >
                      3D model
                    </button>
                  </div>
                  {usePhoto && photoState === "loading" && <p className="text-xs text-ink-muted">Cutting the product out of its photo…</p>}
                  {usePhoto && photoState === "failed" && (
                    <p className="text-xs text-clay">This photo could not be cut out (busy background?). Showing the 3D model instead.</p>
                  )}
                  {photoOn && isGarment && (
                    <>
                      <Slider label="Size" min={0.85} max={1.2} step={0.01} value={fitSize} onChange={setFitSize} />
                      <Slider label="Length" min={0.8} max={1.25} step={0.01} value={garmentLength} onChange={setGarmentLength} />
                      <p className="text-xs text-ink-muted">
                        Fitted to your shoulders and torso; sleeves follow your arms. Your own folds and light show through, and your old top is painted out.
                      </p>
                    </>
                  )}
                  {photoOn && !isGarment && (
                    <>
                      <Slider label="Hairline (up − / down +)" min={-3} max={3} step={0.1} value={wigLift} onChange={setWigLift} />
                      <Slider label="Size" min={0.8} max={1.25} step={0.01} value={fitSize} onChange={setFitSize} />
                      {product.category === "wig" && <Slider label="Movement" min={0} max={1} step={0.05} value={sway} onChange={setSway} />}
                      <p className="text-xs text-ink-muted">
                        {product.category === "wig"
                          ? "The wig's hairline is matched to yours. Your face always stays visible."
                          : product.category === "hat"
                            ? "The band sits on your hairline, sized to your head."
                            : "Centred on your eyes, sized to your face."}
                      </p>
                    </>
                  )}
                </div>
              )}
              <label className="flex items-center justify-between gap-3 text-sm">
                Colour
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-9 w-14" />
              </label>
              {product.category === "wig" && !photoOn && (
                <>
                  <div className="flex flex-wrap gap-2">
                    {WIG_STYLES.map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setStyle(item)}
                        className={`min-h-10 rounded-full border px-4 text-sm capitalize ${
                          item === style ? "border-ink bg-ink text-paper" : "border-line/40"
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                  <Slider label="Length" min={0.5} max={1.8} step={0.05} value={hairLength} onChange={setHairLength} />
                  <Slider label="Movement" min={0} max={1} step={0.05} value={sway} onChange={setSway} />
                  {!photoOn && <Slider label="Hairline" min={-2} max={2} step={0.1} value={wigLift} onChange={setWigLift} />}
                </>
              )}
              {product.category === "nails" && (
                <div className="flex flex-wrap gap-2">
                  {NAIL_SHAPES.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setNailShape(item)}
                      className={`min-h-10 rounded-full border px-4 text-sm capitalize ${
                        item === nailShape ? "border-ink bg-ink text-paper" : "border-line/40"
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              )}
              <label className="flex items-center justify-between gap-3 text-sm">
                Your height (cm)
                <input
                  type="number"
                  min={120}
                  max={220}
                  value={data.heightCm}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next) && next >= 120 && next <= 220) {
                      commit((current) => ({ ...current, heightCm: next }));
                    }
                  }}
                  className="w-20 rounded-lg border border-line/40 bg-transparent px-2 py-1 text-right"
                />
              </label>
              <p className="text-xs text-ink-muted">
                Height sets the scale of the scan, so centimetres come out right. Pinch hair or a necklace bead on
                camera to move it.
              </p>
            </div>
          </aside>
        </div>

        <div className="mt-8">
          <div className="flex gap-2 overflow-x-auto pb-2">
            {(["all", ...presentCategories] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setFilter(cat)}
                className={`min-h-10 shrink-0 rounded-full border px-4 text-sm ${
                  cat === filter ? "border-ink bg-ink text-paper" : "border-line/40"
                }`}
              >
                {cat === "all" ? "All" : CATEGORY_LABEL[cat]}
              </button>
            ))}
          </div>
          <ul className="mt-3 flex gap-3 overflow-x-auto pb-2">
            {pieces.map((piece) => {
              const on = piece.id === product.id;
              return (
                <li key={piece.id} className="w-28 shrink-0">
                  <button type="button" className="w-full text-left" onClick={() => wear(piece)}>
                    {piece.image ? (
                      <img
                        src={piece.image}
                        alt=""
                        className={`aspect-[3/4] w-full rounded-2xl object-cover ${on ? "ring-2 ring-ink ring-offset-2" : ""}`}
                      />
                    ) : (
                      <span
                        className={`block aspect-[3/4] w-full rounded-2xl ${on ? "ring-2 ring-ink ring-offset-2" : ""}`}
                        style={{ background: piece.color }}
                      />
                    )}
                    <span className="mt-2 block text-xs tracking-wide text-ink-muted uppercase">
                      {CATEGORY_LABEL[piece.category]}
                    </span>
                    <span className="block text-sm leading-tight">{piece.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </main>
  );
}

function Slider(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="flex justify-between">
        {props.label}
        <span className="text-ink-muted">{props.value.toFixed(2)}</span>
      </span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className="mt-1 w-full"
      />
    </label>
  );
}
