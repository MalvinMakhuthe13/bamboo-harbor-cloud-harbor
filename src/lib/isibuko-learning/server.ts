import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { validateLearningSubmission, type LearningDomain } from "./contracts";
import { extractLearningFromMedia, type LearningVisualExtraction } from "./gemini.server";

const permissionSchema = z.object({
  rightsBasis: z.enum(["isibuko-owned", "commercially-licensed"]).nullable(),
  rightsHolder: z.string().max(200),
  agreementReference: z.string().max(300),
  agreementScope: z.enum(["ai-training", "product-use"]).nullable(),
  commercialTraining: z.boolean(),
  consentId: z.string().max(200),
  allowsStorage: z.boolean(),
  allowsAiAnalysis: z.boolean(),
  allowsKnowledgeRetention: z.boolean(),
  allowsTraining: z.boolean(),
  allowsPersonImagery: z.boolean().nullable(),
  expiresAt: z.string().datetime().nullable().optional(),
  revokedAt: z.string().datetime().nullable().optional(),
});

const submissionSchema = z.object({
  channel: z.literal("source_link"),
  sourcePlatform: z.enum(["instagram", "youtube", "facebook", "tiktok", "pinterest", "website", "other"]),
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
        " (user_id, channel, source_platform, content_url, media_kind, domain, creator_handle, caption_text, submitted_by, status, rights_status, content_contains_people) " +
        " values ($1, 'source_link', $2, $3, $4, $5, $6, $7, $1, 'rights_review', 'pending', $20) " +
        " returning id, status, rights_status, submitted_at" +
        "), permission as (" +
        " insert into isibuko_learning_permissions " +
        " (user_id, submission_id, rights_basis, rights_holder, agreement_reference, agreement_scope, commercial_training, consent_id, allows_storage, allows_ai_analysis, allows_knowledge_retention, allows_training, allows_person_imagery, expires_at, revoked_at) " +
        " select $1, id, $8, $9, $10, $11, $12, $13, $14, $15, $21, $16, $17, $18, $19 from submission " +
        " returning submission_id" +
        ") select submission.id, submission.status, submission.rights_status, submission.submitted_at " +
        "from submission join permission on permission.submission_id = submission.id",
      [
        context.userId,
        data.sourcePlatform,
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
        data.contentContainsPeople ?? true,
        data.permission.allowsKnowledgeRetention,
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
      source_platform: string;
      media_kind: string;
      domain: string;
      status: string;
      rights_status: string;
      creator_handle: string | null;
      submitted_at: string;
    }>(
      "select id, content_url, source_platform, media_kind, domain, status, rights_status, creator_handle, submitted_at " +
        "from isibuko_learning_submissions where user_id = $1 and status <> 'deleted' " +
        "order by submitted_at desc limit 100",
      [context.userId],
    );
  });


const imageAnalysisSchema = z.object({
  submissionId: z.string().uuid(),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"]),
  mediaBase64: z.string().min(4).max(4 * 1024 * 1024),
  domainHint: z.enum(["hair", "hairstyle", "braiding", "wig", "garment", "fashion", "fabric", "accessory", "beauty", "styling", "unclassified"]),
  caption: z.string().max(1200).nullable().optional(),
});

export const analyseLearningMedia = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator((input: unknown) => imageAnalysisSchema.parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    const records = await sql.query<{
      domain: LearningDomain;
      rights_basis: string | null;
      rights_holder: string;
      agreement_reference: string;
      consent_id: string;
      allows_storage: boolean;
      allows_ai_analysis: boolean;
      allows_person_imagery: boolean | null;
      allows_knowledge_retention: boolean;
      content_contains_people: boolean;
      expires_at: string | null;
      revoked_at: string | null;
      status: string;
    }>(
      "select s.domain, s.status, p.rights_basis, p.rights_holder, p.agreement_reference, " +
        "p.consent_id, p.allows_storage, p.allows_ai_analysis, p.allows_knowledge_retention, p.allows_person_imagery, s.content_contains_people, " +
        "p.expires_at, p.revoked_at " +
        "from isibuko_learning_submissions s " +
        "join isibuko_learning_permissions p on p.submission_id = s.id and p.user_id = s.user_id " +
        "where s.id = $1 and s.user_id = $2 and s.status not in ('deleted','rejected') limit 1",
      [data.submissionId, context.userId],
    );
    const record = records[0];
    if (!record) throw new Error("Learning submission was not found for this account.");
    if (record.status !== "rights_review") {
      throw new Error("This submission has already been processed or is not ready for analysis.");
    }
    if (!record.rights_basis || !record.rights_holder.trim() || !record.agreement_reference.trim() || !record.consent_id.trim()) {
      throw new Error("The rights-holder and permission record is incomplete.");
    }
    if (!record.allows_ai_analysis || !record.allows_knowledge_retention) {
      throw new Error("Explicit AI-analysis and derived-knowledge retention permission are required.");
    }
    if (record.content_contains_people && record.allows_person_imagery !== true) {
      throw new Error("Explicit permission to process images containing people is required. This check is intentionally conservative.");
    }
    if (record.revoked_at) throw new Error("Permission has been revoked.");
    if (record.expires_at && (!Number.isFinite(Date.parse(record.expires_at)) || Date.parse(record.expires_at) <= Date.now())) {
      throw new Error("The recorded permission has expired.");
    }

    const base64 = data.mediaBase64.replace(/\s/g, "");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
      throw new Error("The uploaded media encoding is invalid.");
    }
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length < 1 || bytes.length > 3 * 1024 * 1024 || bytes.toString("base64") !== base64) {
      throw new Error("The media must be valid and no larger than 3 MB.");
    }

    const claimed = await sql.query<{ id: string }>(
      "update isibuko_learning_submissions s set status = 'processing', updated_at = now() " +
        "where s.id = $1 and s.user_id = $2 and s.status = 'rights_review' " +
        "and exists (select 1 from isibuko_learning_permissions p where p.submission_id = s.id and p.user_id = s.user_id " +
        "and p.allows_ai_analysis = true and p.allows_knowledge_retention = true and p.rights_basis is not null " +
        "and length(trim(p.rights_holder)) > 0 and length(trim(p.agreement_reference)) > 0 " +
        "and length(trim(p.consent_id)) > 0 and (s.content_contains_people = false or p.allows_person_imagery = true) " +
        "and p.revoked_at is null and (p.expires_at is null or p.expires_at > now())) returning s.id",
      [data.submissionId, context.userId],
    );
    if (!claimed[0]) throw new Error("This submission is already being processed.");

    try {
      const result = await extractLearningFromMedia({
        bytes: new Uint8Array(bytes),
        mimeType: data.mimeType,
        domainHint: data.domainHint,
        caption: data.caption,
      });

      const inserted = await sql.query<{ id: string; created_at: string }>(
      "with extraction as (" +
        " insert into isibuko_learning_extractions " +
        " (user_id, submission_id, provider_id, model_id, prompt_version, output, confidence, validation_status) " +
        " select $1, s.id, $3, $4, $5, $6::jsonb, $7, 'needs_review' " +
        " from isibuko_learning_submissions s " +
        " join isibuko_learning_permissions p on p.submission_id = s.id and p.user_id = s.user_id " +
        " where s.id = $2 and s.user_id = $1 and s.status = 'processing' " +
        " and p.allows_ai_analysis = true and p.allows_knowledge_retention = true " +
        " and (s.content_contains_people = false or p.allows_person_imagery = true) " +
        " and p.rights_basis is not null and length(trim(p.rights_holder)) > 0 " +
        " and length(trim(p.agreement_reference)) > 0 and length(trim(p.consent_id)) > 0 " +
        " and p.revoked_at is null and (p.expires_at is null or p.expires_at > now()) " +
        " returning id, created_at, submission_id" +
        "), updated as (" +
        " update isibuko_learning_submissions s set status = 'needs_review', updated_at = now() " +
        " from extraction e where s.id = e.submission_id and s.user_id = $1 returning s.id" +
        ") select e.id, e.created_at from extraction e join updated u on true",
      [
        context.userId,
        data.submissionId,
        result.providerId,
        result.modelId,
        result.promptVersion,
        JSON.stringify(result.extraction),
        result.extraction.confidence,
      ],
    );
    if (!inserted[0]) {
      throw new Error("The submission permissions changed during analysis. No extraction was saved.");
    }
      return {
        extractionId: inserted[0].id,
        createdAt: inserted[0].created_at,
        providerId: result.providerId,
        modelId: result.modelId,
        promptVersion: result.promptVersion,
        extraction: result.extraction,
        trainingStatus: "not_admitted" as const,
        reviewStatus: "needs_review" as const,
      };
    } catch (error) {
      try {
        await sql.query(
          "update isibuko_learning_submissions set status = 'rights_review', updated_at = now() " +
            "where id = $1 and user_id = $2 and status = 'processing'",
          [data.submissionId, context.userId],
        );
      } catch {
        // Preserve the provider/database error; a stuck processing row can be
        // recovered by an administrative retry workflow.
      }
      throw error;
    }
  });


export const listLearningExtractions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    return sql.query<{
      id: string;
      submission_id: string;
      output: LearningVisualExtraction;
      confidence: string | number | null;
      validation_status: string;
      created_at: string;
      content_url: string | null;
      domain: string;
      creator_handle: string | null;
      rights_status: string;
    }>(
      "select e.id, e.submission_id, e.output, e.confidence, e.validation_status, e.created_at, " +
        "s.content_url, s.domain, s.creator_handle, s.rights_status " +
        "from isibuko_learning_extractions e " +
        "join isibuko_learning_submissions s on s.id = e.submission_id and s.user_id = e.user_id " +
        "where e.user_id = $1 and e.validation_status = 'needs_review' " +
        "order by e.created_at desc limit 100",
      [context.userId],
    );
  });

export const reviewLearningExtraction = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator((input: unknown) => z.object({
    extractionId: z.string().uuid(),
    action: z.enum(["approve", "reject"]),
    notes: z.string().max(2000).nullable().optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    if (data.action === "approve") {
      const rows = await sql.query<{ knowledge_id: string }>(
        "with source as (" +
          " select e.id, e.user_id, e.submission_id, e.output, e.confidence " +
          " from isibuko_learning_extractions e " +
          " join isibuko_learning_submissions s on s.id = e.submission_id and s.user_id = e.user_id " +
          " join isibuko_learning_permissions p on p.submission_id = s.id and p.user_id = s.user_id " +
          " where e.id = $1 and e.user_id = $2 and e.validation_status = 'needs_review' " +
          " and p.allows_ai_analysis = true and p.allows_knowledge_retention = true " +
          " and p.rights_basis is not null and length(trim(p.rights_holder)) > 0 " +
          " and length(trim(p.agreement_reference)) > 0 and length(trim(p.consent_id)) > 0 " +
          " and (s.content_contains_people = false or p.allows_person_imagery = true) " +
          " and p.revoked_at is null and (p.expires_at is null or p.expires_at > now())" +
          "), knowledge as (" +
          " insert into isibuko_learning_knowledge " +
          " (user_id, submission_id, extraction_id, domain, concept_key, title, description, facts, confidence, review_status, reviewer_user_id, reviewed_at) " +
          " select source.user_id, source.submission_id, source.id, " +
          " case when source.output->>'detectedDomain' = 'unclassified' then 'styling' else source.output->>'detectedDomain' end, " +
          " coalesce(nullif(lower(regexp_replace(left(source.output->>'summary', 100), '[^a-zA-Z0-9]+', '-', 'g')), ''), 'visual-reference'), " +
          " coalesce(nullif(source.output->>'summary', ''), 'Visual reference'), " +
          " coalesce(source.output->>'summary', ''), source.output, source.confidence, 'approved', $2, now() " +
          " from source returning id, submission_id" +
          "), updated_extraction as (" +
          " update isibuko_learning_extractions e set validation_status = 'valid' " +
          " from source where e.id = source.id and e.user_id = $2 returning e.submission_id" +
          "), updated_submission as (" +
          " update isibuko_learning_submissions s set status = 'approved', updated_at = now() " +
          " from updated_extraction u where s.id = u.submission_id and s.user_id = $2 returning s.id" +
          "), feedback as (" +
          " insert into isibuko_learning_feedback (user_id, knowledge_id, action, reason) " +
          " select $2, knowledge.id, 'approve', $3 from knowledge returning id" +
          ") select knowledge.id as knowledge_id from knowledge join feedback on true join updated_submission on true",
        [data.extractionId, context.userId, data.notes?.trim() || null],
      );
      if (!rows[0]) throw new Error("This extraction is no longer reviewable or its permission has been revoked.");
      return { action: "approved" as const, knowledgeId: rows[0].knowledge_id };
    }

    const rows = await sql.query<{ id: string }>(
      "with source as (" +
        " select e.id, e.submission_id from isibuko_learning_extractions e " +
        " join isibuko_learning_submissions s on s.id = e.submission_id and s.user_id = e.user_id " +
        " where e.id = $1 and e.user_id = $2 and e.validation_status = 'needs_review'" +
        "), updated_extraction as (" +
        " update isibuko_learning_extractions e set validation_status = 'invalid' " +
        " from source where e.id = source.id and e.user_id = $2 returning e.submission_id" +
        "), updated_submission as (" +
        " update isibuko_learning_submissions s set status = 'rejected', updated_at = now() " +
        " from updated_extraction u where s.id = u.submission_id and s.user_id = $2 returning s.id" +
        ") select id from updated_submission",
      [data.extractionId, context.userId],
    );
    if (!rows[0]) throw new Error("This extraction is no longer reviewable.");
    return { action: "rejected" as const };
  });

export const searchLearningKnowledge = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .inputValidator((input: unknown) => z.object({
    query: z.string().trim().max(200).default(""),
    domain: z.enum(["hair", "hairstyle", "braiding", "wig", "garment", "fashion", "fabric", "accessory", "beauty", "styling"]).optional(),
  }).parse(input))
  .handler(async ({ data, context }) => {
    const sql = await getSql();
    const term = data.query ? "%" + data.query.replace(/[\\%_]/g, "\\$&") + "%" : "%";
    return sql.query<{
      id: string;
      domain: string;
      concept_key: string;
      title: string;
      description: string | null;
      facts: LearningVisualExtraction;
      confidence: string | number | null;
      version: number;
    }>(
      "select id, domain, concept_key, title, description, facts, confidence, version " +
        "from isibuko_learning_knowledge where user_id = $1 and review_status = 'approved' " +
        "and ($2 = '%' or title ilike $2 or coalesce(description, '') ilike $2 or facts::text ilike $2) " +
        "and ($3::text is null or domain = $3) order by updated_at desc limit 50",
      [context.userId, term, data.domain ?? null],
    );
  });
