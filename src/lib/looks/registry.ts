/**
 * ISIBUKO Looks: one framework for every kind of change a person can try: select from a
 * catalogue, upload a reference, recreate it on yourself, customise, compare and save.
 *
 * Nothing here is hair-specific. A domain declares what it changes, what must stay the
 * same, what can be borrowed from a reference photo, its controls and its catalogue. New
 * domains are added with `registerDomain` without touching the shared code.
 *
 * Inclusivity rule: hair (and skin, and bodies) are described by what is visible in the
 * photo, never inferred from a person's race or ethnicity. Every style is offered to
 * everyone; the renderer is told to adapt it to this person's own head, hairline and hair.
 */

export type Option = { id: string; label: string; phrase: string };
export type Control = { id: string; label: string; options: Option[] };
export type Filter = { id: string; label: string; options: { id: string; label: string }[] };

export type LookItem = {
  id: string;
  name: string;
  /** What to render, in plain words for the image model. */
  phrase: string;
  /** Filter values, by filter id. */
  tags: Record<string, string>;
};

export type LookDomain = {
  id: string;
  label: string;
  /** Singular noun used in instructions: "hairstyle", "outfit"... */
  noun: string;
  /** What the photo must show. */
  subject: "person" | "room" | "car";
  /** What the change may touch, and what must stay exactly as it was. */
  scope: string;
  keep: string;
  /** Domain-specific realism the model must respect. */
  realism: string[];
  /** Aspects a reference photo can lend (the shopper picks which). */
  borrow: Option[];
  controls: Control[];
  filters: Filter[];
  items: LookItem[];
};

const o = (id: string, label: string, phrase = label.toLowerCase()): Option => ({ id, label, phrase });
const item = (id: string, name: string, phrase: string, tags: Record<string, string>): LookItem => ({ id, name, phrase, tags });

// ---------------------------------------------------------------- hair (every texture)

const HAIR: LookDomain = {
  id: "hair",
  label: "Hair",
  noun: "hairstyle",
  subject: "person",
  scope: "the hair on the head",
  keep: "face, identity, skin tone, expression, eyebrows, ears, body, clothes, pose, background and lighting",
  realism: [
    "Judge the person's own hair (texture, density, colour, hairline) from the photo only; never infer it from their race or ethnicity.",
    "Fit the new style to this person's own head shape, hairline and face; adapt it naturally if their hair texture differs from the style's.",
    "If the new style is shorter than the current hair, remove every part of the current hair outside the new silhouette and rebuild what it hid: neck, ears, shoulders, clothes and background. A short style must look genuinely short, never cropped.",
    "If the new style is longer or fuller, grow it with correct volume, gravity and occlusion around the ears, neck, shoulders and face.",
    "Make the hairline, parting and edges believable; light every strand with the photo's own light, shadows and colour; keep it photographic, never painted or cartoon-like.",
  ],
  borrow: [o("shape", "Shape and cut"), o("length", "Length"), o("texture", "Texture and curl"), o("colour", "Colour"), o("fringe", "Fringe and parting"), o("volume", "Volume")],
  controls: [
    {
      id: "length",
      label: "Length",
      options: [
        o("asis", "As the style", ""),
        o("buzz", "Buzzed", "buzzed very short"),
        o("ear", "Ear length", "ending at the ears"),
        o("chin", "Chin length", "ending at the chin"),
        o("shoulder", "Shoulder length", "ending at the shoulders"),
        o("chest", "Chest length", "ending at mid-chest"),
        o("waist", "Waist length", "reaching the waist"),
      ],
    },
    {
      id: "texture",
      label: "Texture",
      options: [
        o("asis", "As the style", ""),
        o("straight", "Straight and sleek", "straight and sleek"),
        o("wavy", "Wavy", "soft natural waves"),
        o("curly", "Curly", "defined curls"),
        o("coily", "Coily", "tight coils with natural shrinkage"),
      ],
    },
    {
      id: "colour",
      label: "Colour",
      options: [
        o("asis", "Natural / as the style", ""),
        o("black", "Jet black", "jet black"),
        o("brown", "Dark brown", "rich dark brown"),
        o("honey", "Honey blonde", "honey blonde"),
        o("platinum", "Platinum", "platinum blonde"),
        o("copper", "Copper", "copper red"),
        o("burgundy", "Burgundy", "deep burgundy"),
        o("ombre", "Ombré", "dark roots melting into lighter ends (ombré)"),
        o("highlights", "Highlights", "fine natural-looking highlights"),
        o("grey", "Silver grey", "silver grey"),
      ],
    },
    {
      id: "volume",
      label: "Volume",
      options: [o("asis", "As the style", ""), o("less", "Flatter", "with less volume"), o("more", "Fuller", "with more volume and body")],
    },
    {
      id: "fringe",
      label: "Fringe",
      options: [
        o("asis", "As the style", ""),
        o("none", "No fringe", "with no fringe, forehead clear"),
        o("blunt", "Blunt fringe", "with a blunt fringe at the brows"),
        o("curtain", "Curtain fringe", "with a parted curtain fringe"),
        o("side", "Side-swept", "with a side-swept fringe"),
      ],
    },
    {
      id: "parting",
      label: "Parting",
      options: [o("asis", "As the style", ""), o("middle", "Middle", "with a middle parting"), o("side", "Side", "with a deep side parting"), o("none", "None", "with no visible parting")],
    },
  ],
  filters: [
    { id: "length", label: "Length", options: [{ id: "short", label: "Short" }, { id: "medium", label: "Medium" }, { id: "long", label: "Long" }] },
    {
      id: "texture",
      label: "Style texture",
      options: [{ id: "straight", label: "Straight" }, { id: "wavy", label: "Wavy" }, { id: "curly", label: "Curly" }, { id: "coily", label: "Coily" }, { id: "any", label: "Any" }],
    },
    {
      id: "kind",
      label: "Kind",
      options: [{ id: "cut", label: "Cuts" }, { id: "natural", label: "Natural styles" }, { id: "protective", label: "Braids, twists & locs" }, { id: "wig", label: "Wigs & installs" }, { id: "updo", label: "Updos" }],
    },
  ],
  items: [
    item("pixie", "Pixie cut", "a soft textured pixie cut, short at the back and sides with a little length on top", { length: "short", texture: "any", kind: "cut" }),
    item("buzz", "Buzz cut", "a clean even buzz cut", { length: "short", texture: "any", kind: "cut" }),
    item("fade", "Skin fade", "a skin fade with short textured length on top and a crisp line-up", { length: "short", texture: "any", kind: "cut" }),
    item("twa", "Teeny weeny afro", "a short rounded natural afro (TWA)", { length: "short", texture: "coily", kind: "natural" }),
    item("crop", "French crop", "a textured French crop with a short blunt fringe", { length: "short", texture: "straight", kind: "cut" }),
    item("bob", "Classic bob", "a classic chin-length bob with a clean line", { length: "short", texture: "straight", kind: "cut" }),
    item("blunt-bob", "Blunt bob", "a blunt jaw-length bob, glossy and sleek", { length: "short", texture: "straight", kind: "cut" }),
    item("curly-bob", "Curly bob", "a rounded chin-length curly bob with defined curls", { length: "short", texture: "curly", kind: "cut" }),
    item("lob", "Long bob (lob)", "a collarbone-length long bob with soft movement", { length: "medium", texture: "any", kind: "cut" }),
    item("shag", "Shag", "a layered shag with choppy ends and curtain fringe", { length: "medium", texture: "wavy", kind: "cut" }),
    item("wolf", "Wolf cut", "a wolf cut: shaggy crown layers and wispy longer ends", { length: "medium", texture: "any", kind: "cut" }),
    item("waves", "Beach waves", "shoulder-length relaxed beach waves", { length: "medium", texture: "wavy", kind: "cut" }),
    item("taper-curls", "Tapered curls", "a tapered cut with full defined curls on top", { length: "short", texture: "curly", kind: "cut" }),
    item("layers", "Long layers", "long face-framing layers past the shoulders", { length: "long", texture: "straight", kind: "cut" }),
    item("sleek-long", "Sleek straight", "long sleek straight hair with a glossy finish", { length: "long", texture: "straight", kind: "cut" }),
    item("long-curls", "Long curls", "long voluminous spiral curls", { length: "long", texture: "curly", kind: "natural" }),
    item("afro", "Full afro", "a full rounded natural afro with soft even shape", { length: "medium", texture: "coily", kind: "natural" }),
    item("puff", "Afro puff", "a high afro puff with smooth sides", { length: "medium", texture: "coily", kind: "updo" }),
    item("twist-out", "Twist-out", "a defined shoulder-length twist-out", { length: "medium", texture: "coily", kind: "natural" }),
    item("silk-press", "Silk press", "a bouncy silk press, straight and glossy with movement", { length: "medium", texture: "straight", kind: "natural" }),
    item("box-braids", "Box braids", "medium box braids reaching mid-back", { length: "long", texture: "any", kind: "protective" }),
    item("knotless", "Knotless braids", "small knotless braids to the waist with neat parts", { length: "long", texture: "any", kind: "protective" }),
    item("cornrows", "Cornrows", "straight-back cornrows in neat rows", { length: "short", texture: "any", kind: "protective" }),
    item("fulani", "Fulani braids", "Fulani braids: a centre cornrow, side braids and beaded ends", { length: "long", texture: "any", kind: "protective" }),
    item("passion-twists", "Passion twists", "shoulder-length bohemian passion twists", { length: "medium", texture: "any", kind: "protective" }),
    item("senegalese", "Senegalese twists", "long sleek Senegalese twists", { length: "long", texture: "any", kind: "protective" }),
    item("locs", "Locs", "mature shoulder-length locs", { length: "medium", texture: "any", kind: "protective" }),
    item("faux-locs", "Faux locs", "long goddess faux locs with curly ends", { length: "long", texture: "any", kind: "protective" }),
    item("bantu", "Bantu knots", "neat Bantu knots in sections", { length: "short", texture: "coily", kind: "protective" }),
    item("frontal", "Lace frontal (straight)", "a long straight lace-frontal wig with a natural melted hairline", { length: "long", texture: "straight", kind: "wig" }),
    item("body-wave-wig", "Body-wave wig", "a body-wave wig with a middle part, past the shoulders", { length: "long", texture: "wavy", kind: "wig" }),
    item("deep-wave-wig", "Deep-wave wig", "a deep-wave curly wig with volume", { length: "long", texture: "curly", kind: "wig" }),
    item("bob-wig", "Bob wig", "a sleek bob wig with a natural hairline", { length: "short", texture: "straight", kind: "wig" }),
    item("bun", "Sleek bun", "a sleek low bun with a clean middle part", { length: "medium", texture: "any", kind: "updo" }),
    item("ponytail", "High ponytail", "a high sleek ponytail", { length: "long", texture: "any", kind: "updo" }),
    item("top-knot", "Top knot", "a relaxed messy top knot", { length: "medium", texture: "any", kind: "updo" }),
    item("man-bun", "Undercut bun", "an undercut with the top gathered into a bun", { length: "medium", texture: "any", kind: "updo" }),
    item("quiff", "Quiff", "a short-sided quiff with volume at the front", { length: "short", texture: "straight", kind: "cut" }),
  ],
};

// ---------------------------------------------------------------- other domains

const OUTFIT: LookDomain = {
  id: "outfit",
  label: "Clothes",
  noun: "outfit",
  subject: "person",
  scope: "the clothes on the body",
  keep: "face, identity, hair, skin tone, body shape and size, pose, hands, background and lighting",
  realism: [
    "Fit the garment to this person's real body shape and pose with natural drape, folds, tension at shoulders, elbows and waist, and gravity.",
    "Keep the garment's colour, pattern, print, logo, fabric look and construction exact; do not invent details.",
    "Hands, hair and arms in front of the clothes stay in front; light the fabric with the photo's own light.",
  ],
  borrow: [o("garment", "The garment"), o("colour", "Colour"), o("pattern", "Pattern / print"), o("fit", "Fit and silhouette"), o("styling", "How it is styled")],
  controls: [
    { id: "fit", label: "Fit", options: [o("asis", "As shown", ""), o("slim", "Slim", "a slim close fit"), o("regular", "Regular", "a regular fit"), o("oversized", "Oversized", "a relaxed oversized fit")] },
    { id: "tuck", label: "Tuck", options: [o("asis", "As shown", ""), o("in", "Tucked in", "tucked in"), o("out", "Untucked", "worn untucked")] },
    { id: "sleeves", label: "Sleeves", options: [o("asis", "As shown", ""), o("down", "Down", "sleeves down"), o("rolled", "Rolled", "sleeves rolled to the elbow")] },
  ],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "top", label: "Tops" }, { id: "dress", label: "Dresses" }, { id: "bottom", label: "Bottoms" }, { id: "traditional", label: "Traditional" }, { id: "outer", label: "Outerwear" }] }],
  items: [
    item("white-tee", "White tee", "a plain heavyweight white T-shirt", { kind: "top" }),
    item("linen-shirt", "Linen shirt", "a relaxed sand-coloured linen shirt", { kind: "top" }),
    item("satin-shirt", "Satin shirt", "a burgundy satin button-up shirt", { kind: "top" }),
    item("knit", "Knit jumper", "a chunky cream cable-knit jumper", { kind: "top" }),
    item("slip-dress", "Slip dress", "a black bias-cut satin slip dress", { kind: "dress" }),
    item("wrap-dress", "Wrap dress", "a printed midi wrap dress", { kind: "dress" }),
    item("jeans", "Straight jeans", "mid-blue straight-leg jeans", { kind: "bottom" }),
    item("tailored", "Tailored trousers", "charcoal tailored wide-leg trousers", { kind: "bottom" }),
    item("shweshwe", "Shweshwe dress", "an indigo shweshwe print dress with a fitted bodice", { kind: "traditional" }),
    item("ankara", "Ankara two-piece", "a bold Ankara print two-piece set", { kind: "traditional" }),
    item("agbada", "Agbada", "a flowing embroidered agbada", { kind: "traditional" }),
    item("sari", "Sari", "a silk sari draped in the Nivi style", { kind: "traditional" }),
    item("blazer", "Blazer", "a structured camel blazer", { kind: "outer" }),
    item("trench", "Trench coat", "a classic beige trench coat", { kind: "outer" }),
    item("puffer", "Puffer jacket", "a black cropped puffer jacket", { kind: "outer" }),
  ],
};

const MAKEUP: LookDomain = {
  id: "makeup",
  label: "Makeup",
  noun: "makeup look",
  subject: "person",
  scope: "the makeup on the face",
  keep: "face shape, identity, features, skin tone and texture, hair, clothes, pose, background and lighting",
  realism: [
    "Match foundation or base products to the person's own skin tone as seen in the photo; never lighten or change the skin tone.",
    "Keep real skin texture (pores, natural shine); makeup sits on the skin, it does not smooth or reshape the face.",
  ],
  borrow: [o("eyes", "Eye makeup"), o("lips", "Lip colour"), o("cheeks", "Blush and contour"), o("brows", "Brows"), o("base", "Base finish")],
  controls: [
    { id: "intensity", label: "Intensity", options: [o("asis", "As the look", ""), o("soft", "Soft", "applied softly"), o("bold", "Bold", "applied boldly")] },
    { id: "finish", label: "Finish", options: [o("asis", "As the look", ""), o("matte", "Matte", "with a matte finish"), o("dewy", "Dewy", "with a dewy glowing finish")] },
  ],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "everyday", label: "Everyday" }, { id: "evening", label: "Evening" }, { id: "bridal", label: "Bridal" }] }],
  items: [
    item("no-makeup", "No-makeup makeup", "a fresh no-makeup look: skin-like base, groomed brows, tinted lip", { kind: "everyday" }),
    item("red-lip", "Classic red lip", "a classic matte red lip with fine winged liner", { kind: "evening" }),
    item("smoky", "Smoky eye", "a soft brown smoky eye with nude lips", { kind: "evening" }),
    item("glow", "Bronzed glow", "warm bronzed cheeks, gold highlight and a glossy nude lip", { kind: "everyday" }),
    item("graphic", "Graphic liner", "a bold graphic eyeliner look", { kind: "evening" }),
    item("bridal", "Soft glam bridal", "soft glam bridal makeup with lashes and rosy tones", { kind: "bridal" }),
  ],
};

const EYEWEAR: LookDomain = {
  id: "eyewear",
  label: "Eyewear",
  noun: "pair of glasses",
  subject: "person",
  scope: "glasses on the face",
  keep: "face, eyes, identity, hair, skin tone, clothes, pose, background and lighting",
  realism: ["Size the frames to this face; rest them on the nose bridge and ears with realistic lens reflections and a faint shadow on the cheeks."],
  borrow: [o("frame", "Frame shape"), o("colour", "Frame colour"), o("lens", "Lens tint")],
  controls: [{ id: "lens", label: "Lenses", options: [o("asis", "As shown", ""), o("clear", "Clear", "clear lenses"), o("sun", "Sun", "dark sun lenses"), o("gradient", "Gradient", "gradient tinted lenses")] }],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "optical", label: "Optical" }, { id: "sun", label: "Sunglasses" }] }],
  items: [
    item("round-wire", "Round wire", "thin round gold wire frames", { kind: "optical" }),
    item("rect-acetate", "Rectangle acetate", "black rectangular acetate frames", { kind: "optical" }),
    item("cat-eye", "Cat-eye", "tortoiseshell cat-eye frames", { kind: "optical" }),
    item("aviator", "Aviator", "classic gold aviator sunglasses", { kind: "sun" }),
    item("oversized-sun", "Oversized sun", "oversized black sunglasses", { kind: "sun" }),
  ],
};

const JEWELLERY: LookDomain = {
  id: "jewellery",
  label: "Jewellery & watches",
  noun: "piece of jewellery",
  subject: "person",
  scope: "jewellery on the ears, neck, wrists or hands",
  keep: "face, identity, hair, skin tone, clothes, pose, background and lighting",
  realism: ["Scale the piece to real size on this body; metal and stones reflect the photo's light; chains drape with gravity."],
  borrow: [o("piece", "The piece"), o("metal", "Metal"), o("stones", "Stones")],
  controls: [{ id: "metal", label: "Metal", options: [o("asis", "As shown", ""), o("gold", "Yellow gold", "in yellow gold"), o("silver", "Silver", "in silver"), o("rose", "Rose gold", "in rose gold")] }],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "ear", label: "Earrings" }, { id: "neck", label: "Necklaces" }, { id: "wrist", label: "Watches & bracelets" }, { id: "hand", label: "Rings" }] }],
  items: [
    item("hoops", "Gold hoops", "medium gold hoop earrings", { kind: "ear" }),
    item("studs", "Diamond studs", "small diamond stud earrings", { kind: "ear" }),
    item("chain", "Fine chain", "a fine gold chain necklace with a small pendant", { kind: "neck" }),
    item("pearls", "Pearl strand", "a classic pearl strand necklace", { kind: "neck" }),
    item("dress-watch", "Dress watch", "a slim steel dress watch with a white dial", { kind: "wrist" }),
    item("signet", "Signet ring", "a gold signet ring on the little finger", { kind: "hand" }),
  ],
};

const NAILS: LookDomain = {
  id: "nails",
  label: "Nails",
  noun: "nail design",
  subject: "person",
  scope: "the fingernails",
  keep: "hands, skin tone, fingers, jewellery, everything else in the photo",
  realism: ["Adapt the design to each nail's own shape and curvature with a realistic glossy or matte finish and cuticle line."],
  borrow: [o("shape", "Shape"), o("length", "Length"), o("colour", "Colour"), o("art", "Nail art")],
  controls: [
    { id: "shape", label: "Shape", options: [o("asis", "As the design", ""), o("almond", "Almond", "almond-shaped"), o("square", "Square", "square"), o("coffin", "Coffin", "coffin-shaped"), o("stiletto", "Stiletto", "stiletto")] },
    { id: "length", label: "Length", options: [o("asis", "As the design", ""), o("short", "Short", "short"), o("medium", "Medium", "medium length"), o("long", "Long", "long")] },
  ],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "solid", label: "Solid colour" }, { id: "art", label: "Nail art" }] }],
  items: [
    item("french", "French tips", "a classic French manicure", { kind: "art" }),
    item("wine", "Wine red", "glossy wine-red polish", { kind: "solid" }),
    item("nude", "Milky nude", "milky nude gel polish", { kind: "solid" }),
    item("chrome", "Chrome", "pearl chrome glazed nails", { kind: "art" }),
    item("marble", "Marble", "white marble nail art with gold flecks", { kind: "art" }),
  ],
};

const FOOTWEAR: LookDomain = {
  id: "footwear",
  label: "Footwear",
  noun: "pair of shoes",
  subject: "person",
  scope: "the shoes on the feet",
  keep: "legs, trousers or skirt hem, body, pose, floor, background and lighting",
  realism: ["Size the shoes to the feet, seat them on the floor with contact shadows, and keep trouser hems over or around them naturally."],
  borrow: [o("shoe", "The shoe"), o("colour", "Colour"), o("material", "Material")],
  controls: [{ id: "colour", label: "Colour", options: [o("asis", "As shown", ""), o("white", "White", "in white"), o("black", "Black", "in black"), o("tan", "Tan", "in tan leather")] }],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "sneaker", label: "Sneakers" }, { id: "formal", label: "Formal" }, { id: "boot", label: "Boots" }, { id: "heel", label: "Heels" }] }],
  items: [
    item("white-sneaker", "White sneakers", "clean white leather sneakers", { kind: "sneaker" }),
    item("runner", "Runners", "modern running shoes", { kind: "sneaker" }),
    item("loafer", "Loafers", "brown leather penny loafers", { kind: "formal" }),
    item("chelsea", "Chelsea boots", "black Chelsea boots", { kind: "boot" }),
    item("heels", "Pumps", "black pointed pumps with a mid heel", { kind: "heel" }),
  ],
};

const HEADWEAR: LookDomain = {
  id: "headwear",
  label: "Hats & headwraps",
  noun: "piece of headwear",
  subject: "person",
  scope: "headwear on the head (and the hair it covers or presses)",
  keep: "face, identity, skin tone, clothes, pose, background and lighting",
  realism: ["Sit it on the real head at the right size, respecting the hairline; hair under it compresses and hair outside it stays; soft shadow on the forehead."],
  borrow: [o("piece", "The piece"), o("colour", "Colour"), o("tie", "How it is tied or worn")],
  controls: [{ id: "angle", label: "Wear", options: [o("asis", "As shown", ""), o("straight", "Straight", "worn straight"), o("tilt", "Tilted", "worn at a slight tilt")] }],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "hat", label: "Hats" }, { id: "wrap", label: "Headwraps" }] }],
  items: [
    item("cap", "Baseball cap", "a washed cotton baseball cap", { kind: "hat" }),
    item("bucket", "Bucket hat", "a canvas bucket hat", { kind: "hat" }),
    item("fedora", "Fedora", "a felt fedora", { kind: "hat" }),
    item("beanie", "Beanie", "a ribbed knit beanie", { kind: "hat" }),
    item("doek", "Doek headwrap", "a structured printed doek headwrap tied high", { kind: "wrap" }),
    item("gele", "Gele", "a sculpted ceremonial gele", { kind: "wrap" }),
  ],
};

const ROOM: LookDomain = {
  id: "room",
  label: "Rooms",
  noun: "room change",
  subject: "room",
  scope: "the requested surfaces or furniture only",
  keep: "room layout, perspective, windows, lighting direction and everything not being changed",
  realism: ["Keep true scale and perspective; new items sit on the floor or wall with contact shadows; paint keeps the wall's real light and shadow."],
  borrow: [o("palette", "Colour palette"), o("furniture", "Furniture style"), o("decor", "Decor")],
  controls: [],
  filters: [{ id: "kind", label: "Kind", options: [{ id: "paint", label: "Paint" }, { id: "furniture", label: "Furniture" }, { id: "soft", label: "Curtains & textiles" }] }],
  items: [
    item("sage-walls", "Sage walls", "the walls painted soft sage green in a matte finish", { kind: "paint" }),
    item("terracotta", "Terracotta walls", "the walls painted warm terracotta", { kind: "paint" }),
    item("linen-sofa", "Linen sofa", "a three-seater oatmeal linen sofa against the main wall", { kind: "furniture" }),
    item("sheer-curtains", "Sheer curtains", "floor-length white sheer curtains on the windows", { kind: "soft" }),
  ],
};

const DOMAINS = new Map<string, LookDomain>();

/** Add or replace a domain. New categories plug in here, nothing else changes. */
export function registerDomain(d: LookDomain) {
  DOMAINS.set(d.id, d);
}

for (const d of [HAIR, OUTFIT, MAKEUP, EYEWEAR, JEWELLERY, NAILS, FOOTWEAR, HEADWEAR, ROOM]) registerDomain(d);

export function domains(): LookDomain[] {
  return [...DOMAINS.values()];
}

export function domain(id: string): LookDomain | undefined {
  return DOMAINS.get(id);
}

/** Catalogue search: text in name/phrase, plus exact filter values ("any" matches all). */
export function searchItems(d: LookDomain, text: string, filters: Record<string, string>): LookItem[] {
  const q = text.trim().toLowerCase();
  return d.items.filter((it) => {
    if (q && !it.name.toLowerCase().includes(q) && !it.phrase.toLowerCase().includes(q)) return false;
    for (const [k, v] of Object.entries(filters)) {
      if (!v) continue;
      const tag = it.tags[k];
      if (tag !== v && tag !== "any") return false;
    }
    return true;
  });
}
