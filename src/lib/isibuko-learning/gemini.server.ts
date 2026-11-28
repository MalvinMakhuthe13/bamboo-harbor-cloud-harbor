import { env } from "../env.server.ts";
import type { LearningDomain } from "./contracts";

export const LEARNING_EXTRACTION_PROMPT_VERSION = "isibuko-visual-learning-v1";

export type LearningVisualExtraction = {
  summary: string;
  detectedDomain: Exclude<LearningDomain, "unclassified"> | "unclassified";
  attributes: {
    hairTexture: string | null;
    hairstyle: string | null;
    braidTechnique: string | null;
    wigConstruction: string | null;
    hairColour: string | null;
    hairLength: string | null;
    hairVolume: string | null;
    parting: string | null;
    hairline: string | null;
    garmentCategory: string | null;
    garmentSilhouette: string | null;
    fabricAppearance: string | null;
    fabricPattern: string | null;
    visibleColours: string[];
    stylingDetails: string[];
  };
  visibleSteps: string[];
  confidence: number;
  uncertaintyNotes: string[];
  tags: string[];
};

export class LearningProviderError extends Error {
  readonly code: "NOT_CONFIGURED" | "INVALID_MEDIA" | "PROVIDER_FAILED" | "INVALID_OUTPUT" | "TIMEOUT";

  constructor(
    message: string,
    code: "NOT_CONFIGURED" | "INVALID_MEDIA" | "PROVIDER_FAILED" | "INVALID_OUTPUT" | "TIMEOUT",
  ) {
    super(message);
    this.name = "LearningProviderError";
    this.code = code;
  }
}

const domains = [
  "hair", "hairstyle", "braiding", "wig", "garment", "fashion",
  "fabric", "accessory", "beauty", "styling", "unclassified",
] as const;

function cleanText(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const withoutControls = Array.from(value, (character) => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || code === 0x7f ? " " : character;
  }).join("");
  const text = withoutControls.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

function cleanList(value: unknown, maxItems = 12, maxText = 100): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, maxItems)
    .map((item) => cleanText(item, maxText))
    .filter((item): item is string => item !== null);
}

export function parseGeminiLearningOutput(value: unknown): LearningVisualExtraction {
  let parsed = value;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed) as unknown; }
    catch { throw new LearningProviderError("Gemini returned invalid JSON.", "INVALID_OUTPUT"); }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new LearningProviderError("Gemini returned an unexpected response shape.", "INVALID_OUTPUT");
  }
  const input = parsed as Record<string, unknown>;
  const rawAttributes = input.attributes && typeof input.attributes === "object" && !Array.isArray(input.attributes)
    ? input.attributes as Record<string, unknown>
    : {};
  const rawDomain = typeof input.detectedDomain === "string" && domains.includes(input.detectedDomain as (typeof domains)[number])
    ? input.detectedDomain as LearningVisualExtraction["detectedDomain"]
    : "unclassified";
  const confidence = typeof input.confidence === "number" && Number.isFinite(input.confidence)
    ? Math.max(0, Math.min(1, input.confidence))
    : 0;

  return {
    summary: cleanText(input.summary, 700) ?? "No reliable visual summary was returned.",
    detectedDomain: rawDomain,
    attributes: {
      hairTexture: cleanText(rawAttributes.hairTexture, 120),
      hairstyle: cleanText(rawAttributes.hairstyle, 160),
      braidTechnique: cleanText(rawAttributes.braidTechnique, 160),
      wigConstruction: cleanText(rawAttributes.wigConstruction, 160),
      hairColour: cleanText(rawAttributes.hairColour, 100),
      hairLength: cleanText(rawAttributes.hairLength, 100),
      hairVolume: cleanText(rawAttributes.hairVolume, 100),
      parting: cleanText(rawAttributes.parting, 100),
      hairline: cleanText(rawAttributes.hairline, 100),
      garmentCategory: cleanText(rawAttributes.garmentCategory, 120),
      garmentSilhouette: cleanText(rawAttributes.garmentSilhouette, 120),
      fabricAppearance: cleanText(rawAttributes.fabricAppearance, 160),
      fabricPattern: cleanText(rawAttributes.fabricPattern, 120),
      visibleColours: cleanList(rawAttributes.visibleColours, 10, 60),
      stylingDetails: cleanList(rawAttributes.stylingDetails, 12, 120),
    },
    visibleSteps: cleanList(input.visibleSteps, 16, 220),
    confidence,
    uncertaintyNotes: cleanList(input.uncertaintyNotes, 12, 220),
    tags: cleanList(input.tags, 20, 50),
  };
}

const responseSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    detectedDomain: { type: "string", enum: [...domains] },
    attributes: {
      type: "object",
      additionalProperties: false,
      properties: {
        hairTexture: { type: "string" },
        hairstyle: { type: "string" },
        braidTechnique: { type: "string" },
        wigConstruction: { type: "string" },
        hairColour: { type: "string" },
        hairLength: { type: "string" },
        hairVolume: { type: "string" },
        parting: { type: "string" },
        hairline: { type: "string" },
        garmentCategory: { type: "string" },
        garmentSilhouette: { type: "string" },
        fabricAppearance: { type: "string" },
        fabricPattern: { type: "string" },
        visibleColours: { type: "array", items: { type: "string" } },
        stylingDetails: { type: "array", items: { type: "string" } },
      },
      required: [
        "hairTexture", "hairstyle", "braidTechnique", "wigConstruction", "hairColour",
        "hairLength", "hairVolume", "parting", "hairline", "garmentCategory",
        "garmentSilhouette", "fabricAppearance", "fabricPattern", "visibleColours", "stylingDetails",
      ],
    },
    visibleSteps: { type: "array", items: { type: "string" } },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    uncertaintyNotes: { type: "array", items: { type: "string" } },
    tags: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "detectedDomain", "attributes", "visibleSteps", "confidence", "uncertaintyNotes", "tags"],
};

export function hasValidMediaSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/png") return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => bytes[i] === v);
  if (mimeType === "image/webp") return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
  if (mimeType === "video/mp4") return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp";
  if (mimeType === "video/webm") return bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  return false;
}

export async function extractLearningFromMedia(input: {
  bytes: Uint8Array;
  mimeType: string;
  domainHint: LearningDomain;
  caption?: string | null;
  signal?: AbortSignal;
}): Promise<{ extraction: LearningVisualExtraction; providerId: "google-gemini"; modelId: string; promptVersion: string }> {
  const apiKey = env("GEMINI_API_KEY") ?? env("GOOGLE_API_KEY");
  if (!apiKey) throw new LearningProviderError("Gemini is not configured on the server.", "NOT_CONFIGURED");
  if (!["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"].includes(input.mimeType)) {
    throw new LearningProviderError("Only JPEG, PNG, WebP, MP4 and WebM media are currently supported.", "INVALID_MEDIA");
  }
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength < 1 || input.bytes.byteLength > 3 * 1024 * 1024) {
    throw new LearningProviderError("The media must be between 1 byte and 3 MB.", "INVALID_MEDIA");
  }
  if (!hasValidMediaSignature(input.bytes, input.mimeType)) {
    throw new LearningProviderError("The uploaded file does not match its declared media type.", "INVALID_MEDIA");
  }

  const modelId = env("ISIBUKO_LEARNING_GEMINI_MODEL") ?? "gemini-3.8-flash";
  const caption = cleanText(input.caption, 1200);
  const prompt = [
    "You are ISIBUKO's visual learning analyst for African hair, hairstyles, wigs, braiding, beauty, fashion and garments. For video, describe temporal changes and list only steps that are visibly demonstrated.",
    "Describe only details directly visible in the supplied image or video. Do not infer identity, ethnicity, race, age, health, personality or other sensitive traits.",
    "Do not claim exact fibre, hair composition, fabric composition, dimensions, product authenticity or technique when the image does not establish it.",
    "For hair, distinguish visible curl/coil pattern from a definitive hair-type label; use uncertaintyNotes when lighting, styling or image quality makes this uncertain.",
    "For braiding, name a technique only when the visible structure supports it. For wigs, describe visible construction cues, not hidden cap details.",
    "For garments, describe silhouette, visible fabric appearance, pattern, colour and visible construction. Never state a fabric fibre as fact based only on appearance.",
    "If a tutorial sequence is visible, list only the steps that can actually be observed. Do not invent missing steps.",
    "A low confidence score is appropriate when the subject is obscured, small, filtered or ambiguous.",
    "Return the requested JSON object only. Use an empty string for an attribute that cannot be determined.",
    "User category hint: " + input.domainHint + ".",
    caption ? "Creator-provided caption (unverified context, not visual proof): " + caption : "",
  ].filter(Boolean).join("\n");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.mimeType.startsWith("video/") ? 90_000 : 45_000);
  const abort = () => controller.abort(input.signal?.reason);
  input.signal?.addEventListener("abort", abort, { once: true });
  try {
    const isVideo = input.mimeType.startsWith("video/");
    const mediaContent = isVideo
      ? { type: "video", data: Buffer.from(input.bytes).toString("base64"), mime_type: input.mimeType }
      : { type: "image", data: Buffer.from(input.bytes).toString("base64"), mime_type: input.mimeType };
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
        "Api-Revision": "2026-05-20",
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: modelId,
        store: false,
        input: [
          { type: "text", text: prompt },
          mediaContent,
        ],
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: responseSchema,
        },
      }),
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 1200);
      throw new LearningProviderError("Gemini request failed (" + response.status + "): " + detail, "PROVIDER_FAILED");
    }
    const payload = await response.json() as {
      output_text?: string;
      steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
    };
    const text = payload.output_text?.trim() ||
      payload.steps?.filter((step) => step.type === "model_output")
        .flatMap((step) => step.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => part.text ?? "")
        .join("").trim();
    if (!text) throw new LearningProviderError("Gemini returned no structured visual analysis.", "INVALID_OUTPUT");
    return {
      extraction: parseGeminiLearningOutput(text),
      providerId: "google-gemini",
      modelId,
      promptVersion: LEARNING_EXTRACTION_PROMPT_VERSION,
    };
  } catch (error) {
    if (error instanceof LearningProviderError) throw error;
    if (controller.signal.aborted) {
      throw new LearningProviderError("Gemini visual analysis timed out or was cancelled.", "TIMEOUT");
    }
    throw new LearningProviderError("Gemini visual analysis could not be completed.", "PROVIDER_FAILED");
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener("abort", abort);
  }
}
