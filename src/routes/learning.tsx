import { useState, type FormEvent } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Nav } from "@/components/site/Nav";
import {
  analyseLearningMedia,
  createLearningSubmission,
  listLearningExtractions,
  listLearningSubmissions,
  reviewLearningExtraction,
  searchLearningKnowledge,
} from "@/lib/isibuko-learning/server";

export const Route = createFileRoute("/learning")({
  loader: async () => {
    const [submissions, extractions, knowledge] = await Promise.all([
      listLearningSubmissions(),
      listLearningExtractions(),
      searchLearningKnowledge({ data: { query: "" } }),
    ]);
    return { submissions, extractions, knowledge };
  },
  component: LearningPage,
});

const domains = [
  ["hair", "Hair"],
  ["hairstyle", "Hairstyles"],
  ["braiding", "Braiding techniques"],
  ["wig", "Wigs"],
  ["garment", "Garments"],
  ["fashion", "Fashion"],
  ["fabric", "Fabrics"],
  ["accessory", "Accessories"],
  ["beauty", "Beauty"],
  ["styling", "Styling"],
  ["unclassified", "Not sure yet"],
] as const;

function LearningPage() {
  const { submissions, extractions, knowledge } = Route.useLoaderData();
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [knowledgeResults, setKnowledgeResults] = useState(knowledge);
  const [sourcePlatform, setSourcePlatform] = useState<"instagram" | "youtube" | "facebook" | "tiktok" | "pinterest" | "website" | "other">("instagram");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [analysis, setAnalysis] = useState<Awaited<ReturnType<typeof analyseLearningMedia>> | null>(null);
  const [mediaKind, setMediaKind] = useState<"image" | "carousel" | "video" | "reel" | "unknown">("reel");
  const [domain, setDomain] = useState<(typeof domains)[number][0]>("hairstyle");
  const [creatorHandle, setCreatorHandle] = useState("");
  const [captionText, setCaptionText] = useState("");
  const [rightsHolder, setRightsHolder] = useState("");
  const [agreementReference, setAgreementReference] = useState("");
  const [consentId, setConsentId] = useState("");
  const [rightsBasis, setRightsBasis] = useState<"isibuko-owned" | "commercially-licensed">("commercially-licensed");
  const [agreementScope, setAgreementScope] = useState<"ai-training" | "product-use">("product-use");
  const [allowsPersonImagery, setAllowsPersonImagery] = useState(false);
  const [allowsTraining, setAllowsTraining] = useState(false);
  const [commercialTraining, setCommercialTraining] = useState(false);
  const [allowsStorage, setAllowsStorage] = useState(false);
  const [allowsAiAnalysis, setAllowsAiAnalysis] = useState(false);
  const [allowsKnowledgeRetention, setAllowsKnowledgeRetention] = useState(false);
  const [containsPeople, setContainsPeople] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  async function reviewExtraction(extractionId: string, action: "approve" | "reject") {
    setReviewingId(extractionId);
    setMessage("");
    try {
      await reviewLearningExtraction({ data: { extractionId, action, notes: null } });
      setMessage(action === "approve"
        ? "Knowledge approved and added to your private ISIBUKO learning library. It has not been admitted to model training."
        : "Extraction rejected. It will not be added to your learning library or training data.");
      await router.invalidate();
      setKnowledgeResults(await searchLearningKnowledge({ data: { query: knowledgeQuery } }));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The review action could not be saved.");
    } finally {
      setReviewingId(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setAnalysis(null);
    try {
      if (imageFile && (!["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"].includes(imageFile.type) || imageFile.size > 3 * 1024 * 1024)) {
        throw new Error("Choose a JPEG, PNG, WebP, MP4 or WebM file no larger than 3 MB.");
      }
      const created = await createLearningSubmission({
        data: {
          channel: "source_link",
          sourcePlatform,
          contentUrl: url,
          mediaKind,
          domain,
          creatorHandle: creatorHandle || null,
          captionText: captionText || null,
          contentContainsPeople: containsPeople,
          permission: {
            rightsBasis,
            rightsHolder,
            agreementReference,
            agreementScope,
            commercialTraining,
            consentId,
            allowsStorage,
            allowsAiAnalysis,
            allowsKnowledgeRetention,
            allowsTraining,
            allowsPersonImagery,
          },
        },
      });
      setUrl("");
      setCaptionText("");
      if (imageFile) {
        const bytes = new Uint8Array(await imageFile.arrayBuffer());
        let binary = "";
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
        }
        const result = await analyseLearningMedia({
          data: {
            submissionId: created.id,
            mimeType: imageFile.type as "image/jpeg" | "image/png" | "image/webp" | "video/mp4" | "video/webm",
            mediaBase64: btoa(binary),
            domainHint: domain,
            caption: captionText || null,
          },
        });
        setAnalysis(result);
        setMessage("Visual analysis completed. The extracted knowledge is awaiting human review and is not admitted to model training.");
        setImageFile(null);
      } else {
        setMessage("Source link recorded. It is awaiting review; content has not been downloaded automatically.");
      }
      await router.invalidate();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The submission could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-paper text-ink">
      <div className="bg-ink"><Nav /></div>
      <div className="mx-auto max-w-4xl px-4 py-8">
        <p className="text-sm uppercase tracking-widest text-clay">ISIBUKO intelligence</p>
        <h1 className="font-display mt-2 text-4xl">Learning Studio</h1>
        <p className="mt-3 max-w-2xl text-ink-muted">
          Learn from creator-authorised tutorials and references across Instagram, YouTube, Facebook, TikTok, Pinterest and websites. Links are provenance only: content is not scraped or downloaded automatically. Upload media you have permission to use for visual analysis.
        </p>

        <form onSubmit={submit} className="mt-8 space-y-5 rounded-2xl border border-line/30 p-5">
          <h2 className="font-display text-2xl">Add a learning source</h2>
          <label className="block text-sm">Source platform
            <select value={sourcePlatform} onChange={(event) => setSourcePlatform(event.target.value as typeof sourcePlatform)}
              className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3">
              <option value="instagram">Instagram</option><option value="youtube">YouTube</option>
              <option value="facebook">Facebook</option><option value="tiktok">TikTok</option>
              <option value="pinterest">Pinterest</option><option value="website">Website / tutorial</option>
            </select>
          </label>
          <label className="block text-sm">
            {sourcePlatform === "youtube" ? "YouTube video or Shorts URL" : sourcePlatform === "facebook" ? "Facebook video or post URL" : sourcePlatform === "tiktok" ? "TikTok video URL" : sourcePlatform === "pinterest" ? "Pinterest Pin URL" : sourcePlatform === "website" ? "Tutorial or article URL" : "Instagram post, Reel or account URL"}
            <input required type="url" value={url} onChange={(event) => setUrl(event.target.value)}
              placeholder={sourcePlatform === "youtube" ? "https://www.youtube.com/watch?v=..." : sourcePlatform === "facebook" ? "https://www.facebook.com/..." : sourcePlatform === "tiktok" ? "https://www.tiktok.com/@.../video/..." : sourcePlatform === "pinterest" ? "https://www.pinterest.com/pin/..." : sourcePlatform === "website" ? "https://example.com/tutorial" : "https://www.instagram.com/reel/..."} className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3" />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm">Content type
              <select value={mediaKind} onChange={(event) => setMediaKind(event.target.value as typeof mediaKind)}
                className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3">
                <option value="image">Image</option><option value="carousel">Carousel</option>
                <option value="video">Video</option><option value="reel">Reel</option><option value="unknown">Unknown</option>
              </select>
            </label>
            <label className="block text-sm">Knowledge category
              <select value={domain} onChange={(event) => setDomain(event.target.value as typeof domain)}
                className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3">
                {domains.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-sm">Creator handle (optional)
            <input value={creatorHandle} onChange={(event) => setCreatorHandle(event.target.value)}
              placeholder="@creator" className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3" />
          </label>
          <label className="block text-sm">Creator caption or your learning notes (optional)
            <textarea value={captionText} onChange={(event) => setCaptionText(event.target.value)}
              rows={3} maxLength={5000}
              placeholder="Paste the public caption or describe the technique demonstrated. ISIBUKO treats this as unverified context."
              className="mt-2 w-full rounded-xl border border-line/40 bg-transparent px-3 py-2" />
          </label>
          <label className="block text-sm">Optional authorised reference image or short video
            <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
              onChange={(event) => setImageFile(event.target.files?.[0] ?? null)}
              className="mt-2 block w-full text-sm" />
            <span className="mt-1 block text-xs text-ink-muted">
              If you have permission to submit this media, ISIBUKO can send it to your configured Gemini API for visual analysis. The original is not saved in ISIBUKO by this first-pass analysis flow; the extracted result is saved for review. Maximum 3 MB.
            </span>
          </label>

          <div className="border-t border-line/30 pt-5">
            <h3 className="font-display text-xl">Rights and permission declaration</h3>
            <p className="mt-2 text-sm text-ink-muted">
              Public visibility does not grant permission to store, analyse or train on content.
              Enter the actual licence or creator permission details. This declaration remains pending review.
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm">Rights basis
                <select value={rightsBasis} onChange={(event) => setRightsBasis(event.target.value as typeof rightsBasis)}
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3">
                  <option value="commercially-licensed">Commercially licensed</option>
                  <option value="isibuko-owned">ISIBUKO-owned</option>
                </select>
              </label>
              <label className="block text-sm">Agreement scope
                <select value={agreementScope} onChange={(event) => setAgreementScope(event.target.value as typeof agreementScope)}
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3">
                  <option value="product-use">Product use / analysis only</option>
                  <option value="ai-training">Explicit AI training</option>
                </select>
              </label>
              <label className="block text-sm">Rights holder
                <input required value={rightsHolder} onChange={(event) => setRightsHolder(event.target.value)}
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3" />
              </label>
              <label className="block text-sm">Licence / agreement reference
                <input required value={agreementReference} onChange={(event) => setAgreementReference(event.target.value)}
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3" />
              </label>
              <label className="block text-sm">Consent record ID
                <input required value={consentId} onChange={(event) => setConsentId(event.target.value)}
                  className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3" />
              </label>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <label className="flex gap-2"><input type="checkbox" checked={containsPeople} onChange={(e) => setContainsPeople(e.target.checked)} /> This content shows identifiable people</label>
              <label className="flex gap-2"><input type="checkbox" checked={allowsPersonImagery} onChange={(e) => setAllowsPersonImagery(e.target.checked)} /> Permission includes processing images of those people</label>
              <label className="flex gap-2"><input type="checkbox" checked={allowsStorage} onChange={(e) => setAllowsStorage(e.target.checked)} /> Permission to store the source media</label>
              <label className="flex gap-2"><input type="checkbox" checked={allowsAiAnalysis} onChange={(e) => setAllowsAiAnalysis(e.target.checked)} /> Permission to analyse the media with AI</label>
              <label className="flex gap-2"><input type="checkbox" checked={allowsKnowledgeRetention} onChange={(e) => setAllowsKnowledgeRetention(e.target.checked)} /> Permission to retain extracted knowledge and annotations</label>
              <label className="flex gap-2"><input type="checkbox" checked={allowsTraining} onChange={(e) => setAllowsTraining(e.target.checked)} /> Explicit permission for AI model training</label>
              <label className="flex gap-2"><input type="checkbox" checked={commercialTraining} onChange={(e) => setCommercialTraining(e.target.checked)} /> Explicit permission for commercial AI training</label>
            </div>
          </div>

          <button disabled={busy} type="submit" className="min-h-11 rounded-full bg-ink px-5 text-paper disabled:opacity-50">
            {busy ? "Recording…" : "Record reference"}
          </button>
          {message && <p role="status" className="text-sm text-ink-muted">{message}</p>}
        </form>

        {analysis && (
          <section className="mt-8 rounded-2xl border border-line/30 p-5">
            <h2 className="font-display text-2xl">Gemini visual extraction</h2>
            <p className="mt-2 text-sm">{analysis.extraction.summary}</p>
            <p className="mt-2 text-xs text-ink-muted">
              {analysis.extraction.detectedDomain} · confidence {(analysis.extraction.confidence * 100).toFixed(0)}% · awaiting human review · training not admitted
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {Object.entries(analysis.extraction.attributes).map(([key, value]) => (
                <div key={key} className="rounded-lg bg-black/5 p-3">
                  <p className="text-xs uppercase tracking-wide text-ink-muted">{key}</p>
                  <p className="mt-1 text-sm">{Array.isArray(value) ? value.join(", ") || "Not detected" : value || "Not detected"}</p>
                </div>
              ))}
            </div>
            {analysis.extraction.uncertaintyNotes.length > 0 && (
              <div className="mt-4">
                <h3 className="text-sm font-medium">Needs human checking</h3>
                <ul className="mt-1 list-disc pl-5 text-sm">{analysis.extraction.uncertaintyNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>
              </div>
            )}
          </section>
        )}
        <section className="mt-10">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl">Review extracted knowledge</h2>
              <p className="mt-1 text-sm text-ink-muted">Check what Gemini detected before it enters your private knowledge library.</p>
            </div>
            <span className="text-xs text-ink-muted">{extractions.length} awaiting review</span>
          </div>
          <div className="mt-4 space-y-4">
            {extractions.length === 0 && <p className="rounded-xl border border-line/30 p-4 text-sm text-ink-muted">No extractions are waiting for review.</p>}
            {extractions.map((item) => (
              <article key={item.id} className="rounded-2xl border border-line/30 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs uppercase tracking-wide text-clay">{item.output.detectedDomain}</span>
                  <span className="text-xs text-ink-muted">Confidence {Math.round(Number(item.confidence ?? 0) * 100)}% · rights {item.rights_status}</span>
                </div>
                <h3 className="mt-2 font-display text-xl">{item.output.summary}</h3>
                {item.content_url && <a href={item.content_url} target="_blank" rel="noreferrer" className="mt-2 block break-all text-xs underline">{item.content_url}</a>}
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {Object.entries(item.output.attributes).map(([key, value]) => (
                    <div key={key} className="rounded-lg bg-black/5 p-3">
                      <p className="text-xs uppercase tracking-wide text-ink-muted">{key}</p>
                      <p className="mt-1 text-sm">{Array.isArray(value) ? value.join(", ") || "Not detected" : value || "Not detected"}</p>
                    </div>
                  ))}
                </div>
                {item.output.visibleSteps.length > 0 && (
                  <div className="mt-4">
                    <h4 className="text-sm font-medium">Visible tutorial steps</h4>
                    <ol className="mt-1 list-decimal pl-5 text-sm">{item.output.visibleSteps.map((step, index) => <li key={index}>{step}</li>)}</ol>
                  </div>
                )}
                {item.output.uncertaintyNotes.length > 0 && (
                  <div className="mt-4">
                    <h4 className="text-sm font-medium">Uncertainties to check</h4>
                    <ul className="mt-1 list-disc pl-5 text-sm">{item.output.uncertaintyNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>
                  </div>
                )}
                <div className="mt-5 flex flex-wrap gap-2">
                  <button type="button" disabled={reviewingId === item.id || reviewingId !== null}
                    onClick={() => void reviewExtraction(item.id, "approve")}
                    className="min-h-10 rounded-full bg-ink px-4 text-sm text-paper disabled:opacity-50">
                    {reviewingId === item.id ? "Saving…" : "Approve to my knowledge"}
                  </button>
                  <button type="button" disabled={reviewingId === item.id || reviewingId !== null}
                    onClick={() => void reviewExtraction(item.id, "reject")}
                    className="min-h-10 rounded-full border border-line/50 px-4 text-sm disabled:opacity-50">
                    Reject
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-10">
          <h2 className="font-display text-2xl">Your private knowledge library</h2>
          <form className="mt-4 flex gap-2" onSubmit={async (event) => {
            event.preventDefault();
            const results = await searchLearningKnowledge({ data: { query: knowledgeQuery } });
            setKnowledgeResults(results);
          }}>
            <input value={knowledgeQuery} onChange={(event) => setKnowledgeQuery(event.target.value)}
              placeholder="Search braids, textures, wig techniques…" aria-label="Search private knowledge"
              className="min-h-11 min-w-0 flex-1 rounded-xl border border-line/40 bg-transparent px-3 text-sm" />
            <button type="submit" className="min-h-11 rounded-full bg-ink px-4 text-sm text-paper">Search</button>
          </form>
          <p className="mt-1 text-sm text-ink-muted">Approved observations are searchable by ISIBUKO services for this account. Shared platform-wide learning and model training remain separate stages.</p>
          <div className="mt-4 space-y-3">
            {knowledgeResults.length === 0 && <p className="rounded-xl border border-line/30 p-4 text-sm text-ink-muted">{knowledgeQuery ? "No matching knowledge found." : "Your knowledge library is empty. Review an extraction to add the first entry."}</p>}
            {knowledgeResults.map((item) => (
              <article key={item.id} className="rounded-xl border border-line/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs uppercase tracking-wide text-clay">{item.domain}</span>
                  <span className="text-xs text-ink-muted">Version {item.version}</span>
                </div>
                <h3 className="mt-2 font-medium">{item.title}</h3>
                {item.description && <p className="mt-1 text-sm text-ink-muted">{item.description}</p>}
              </article>
            ))}
          </div>
        </section>
        <section className="mt-10">
          <h2 className="font-display text-2xl">Your submitted references</h2>
          <div className="mt-4 space-y-3">
            {submissions.length === 0 && <p className="text-sm text-ink-muted">No references submitted yet.</p>}
            {submissions.map((item) => (
              <article key={item.id} className="rounded-xl border border-line/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">{item.source_platform} · {item.domain} · {item.media_kind}</span>
                  <span className="text-xs text-ink-muted">{item.status} · rights {item.rights_status}</span>
                </div>
                <a href={item.content_url ?? "#"} target="_blank" rel="noreferrer" className="mt-2 block break-all text-sm underline">
                  {item.content_url}
                </a>
                {item.creator_handle && <p className="mt-1 text-xs text-ink-muted">{item.creator_handle}</p>}
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
