import type { Product } from "@/lib/tryon/types";

/**
 * Commission tracking for shop clicks.
 *
 * Every "Buy" tap leaves Isibuko through a tagged link. Shops on an affiliate
 * programme (Takealot, Superbalist, Shopify Collabs, Awin, etc.) pay on the
 * sale that follows, and the UTM tags plus `isibuko_ref` let a partner shop see
 * which try-on sent the buyer. The ref is a random per-browser id, not a person.
 */

const REF_KEY = "isibuko.ref";

export function shopperRef(): string {
  if (typeof window === "undefined") return "server";
  try {
    const saved = window.localStorage.getItem(REF_KEY);
    if (saved) return saved;
    const next = `isb_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    window.localStorage.setItem(REF_KEY, next);
    return next;
  } catch {
    return "isb_private";
  }
}

/** The shop link with Isibuko's tags, or null when the piece has no shop page. */
export function trackedShopUrl(product: Product, size: string | null): string | null {
  if (!product.sourceUrl) return null;
  let url: URL;
  try {
    url = new URL(product.sourceUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  url.searchParams.set("utm_source", "isibuko");
  url.searchParams.set("utm_medium", "virtual-try-on");
  url.searchParams.set("utm_campaign", product.category);
  url.searchParams.set("utm_content", product.id);
  url.searchParams.set("isibuko_ref", shopperRef());
  if (size) url.searchParams.set("isibuko_size", size);
  return url.toString();
}
