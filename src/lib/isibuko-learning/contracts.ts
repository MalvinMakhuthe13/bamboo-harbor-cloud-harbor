export type LearningChannel =
  | "instagram_account"
  | "instagram_link"
  | "manual_upload"
  | "creator_submission"
  | "discovery";

export type LearningMediaKind = "image" | "carousel" | "video" | "reel" | "unknown";

export type LearningDomain =
  | "hair"
  | "hairstyle"
  | "braiding"
  | "wig"
  | "garment"
  | "fashion"
  | "fabric"
  | "accessory"
  | "beauty"
  | "styling"
  | "unclassified";

export type LearningPermission = {
  rightsBasis: "isibuko-owned" | "commercially-licensed" | null;
  rightsHolder: string;
  agreementReference: string;
  agreementScope: "ai-training" | "product-use" | null;
  commercialTraining: boolean;
  consentId: string;
  allowsStorage: boolean;
  allowsAiAnalysis: boolean;
  allowsKnowledgeRetention: boolean;
  allowsTraining: boolean;
  allowsPersonImagery: boolean | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
};

export type LearningSubmissionDraft = {
  channel: LearningChannel;
  contentUrl?: string | null;
  mediaKind: LearningMediaKind;
  domain: LearningDomain;
  creatorHandle?: string | null;
  captionText?: string | null;
  /** Unknown is treated as containing a person until reviewed. */
  contentContainsPeople: boolean | null;
  permission: LearningPermission;
};

export type LearningAdmission = {
  canStore: boolean;
  canAnalyse: boolean;
  canRetainKnowledge: boolean;
  canTrain: boolean;
  reasons: string[];
};

const INSTAGRAM_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
]);

export function validateInstagramUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "Enter a valid Instagram post, Reel or account URL." };
  }
  if (url.protocol !== "https:" || !INSTAGRAM_HOSTS.has(url.hostname.toLowerCase())) {
    return { ok: false, reason: "Only HTTPS links on instagram.com are accepted." };
  }
  if (url.username || url.password || url.port) {
    return { ok: false, reason: "The Instagram URL must not contain credentials or a custom port." };
  }
  url.hash = "";
  return { ok: true, url: url.toString() };
}

export function assessLearningPermission(
  permission: LearningPermission,
  options: { contentContainsPeople: boolean; now?: Date },
): LearningAdmission {
  const reasons: string[] = [];
  const now = options.now ?? new Date();
  const hasExpiry = permission.expiresAt !== undefined && permission.expiresAt !== null;
  const hasRevocation = permission.revokedAt !== undefined && permission.revokedAt !== null;
  const expiry = hasExpiry ? Date.parse(permission.expiresAt as string) : null;
  const revoked = hasRevocation ? Date.parse(permission.revokedAt as string) : null;
  const validExpiry = !hasExpiry || (Number.isFinite(expiry) && expiry! > now.getTime());
  const isRevoked = hasRevocation && (!Number.isFinite(revoked) || revoked! <= now.getTime());

  if (!permission.rightsBasis) reasons.push("Ownership or a commercial licence has not been recorded.");
  if (!permission.rightsHolder.trim()) reasons.push("The rights holder is missing.");
  if (!permission.agreementReference.trim()) reasons.push("A licence or permission reference is missing.");
  if (permission.agreementScope !== "product-use" && permission.agreementScope !== "ai-training") {
    reasons.push("The agreement must explicitly cover product use or AI training.");
  }
  if (!permission.consentId.trim()) reasons.push("A consent or permission record is missing.");
  if (!validExpiry) reasons.push("The permission has expired or has an invalid expiry date.");
  if (isRevoked) reasons.push("Permission has been revoked.");

  const basePermission = reasons.length === 0;
  const canStore = basePermission && permission.allowsStorage;
  const personPermission = !options.contentContainsPeople || permission.allowsPersonImagery === true;
  const canAnalyse = basePermission && permission.allowsAiAnalysis && personPermission;
  const canRetainKnowledge = canAnalyse && permission.allowsKnowledgeRetention;
  const trainingScope =
    permission.agreementScope === "ai-training" &&
    permission.commercialTraining === true &&
    permission.allowsTraining === true &&
    personPermission;
  const canTrain = canRetainKnowledge && canStore && trainingScope;

  if (!permission.allowsStorage) reasons.push("Permission to store the original media is not granted.");
  if (!permission.allowsAiAnalysis) reasons.push("AI analysis permission is not granted.");
  if (!permission.allowsKnowledgeRetention) reasons.push("Permission to retain extracted knowledge is not granted.");
  if (permission.allowsTraining && !trainingScope) reasons.push("The agreement does not explicitly permit commercial AI training and required person-imagery use.");
  if (options.contentContainsPeople && permission.allowsPersonImagery !== true) {
    reasons.push("The content contains a person but person-imagery permission is not granted.");
  }
  return { canStore, canAnalyse, canRetainKnowledge, canTrain, reasons };
}

export function validateLearningSubmission(
  draft: LearningSubmissionDraft,
): { ok: true; admission: LearningAdmission; normalisedUrl: string | null } | { ok: false; reason: string } {
  let normalisedUrl: string | null = null;
  if (draft.channel === "instagram_link" || draft.channel === "instagram_account" || draft.channel === "discovery") {
    if (!draft.contentUrl) return { ok: false, reason: "An Instagram URL is required for this source." };
    const checked = validateInstagramUrl(draft.contentUrl);
    if (!checked.ok) return checked;
    normalisedUrl = checked.url;
  }
  const admission = assessLearningPermission(draft.permission, {
    contentContainsPeople: draft.contentContainsPeople !== false,
  });
  if (!admission.canAnalyse || !admission.canRetainKnowledge) {
    return { ok: false, reason: admission.reasons.join(" ") || "AI-analysis and knowledge-retention permissions are required." };
  }
  return { ok: true, admission, normalisedUrl };
}
