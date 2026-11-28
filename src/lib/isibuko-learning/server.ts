import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { validateLearningSubmission } from "./contracts";

const permissionSchema = z.object({
  rightsBasis: z.enum(["isibuko-owned", "commercially-licensed"]).nullable(),
  rightsHolder: z.string().max(200),
  agreementReference: z.string().max(300),
  agreementScope: z.enum(["ai-training", "product-use"]).nullable(),
  commercialTraining: z.boolean(),
  consentId: z.string().max(200),
  allowsStorage: z.boolean(),
  allowsAiAnalysis: z.boolean(),
  allowsTraining: z.boolean(),
  allowsPersonImagery: z.boolean().nullable(),
  expiresAt: z.string().nullable().optional(),
  revokedAt: z.string().nullable().optional(),
});

const submissionSchema = z.object({
  channel: z.literal("instagram_link"),
  contentUrl: z.string().url().max(2048),
  mediaKind: z.enum(["image", "carousel", "video", "reel", "unknown"]),
  domain: z.enum(["hair", "hairstyle", "braiding", "wig", "garment", "fashion", "fabric", "accessory", "beauty", "styling", "unclassified"]),
  creatorHandle: z.string().max(120).nullable().optional(),
  captionText: z.string().max(5000).nullable().optional(),
  contentContainsPeople: z.boolean().nullable(),
  permission: permissionSchema,
});

export const createLearningSubmission = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator((input: unknown) => submissionSchema.parse(input))
  .handler(async ({ data, context }) => {
    const checked = validateLearningSubmission(data);
    if (!checked.ok) throw new Error(checked.reason);

    const sql = await getSql();
    const rows = await sql.query<{
      id: string;
      status: string;
      rights_status: string;
      submitted_at: string;
    }>(
      "with submission as (" +
        " insert into isibuko_learning_submissions " +
        " (user_id, channel, content_url, media_kind, domain, creator_handle, caption_text, submitted_by, status, rights_status) " +
        " values ($1, 'instagram_link', $2, $3, $4, $5, $6, $1, 'rights_review', 'pending') " +
        " returning id, status, rights_status, submitted_at" +
        "), permission as (" +
        " insert into isibuko_learning_permissions " +
        " (user_id, submission_id, rights_basis, rights_holder, agreement_reference, agreement_scope, commercial_training, consent_id, allows_storage, allows_ai_analysis, allows_training, allows_person_imagery, expires_at, revoked_at) " +
        " select $1, id, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18 from submission " +
        " returning submission_id" +
        ") select submission.id, submission.status, submission.rights_status, submission.submitted_at " +
        "from submission join permission on permission.submission_id = submission.id",
      [
        context.userId,
        checked.normalisedUrl,
        data.mediaKind,
        data.domain,
        data.creatorHandle?.trim() || null,
        data.captionText?.trim() || null,
        data.permission.rightsBasis,
        data.permission.rightsHolder.trim(),
        data.permission.agreementReference.trim(),
        data.permission.agreementScope,
        data.permission.commercialTraining,
        data.permission.consentId.trim(),
        data.permission.allowsStorage,
        data.permission.allowsAiAnalysis,
        data.permission.allowsTraining,
        data.permission.allowsPersonImagery,
        data.permission.expiresAt ?? null,
        data.permission.revokedAt ?? null,
      ],
    );
    const created = rows[0];
    if (!created) throw new Error("The learning submission could not be recorded.");
    return created;
  });

export const listLearningSubmissions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    return sql.query<{
      id: string;
      content_url: string | null;
      media_kind: string;
      domain: string;
      status: string;
      rights_status: string;
      creator_handle: string | null;
      submitted_at: string;
    }>(
      "select id, content_url, media_kind, domain, status, rights_status, creator_handle, submitted_at " +
        "from isibuko_learning_submissions where user_id = $1 and status <> 'deleted' " +
        "order by submitted_at desc limit 100",
      [context.userId],
    );
  });
