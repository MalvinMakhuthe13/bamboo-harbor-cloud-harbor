import { useState, type FormEvent } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Nav } from "@/components/site/Nav";
import {
  createLearningSubmission,
  listLearningSubmissions,
} from "@/lib/isibuko-learning/server";

export const Route = createFileRoute("/learning")({
  loader: () => listLearningSubmissions(),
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
  const submissions = Route.useLoaderData();
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [mediaKind, setMediaKind] = useState<"image" | "carousel" | "video" | "reel" | "unknown">("reel");
  const [domain, setDomain] = useState<(typeof domains)[number][0]>("hairstyle");
  const [creatorHandle, setCreatorHandle] = useState("");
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
  const [containsPeople, setContainsPeople] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await createLearningSubmission({
        data: {
          channel: "instagram_link",
          contentUrl: url,
          mediaKind,
          domain,
          creatorHandle: creatorHandle || null,
          captionText: null,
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
            allowsTraining,
            allowsPersonImagery,
          },
        },
      });
      setMessage("Link recorded. It is awaiting rights review; Instagram media has not been downloaded.");
      setUrl("");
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
          Collect authorised hairstyle, hair, wig, braiding, fashion and garment references.
          A link is recorded as a source reference only. It is not scraped or downloaded automatically.
        </p>

        <form onSubmit={submit} className="mt-8 space-y-5 rounded-2xl border border-line/30 p-5">
          <h2 className="font-display text-2xl">Add an Instagram reference</h2>
          <label className="block text-sm">
            Instagram post, Reel or account URL
            <input required type="url" value={url} onChange={(event) => setUrl(event.target.value)}
              placeholder="https://www.instagram.com/reel/..." className="mt-2 min-h-11 w-full rounded-xl border border-line/40 bg-transparent px-3" />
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
              <label className="flex gap-2"><input type="checkbox" checked={allowsTraining} onChange={(e) => setAllowsTraining(e.target.checked)} /> Explicit permission for AI model training</label>
              <label className="flex gap-2"><input type="checkbox" checked={commercialTraining} onChange={(e) => setCommercialTraining(e.target.checked)} /> Explicit permission for commercial AI training</label>
            </div>
          </div>

          <button disabled={busy} type="submit" className="min-h-11 rounded-full bg-ink px-5 text-paper disabled:opacity-50">
            {busy ? "Recording…" : "Record reference"}
          </button>
          {message && <p role="status" className="text-sm text-ink-muted">{message}</p>}
        </form>

        <section className="mt-10">
          <h2 className="font-display text-2xl">Your submitted references</h2>
          <div className="mt-4 space-y-3">
            {submissions.length === 0 && <p className="text-sm text-ink-muted">No references submitted yet.</p>}
            {submissions.map((item) => (
              <article key={item.id} className="rounded-xl border border-line/30 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">{item.domain} · {item.media_kind}</span>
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
