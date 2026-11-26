import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/**
 * "See it real": the shopper's photo and the product photo go to ISIBUKO's own render server
 * (gpu-server/, rented by the second, open models with commercial licences), which redraws
 * the shopper actually wearing the piece. The server address and key stay on our server.
 *
 * Set ISIBUKO_GPU_URL (and ISIBUKO_GPU_KEY) in the hosting settings to switch it on. For
 * RunPod Serverless the URL is https://api.runpod.ai/v2/<endpoint-id> and the key is the
 * RunPod API key.
 */
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX = 9_000_000;

export const seeItReal = createServerFn({ method: "POST" })
  .validator(
    z.object({
      person: z.string().max(MAX).regex(DATA_URL),
      product: z.string().max(MAX).regex(DATA_URL),
      category: z.enum(["wig", "hat", "glasses", "earrings", "necklace", "watch", "ring", "nails", "shirt", "pants"]),
      name: z.string().max(120).optional(),
    }),
  )
  .handler(async ({ data }): Promise<{ ok: true; image: string; engine: string; ms: number } | { ok: false; error: string; off?: boolean }> => {
    const base = process.env.ISIBUKO_GPU_URL;
    if (!base) return { ok: false, off: true, error: "Photoreal mode is not connected yet." };
    const started = Date.now();
    // Two ways to host the same server: an always-on pod (POST /v1/tryon) or RunPod
    // Serverless, which bills only while rendering (POST /runsync with {input}).
    const serverless = /api\.runpod\.ai/.test(base);
    const payload = { person: data.person, garment: data.product, category: data.category, name: data.name ?? "" };
    try {
      const res = await fetch(serverless ? `${base.replace(/\/$/, "")}/runsync` : `${base.replace(/\/$/, "")}/v1/tryon`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(process.env.ISIBUKO_GPU_KEY ? { authorization: `Bearer ${process.env.ISIBUKO_GPU_KEY}` } : {}),
        },
        body: JSON.stringify(serverless ? { input: payload } : payload),
        signal: AbortSignal.timeout(110_000),
      });
      if (!res.ok) {
        // A sleeping serverless GPU answers slowly or with 5xx while it wakes.
        return { ok: false, error: res.status >= 500 ? "The render server is waking up. Try again in a minute." : `The render server said ${res.status}.` };
      }
      const body = (await res.json()) as { image?: string; engine?: string; status?: string; output?: { image?: string; engine?: string; error?: string } };
      const out = serverless ? (body.output ?? {}) : body;
      if (serverless && body.status && body.status !== "COMPLETED") {
        return { ok: false, error: body.status === "IN_QUEUE" || body.status === "IN_PROGRESS" ? "The render server is waking up. Try again in a minute." : "The render failed." };
      }
      if (!out.image || !DATA_URL.test(out.image)) return { ok: false, error: "The render server sent back no picture." };
      return { ok: true, image: out.image, engine: out.engine ?? "", ms: Date.now() - started };
    } catch (err) {
      const timeout = err instanceof Error && err.name === "TimeoutError";
      return { ok: false, error: timeout ? "The render took too long. Try again." : "The render server could not be reached." };
    }
  });
