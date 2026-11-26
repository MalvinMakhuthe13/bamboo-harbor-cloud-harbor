# Isibuko

The universal try-on: wigs, nails, glasses, hats, jewellery and clothes on you, live; and paint, fabrics, furniture and rims on your home and your car, from a photo. Everything runs on the shopper's phone.

- **No per-second bills.** The mirror uses Isibuko's own engine (`src/lib/tryon/engine.ts`): MediaPipe face, hand and body tracking on the device, Three.js for the piece, and Verlet physics for hair, necklaces and cloth. No video leaves the phone.
- **Real sizes.** The shopper's height scales the body scan, and `src/lib/tryon/math.ts` turns it into head, face, wrist, finger, chest, waist and hip measurements in centimetres, then matches each product's size chart.
- **Commission tracking.** "Buy" opens the shop page with `utm_source=isibuko`, the product, the chosen size and an anonymous `isibuko_ref` (`src/lib/tryon/referral.ts`). Put the shop's affiliate link in the product's `sourceUrl` and the programme credits the sale. The Studio page counts try-ons and shop clicks per product.

```bash
npm install
npm run dev
```

Open **Mirror**, allow the camera, then tap a piece. Pinch hair or a necklace bead to move it, and tap **Take a picture** to share the look.

## Pages

- `/` — what Isibuko is
- `/rail` — browse pieces, or paste a shop link to add a product
- `/mirror` — the live try-on
- `/studio` — the shop's catalogue, try-on and click counts, and embed links
- `/spaces` — homes and cars: repaint walls or a car, new fabric on curtains, sofas and seats, furniture and rims at real size, gap checks, paint litres, 3D/AR at true scale
- `/science` — the fit maths

## Wear the product photo (hats, wigs, glasses)

Tap any hat, wig or pair of glasses — including one pasted from another shop on the Rail — and the product's own photo goes on, not a generic model (`src/lib/tryon/photo-fit.ts`, `photo-layer.ts`):

- The product is cut out of its photo (plain shop backdrops), lenses are made see-through.
- Wigs on mannequin heads: the mannequin is removed and only the hair is kept. The top of the face opening is the wig's hairline.
- The shopper's **own hairline** is found every few frames by walking up the forehead from the face tracker until skin turns into hair — it works on dark skin with dark hair.
- Wigs: the wig's hairline is put on the shopper's hairline, sized to their head, and the face is always cut back out so hair frames it. Hats: the band sits on the hairline. Glasses: centred on the eyes.
- Hairline and size sliders for fine-tuning; "3D model" switch to go back to the physics piece.
- Works live, and on a still photo (upload a selfie or a sample shopper) when there is no camera.
- Photos from other sites are fetched through `image-proxy.ts` so their pixels can be read.
- Best results: product photographed front-on on a plain background.

## Spaces (homes and cars)

`src/lib/spaces/` — framework-free and tested (`npm test` runs `spaces.test.ts`):

- `pixels.ts` — tap-to-select surfaces (colour + edge region growing in Lab space), recolour that keeps the photo's own light (matte, satin, gloss, metallic, pearl, chrome), fabric patterns that keep folds, perspective maths, fit checks and paint litres.
- `studio.ts` — the editor: layers, brush touch-ups, perspective placement with corner handles, measuring against a known length (a door is about 80 cm), before/after slider, export.
- `glb.ts` — writes a true-to-size 3D block (`.glb`) of a sofa, chair or table in the browser, for AR on the shopper's floor via `<model-viewer>`.
- `smart-select.ts` — optional AI selection of whole objects with MediaPipe's on-device interactive segmenter (beta, falls back automatically).
- Shops add their own paint colours, fabrics and cut-out products (with real size, price and link) on the Spaces page.

## Next steps toward photo-real

The engine draws each piece as tracked 3D geometry. To get photo-real hair and garments without a paid API, the plan is a small self-hosted model that learns from product photos (see the ISIBUKO dataset plan) and runs on the same tracking data.
