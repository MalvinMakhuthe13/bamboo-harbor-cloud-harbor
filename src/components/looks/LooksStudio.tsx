import { useMemo, useRef, useState, type ChangeEvent, type PointerEvent } from "react";
import { domains, searchItems, type LookDomain } from "@/lib/looks/registry";
import { renderLook } from "@/lib/looks/server";

/**
 * Select, upload a reference, recreate, customise, compare and save, for every category.
 * The categories, catalogues and controls all come from the registry.
 */
type Saved = { id: string; domainId: string; itemId?: string; custom: Record<string, string>; borrow: string[]; note: string; thumb?: string; at: number };
const SAVE_KEY = "isibuko.looks.saved.v1";

function readSaved(): Saved[] {
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY) ?? "[]") as Saved[];
  } catch {
    return [];
  }
}
function writeSaved(list: Saved[]) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(list.slice(0, 24)));
  } catch {
    /* storage full or blocked: favourites stay for this visit only */
  }
}

async function fileToJpeg(file: File, max = 1024): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("image"));
      i.src = url;
    });
    return shrink(img, img.naturalWidth, img.naturalHeight, max, 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function shrink(src: CanvasImageSource, w: number, h: number, max: number, q: number) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d")?.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}

async function thumbOf(dataUrl: string): Promise<string | undefined> {
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    return shrink(img, img.naturalWidth, img.naturalHeight, 220, 0.75);
  } catch {
    return undefined;
  }
}

export function LooksStudio() {
  const all = useMemo(() => domains(), []);
  const [domainId, setDomainId] = useState(all[0]?.id ?? "hair");
  const d = all.find((x) => x.id === domainId) ?? all[0];
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [itemId, setItemId] = useState<string | undefined>();
  const [custom, setCustom] = useState<Record<string, string>>({});
  const [person, setPerson] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [borrow, setBorrow] = useState<string[]>([]);
  const [product, setProduct] = useState<string | null>(null);
  const [productName, setProductName] = useState("");
  const [note, setNote] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ image: string; provider: string; ms: number } | null>(null);
  const [split, setSplit] = useState(50);
  const [saved, setSaved] = useState<Saved[]>(() => (typeof window === "undefined" ? [] : readSaved()));

  const items = useMemo(() => searchItems(d, query, filters), [d, query, filters]);
  const chosen = d.items.find((i) => i.id === itemId);
  const hasCustom = d.controls.some((c) => custom[c.id] && custom[c.id] !== "asis");
  const ready = Boolean(person && (chosen || reference || product || hasCustom) && consent);

  function switchDomain(next: LookDomain) {
    setDomainId(next.id);
    setItemId(undefined);
    setCustom({});
    setFilters({});
    setQuery("");
    setBorrow([]);
    setProduct(null);
    setResult(null);
    setError("");
  }

  async function pick(e: ChangeEvent<HTMLInputElement>, set: (v: string) => void) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      set(await fileToJpeg(f));
      setResult(null);
    } catch {
      setError("That file could not be read as a photo.");
    }
  }

  async function recreate() {
    if (!person) return;
    setBusy(true);
    setError("");
    try {
      const res = await renderLook({
        data: {
          person,
          reference: reference ?? undefined,
          product: product ?? undefined,
          productName: productName || undefined,
          domainId: d.id,
          itemId,
          custom,
          borrow,
          note: note || undefined,
          consent: true,
        },
      });
      if (res.ok) {
        setResult({ image: res.image, provider: res.provider, ms: res.ms });
        setSplit(50);
      } else {
        setError(res.off ? `${res.error} The catalogue, references and favourites all work; pictures switch on once the image service is set up.` : res.error);
      }
    } catch {
      setError("Something went wrong sending the photos. Try a smaller photo.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const entry: Saved = {
      id: `${Date.now()}`,
      domainId: d.id,
      itemId,
      custom,
      borrow,
      note,
      thumb: result ? await thumbOf(result.image) : undefined,
      at: Date.now(),
    };
    const next = [entry, ...saved];
    setSaved(next);
    writeSaved(next);
  }

  function useSaved(s: Saved) {
    const nd = all.find((x) => x.id === s.domainId);
    if (!nd) return;
    setDomainId(nd.id);
    setItemId(s.itemId);
    setCustom(s.custom);
    setBorrow(s.borrow);
    setNote(s.note);
    setResult(null);
  }

  function forget(id: string) {
    const next = saved.filter((s) => s.id !== id);
    setSaved(next);
    writeSaved(next);
  }

  const subjectWord = d.subject === "person" ? "yourself" : `your ${d.subject}`;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-16">
      <header className="pt-6">
        <h1 className="font-display text-3xl tracking-tight sm:text-4xl">Looks</h1>
        <p className="mt-1 max-w-2xl text-ink-muted">
          Pick a style or product, or upload a photo of a look you love. Isibuko recreates it on {subjectWord}, keeping you you.
        </p>
      </header>

      <nav aria-label="Categories" className="mt-5 flex gap-2 overflow-x-auto pb-2">
        {all.map((x) => (
          <button
            key={x.id}
            type="button"
            onClick={() => switchDomain(x)}
            aria-pressed={x.id === d.id}
            className={`min-h-11 shrink-0 rounded-full border px-4 text-sm ${x.id === d.id ? "border-ink bg-ink text-paper" : "border-line/30"}`}
          >
            {x.label}
          </button>
        ))}
      </nav>

      <div className="mt-4 grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        {/* Left: choose */}
        <section className="min-w-0 space-y-5">
          <div className="rounded-2xl border border-line/20 p-4">
            <h2 className="font-display text-lg">1. Your photo</h2>
            <p className="text-sm text-ink-muted">{d.subject === "person" ? "A clear, front-facing photo works best. Show the part you're changing." : `A photo of the ${d.subject}.`}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-ink px-5 text-paper">
                {person ? "Change photo" : "Add photo"}
                <input type="file" accept="image/*" capture="user" className="sr-only" onChange={(e) => void pick(e, setPerson)} />
              </label>
              {person && <img src={person} alt="Your photo" className="h-16 w-16 rounded-xl object-cover" />}
            </div>
          </div>

          <div className="rounded-2xl border border-line/20 p-4">
            <h2 className="font-display text-lg">2. Choose a {d.noun}</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${d.label.toLowerCase()}`}
                className="min-h-11 min-w-0 flex-1 rounded-full border border-line/30 bg-transparent px-4"
              />
              {d.filters.map((f) => (
                <select
                  key={f.id}
                  aria-label={f.label}
                  value={filters[f.id] ?? ""}
                  onChange={(e) => setFilters({ ...filters, [f.id]: e.target.value })}
                  className="min-h-11 rounded-full border border-line/30 bg-transparent px-3 text-sm"
                >
                  <option value="">{f.label}: all</option>
                  {f.options.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.label}
                    </option>
                  ))}
                </select>
              ))}
            </div>
            <ul className="mt-3 grid max-h-96 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
              {items.map((it) => (
                <li key={it.id}>
                  <button
                    type="button"
                    onClick={() => setItemId(itemId === it.id ? undefined : it.id)}
                    aria-pressed={itemId === it.id}
                    className={`h-full w-full rounded-xl border p-3 text-left ${itemId === it.id ? "border-clay bg-clay/10" : "border-line/20"}`}
                  >
                    <span className="block font-medium">{it.name}</span>
                    <span className="mt-1 block text-xs text-ink-muted">{it.phrase}</span>
                  </button>
                </li>
              ))}
              {!items.length && <li className="col-span-full text-sm text-ink-muted">Nothing matches. Clear a filter, or upload a reference below.</li>}
            </ul>
          </div>

          <div className="rounded-2xl border border-line/20 p-4">
            <h2 className="font-display text-lg">3. Or upload a reference</h2>
            <p className="text-sm text-ink-muted">
              A photo of a {d.noun} you like. Only the {d.noun} is used, never the other person's face. With a style picked above, it is blended in.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-ink px-5">
                {reference ? "Change reference" : "Add reference"}
                <input type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e, setReference)} />
              </label>
              {reference && (
                <>
                  <img src={reference} alt="Reference" className="h-16 w-16 rounded-xl object-cover" />
                  <button type="button" className="min-h-11 text-sm underline" onClick={() => setReference(null)}>
                    Remove
                  </button>
                </>
              )}
            </div>
            {reference && (
              <fieldset className="mt-3">
                <legend className="text-sm">Take from it (none ticked = all):</legend>
                <div className="mt-1 flex flex-wrap gap-2">
                  {d.borrow.map((b) => (
                    <label key={b.id} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line/20 px-3 text-sm">
                      <input
                        type="checkbox"
                        checked={borrow.includes(b.id)}
                        onChange={(e) => setBorrow(e.target.checked ? [...borrow, b.id] : borrow.filter((x) => x !== b.id))}
                      />
                      {b.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <details className="mt-3 text-sm">
              <summary className="min-h-10 cursor-pointer">Have a product photo? (shops and sellers)</summary>
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-line/30 px-4">
                  {product ? "Change product photo" : "Add product photo"}
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e, setProduct)} />
                </label>
                <input
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="Product name"
                  className="min-h-11 min-w-0 flex-1 rounded-full border border-line/30 bg-transparent px-4"
                />
                {product && <img src={product} alt="Product" className="h-14 w-14 rounded-lg object-cover" />}
              </div>
            </details>
          </div>
        </section>

        {/* Right: customise, recreate, compare, save */}
        <section className="min-w-0 space-y-5">
          {d.controls.length > 0 && (
            <div className="rounded-2xl border border-line/20 p-4">
              <h2 className="font-display text-lg">4. Customise</h2>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {d.controls.map((c) => (
                  <label key={c.id} className="text-sm">
                    {c.label}
                    <select
                      value={custom[c.id] ?? "asis"}
                      onChange={(e) => setCustom({ ...custom, [c.id]: e.target.value })}
                      className="mt-1 block min-h-11 w-full rounded-xl border border-line/30 bg-transparent px-3"
                    >
                      {c.options.map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <label className="mt-3 block text-sm">
                Anything else (optional)
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={160}
                  placeholder="e.g. a little longer at the back"
                  className="mt-1 block min-h-11 w-full rounded-xl border border-line/30 bg-transparent px-3"
                />
              </label>
            </div>
          )}

          <div className="rounded-2xl border border-line/20 p-4">
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                Send my photo{reference || product ? "s" : ""} to Isibuko's image service to make this one picture. Isibuko does not keep them or use them for training.
              </span>
            </label>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!ready || busy}
                onClick={() => void recreate()}
                className="min-h-12 rounded-full bg-clay px-6 text-paper disabled:opacity-40"
              >
                {busy ? "Recreating…" : "Recreate on me"}
              </button>
              <span className="text-sm text-ink-muted">
                {!person ? "Add your photo." : !(chosen || reference || product || hasCustom) ? `Choose a ${d.noun} or add a reference.` : !consent ? "Tick the box to send." : chosen ? chosen.name : reference ? "From your reference" : ""}
              </span>
            </div>
            {error && (
              <p role="alert" className="mt-3 text-sm text-clay">
                {error}
              </p>
            )}
          </div>

          <Compare before={person} after={result?.image ?? null} split={split} setSplit={setSplit} />
          {result && (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="min-h-11 rounded-full bg-ink px-5 text-paper" onClick={() => void save()}>
                Save to favourites
              </button>
              <a href={result.image} download="isibuko-look.jpg" className="inline-flex min-h-11 items-center rounded-full border border-ink px-5">
                Download
              </a>
              <span className="text-xs text-ink-muted">
                {(result.ms / 1000).toFixed(1)} s · {result.provider}
              </span>
            </div>
          )}

          {saved.length > 0 && (
            <div className="rounded-2xl border border-line/20 p-4">
              <h2 className="font-display text-lg">Favourites</h2>
              <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {saved.map((s) => {
                  const sd = all.find((x) => x.id === s.domainId);
                  const name = sd?.items.find((i) => i.id === s.itemId)?.name ?? "From a reference";
                  return (
                    <li key={s.id} className="rounded-xl border border-line/20 p-2 text-sm">
                      {s.thumb ? <img src={s.thumb} alt={name} className="aspect-square w-full rounded-lg object-cover" /> : <div className="aspect-square w-full rounded-lg bg-muted/40" />}
                      <p className="mt-1 font-medium">{name}</p>
                      <p className="text-xs text-ink-muted">{sd?.label}</p>
                      <div className="mt-1 flex gap-3">
                        <button type="button" className="min-h-10 underline" onClick={() => useSaved(s)}>
                          Use again
                        </button>
                        <button type="button" className="min-h-10 text-ink-muted underline" onClick={() => forget(s.id)}>
                          Remove
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

/** Before/after: drag across the picture to wipe between them. */
function Compare({ before, after, split, setSplit }: { before: string | null; after: string | null; split: number; setSplit: (n: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  if (!before) {
    return (
      <div className="grid aspect-[3/4] w-full place-items-center rounded-2xl border border-dashed border-line/30 text-sm text-ink-muted">
        Your before and after will show here.
      </div>
    );
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1 && e.pointerType === "mouse") return;
    const r = box.current?.getBoundingClientRect();
    if (r) setSplit(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
  };
  return (
    <div className="space-y-2">
      <div
        ref={box}
        className="relative w-full touch-none select-none overflow-hidden rounded-2xl"
        onPointerDown={move}
        onPointerMove={move}
        aria-label="Before and after"
      >
        <img src={before} alt="Before" className="block w-full" draggable={false} />
        {after && (
          <>
            <img
              src={after}
              alt="After"
              className="absolute inset-0 h-full w-full object-cover"
              style={{ clipPath: `inset(0 0 0 ${split}%)` }}
              draggable={false}
            />
            <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-paper shadow" style={{ left: `${split}%` }} />
            <span className="absolute left-2 top-2 rounded-full bg-ink/70 px-2 text-xs text-paper">Before</span>
            <span className="absolute right-2 top-2 rounded-full bg-ink/70 px-2 text-xs text-paper">After</span>
          </>
        )}
      </div>
      {after && <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} aria-label="Before and after split" />}
    </div>
  );
}
