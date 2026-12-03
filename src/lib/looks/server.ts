import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { buildLookPrompt, LookError, type LookRequest } from "@/lib/looks/prompt";

/**
 * Renders a Look: the shopper's photo (plus an optional reference and product photo) edited
 * by an image model under the instruction built from the registry.
 *
 * Providers, in order:
 *  1. ISIBUKO's own render server (ISIBUKO_GPU_URL [+ ISIBUKO_GPU_KEY]) — open models,
 *     rented by the second: services/isibuko-render.
 *  2. Google Gemini image editing (GEMINI_API_KEY or GOOGLE_API_KEY), model from
 *     ISIBUKO_LOOKS_IMAGE_MODEL (default gemini-3.1-flash-image).
 *
 * POPIA: the photos are sent to the provider for this one render and are not stored by
 * ISIBUKO; the browser must confirm the shopper agreed to that for this render.
 */
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const photo = z.string().max(7_000_000).regex(DATA_URL);

const input = z.object({
  person: photo,
  reference: photo.optional(),
  product: photo.optional(),
  productName: z.string().max(80).optional(),
  domainId: z.string().min(1).max(40),
  itemId: z.string().max(60).optional(),
  custom: z.record(z.string().max(40), z.string().max(40)).optional(),
  borrow: z.array(z.string().max(40)).max(12).optional(),
  note: z.string().max(400).optional(),
  consent: z.literal(true),
});

export type LookResult = { ok: true; image: string; provider: string; ms: number } | { ok: false; error: string; off?: boolean };

const hits: number[] = [];
const WINDOW_MS = 10 * 60 * 1000;
const MAX_CALLS = Number(process.env.ISIBUKO_LOOKS_MAX_PER_10MIN ?? 20);

function allow(): boolean {
  const now = Date.now();
  while (hits.length && now - hits[0] > WINDOW_MS) hits.shift();
  if (hits.length >= MAX_CALLS) return false;
  hits.push(now);
  return true;
}

export const renderLook = createServerFn({ method: "POST" })
  .inputValidator((raw: unknown) => input.parse(raw))
  .handler(async ({ data }: { data: z.infer<typeof input> }): Promise<LookResult> => {
    let built;
    try {
      const req: LookRequest = {
        domainId: data.domainId,
        itemId: data.itemId,
        custom: data.custom,
        reference: data.reference ? { borrow: data.borrow ?? [] } : null,
        product: data.product ? { name: data.productName ?? "" } : null,
        note: data.note,
      };
      built = buildLookPrompt(req);
    } catch (err) {
      return { ok: false, error: err instanceof LookError ? err.message : "That request could not be understood." };
    }
    const pics = built.images.map((k) => (k === "person" ? data.person : k === "reference" ? data.reference! : data.product!));
    const started = Date.now();

    const own = process.env.ISIBUKO_GPU_URL;
    const gemini = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY;
    if (!own && !gemini) return { ok: false, off: true, error: "Photoreal looks are not connected yet." };
    if (!allow()) return { ok: false, error: "Lots of looks in a short time. Wait a few minutes and try again." };

    if (own) {
      const r = await viaOwnServer(own, built.prompt, pics);
      if (r.ok) return { ...r, ms: Date.now() - started };
      if (!gemini) return r;
    }
    const r = await viaGemini(gemini!, built.prompt, pics);
    return r.ok ? { ...r, ms: Date.now() - started } : r;
  });

async function viaOwnServer(base: string, prompt: string, images: string[]): Promise<LookResult> {
  const serverless = /api\.runpod\.ai/.test(base);
  const payload = { prompt, images };
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}${serverless ? "/runsync" : "/v1/edit"}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.ISIBUKO_GPU_KEY ? { authorization: `Bearer ${process.env.ISIBUKO_GPU_KEY}` } : {}),
      },
      body: JSON.stringify(serverless ? { input: { mode: "edit", ...payload } } : payload),
      signal: AbortSignal.timeout(110_000),
    });
    if (!res.ok) return { ok: false, error: res.status >= 500 ? "The render server is waking up. Try again in a minute." : `The render server said ${res.status}.` };
    const body = (await res.json()) as { image?: string; output?: { image?: string } };
    const image = body.output?.image ?? body.image;
    if (!image || !DATA_URL.test(image)) return { ok: false, error: "The render server sent back no picture." };
    return { ok: true, image, provider: "isibuko-render", ms: 0 };
  } catch {
    return { ok: false, error: "The render server could not be reached." };
  }
}

async function viaGemini(apiKey: string, prompt: string, images: string[]): Promise<LookResult> {
  const model = process.env.ISIBUKO_LOOKS_IMAGE_MODEL ?? "gemini-3.1-flash-image";
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model,
        store: false,
        input: [
          { type: "text", text: prompt },
          ...images.map((d) => {
            const [head, data] = d.split(",", 2);
            return { type: "image", mime_type: head.slice(5, head.indexOf(";")), data };
          }),
        ],
        response_format: { type: "image", mime_type: "image/jpeg" },
      }),
      signal: AbortSignal.timeout(110_000),
    });
    if (!res.ok) return { ok: false, error: res.status === 429 ? "The image service is busy. Try again shortly." : `The image service said ${res.status}.` };
    const body = (await res.json()) as {
      output_image?: { data?: string; mime_type?: string };
      steps?: { type?: string; content?: { type?: string; data?: string; mime_type?: string }[] }[];
    };
    const blocks = (body.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []).filter((c) => c.type === "image" && c.data);
    const img = body.output_image?.data ? body.output_image : blocks[blocks.length - 1];
    if (!img?.data) return { ok: false, error: "The image service sent back no picture (it may have declined this photo)." };
    return { ok: true, image: `data:${img.mime_type ?? "image/jpeg"};base64,${img.data}`, provider: `gemini:${model}`, ms: 0 };
  } catch {
    return { ok: false, error: "The image service could not be reached." };
  }
}
