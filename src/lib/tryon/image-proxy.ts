import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { assertPublic } from "@/lib/tryon/shop-link";

const MAX_BYTES = 6 * 1024 * 1024;

/**
 * Product photos from other shops can be shown but not read by the browser (cross-site rules),
 * and the try-on has to read pixels to cut the product out. This fetches a public product photo
 * on the server and hands it back as a data URL.
 */
export const fetchProductImage = createServerFn({ method: "POST" })
  .validator(z.object({ url: z.string().url().max(2000) }))
  .handler(async ({ data }): Promise<{ ok: true; dataUrl: string } | { ok: false; error: string }> => {
    try {
      const url = new URL(data.url);
      if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "Only web links can be used." };
      assertPublic(url.toString());
      const res = await fetch(url, { redirect: "follow", headers: { accept: "image/*" }, signal: AbortSignal.timeout(10000) });
      if (!res.ok) return { ok: false, error: `The shop answered ${res.status}.` };
      assertPublic(res.url || url.toString());
      const type = (res.headers.get("content-type") || "").split(";")[0].trim();
      if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) return { ok: false, error: "That link is not a photo." };
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > MAX_BYTES) return { ok: false, error: "That photo is too big." };
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return { ok: true, dataUrl: `data:${type};base64,${btoa(bin)}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "The photo could not be fetched." };
    }
  });
