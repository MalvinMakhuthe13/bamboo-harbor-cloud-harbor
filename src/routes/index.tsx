import { createFileRoute, Link } from "@tanstack/react-router";
import { Camera, Ruler, ShieldCheck, Store } from "lucide-react";
import type { ReactNode } from "react";
import { Nav } from "@/components/site/Nav";
import { CATEGORY_LABEL, CATEGORY_ORDER } from "@/lib/tryon/catalog";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <main className="min-h-screen bg-paper text-ink">
      <Nav />
      <section className="bg-ink text-paper">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 md:grid-cols-12 md:py-24">
          <div className="md:col-span-7">
            <p className="text-sm tracking-widest text-brass-2 uppercase">Live try-on, on your phone</p>
            <h1 className="font-display mt-4 text-5xl leading-tight text-paper md:text-6xl">
              See it on you. Moving, live.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-muted">
              Wigs, nails, glasses, jewellery and clothes follow your face, hands and body as you move.
              Hair swings, cloth folds, and your size comes from a live scan. Nothing leaves your phone.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to="/rail"
                className="inline-flex min-h-11 items-center rounded-full bg-brass px-5 text-ink"
              >
                Browse the rail
              </Link>
              <Link
                to="/mirror"
                className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-paper"
              >
                Open the mirror
              </Link>
            </div>
          </div>
          <div className="md:col-span-5">
            <div className="rounded-3xl border border-line bg-ink-2 p-6">
              <p className="font-display text-2xl">What a shopper does</p>
              <ol className="mt-4 space-y-3 text-muted">
                <li>1. Open the mirror and allow the camera.</li>
                <li>2. Tap a wig, nails, glasses, earrings or a shirt. It goes on live.</li>
                <li>3. Turn your head, wave, pinch the hair. It moves with you.</li>
                <li>4. Isibuko measures you and picks your size.</li>
                <li>5. Take a picture, share it, or buy in that size.</li>
              </ol>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-4 px-5 py-16 md:grid-cols-4">
        <Point icon={<Camera />} title="Live, not a flat filter" text="Face, hand and body tracking with hair and cloth physics. The piece sits on you and moves with you." />
        <Point icon={<Ruler />} title="Measured in centimetres" text="Your height scales the scan, then head, wrist, finger, chest, waist and hips are matched to the size chart." />
        <Point icon={<ShieldCheck />} title="Stays on your phone" text="The camera is processed on the device. No video is uploaded and nothing is billed per second." />
        <Point icon={<Store />} title="Straight to the shop" text="Buy in your size from the shop that sells it. Paste any product page to add it to the rail." />
      </section>

      <section className="bg-ink text-paper">
        <div className="mx-auto grid max-w-6xl gap-8 px-5 py-14 md:grid-cols-2">
          <div>
            <p className="text-sm tracking-widest text-brass-2 uppercase">New · Isibuko Spaces</p>
            <h2 className="font-display mt-3 text-4xl leading-tight">Not just you. Your home and your car too.</h2>
            <p className="mt-4 text-muted">
              Snap a room, a house or a car. Repaint the walls or the car body and keep the real light and
              shadow. Put new fabric on curtains, a sofa or car seats. Drop in a couch, a curtain or new rims
              at real size, measure the gap, and see it in AR on your floor.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to="/spaces" search={{ kind: "home" }} className="inline-flex min-h-11 items-center rounded-full bg-brass px-5 text-ink">
                Try it on a room
              </Link>
              <Link to="/spaces" search={{ kind: "car" }} className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-paper">
                Try it on a car
              </Link>
            </div>
          </div>
          <ul className="grid grid-cols-2 gap-3 text-sm">
            {[
              ["Wall paint", "Any colour, with a litres estimate"],
              ["Car paint & wraps", "Gloss, matte, metallic, pearl, chrome"],
              ["Curtains & sofas", "Linen, velvet, stripes, leather"],
              ["Car seats & trims", "Leather, carbon, sport check"],
              ["Furniture", "Real size, fit check, 3D / AR"],
              ["Rims", "17″ to 20″, drag onto your wheels"],
            ].map(([title, text]) => (
              <li key={title} className="rounded-2xl border border-line bg-ink-2 p-4">
                <p className="font-display text-lg">{title}</p>
                <p className="mt-1 text-muted">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="border-t border-line/30">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="font-display text-3xl">What can be tried on</h2>
          <p className="mt-3 max-w-2xl text-ink-muted">
            Wigs and nails first, then shirts and trousers, glasses, hats and jewellery. Every piece
            follows the part of you it is worn on.
          </p>
          <ul className="mt-8 grid gap-3 sm:grid-cols-2 md:grid-cols-5">
            {CATEGORY_ORDER.map((category) => (
              <li key={category} className="rounded-2xl border border-line/40 bg-paper px-4 py-4">
                <Link to="/mirror" search={{ product: defaultProduct(category) }} className="block min-h-11">
                  <span className="font-display text-xl">{CATEGORY_LABEL[category]}</span>
                  <span className="mt-1 block text-sm text-ink-muted">Open in the mirror</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  );
}

function defaultProduct(category: string) {
  if (category === "wig") return "wig-straight";
  if (category === "hat") return "hat-beret";
  if (category === "nails") return "nails-french";
  if (category === "glasses") return "glasses-round";
  if (category === "earrings") return "earrings-drop";
  if (category === "necklace") return "necklace-chain";
  if (category === "ring") return "ring-signet";
  if (category === "watch") return "watch-round";
  if (category === "shirt") return "shirt-linen";
  return "pants-tailored";
}

function Point({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <article className="rounded-2xl border border-line/40 p-4">
      <div className="text-clay">{icon}</div>
      <h2 className="font-display mt-3 text-xl">{title}</h2>
      <p className="mt-2 text-sm text-ink-muted">{text}</p>
    </article>
  );
}
