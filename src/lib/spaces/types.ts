/** Isibuko Spaces: try-on for rooms, houses and cars, from a photo. */

export type SpaceKind = "home" | "car";

/**
 * How a product goes on:
 * - paint: recolour a tapped surface, keeping its light and shadow (walls, car body, a door).
 * - fabric: lay a pattern over a tapped surface, keeping its folds (curtains, sofa, car seats).
 * - place: put an object on the photo at real size (furniture, rims, a curtain panel).
 */
export type SpaceTool = "paint" | "fabric" | "place";

export type Finish = "matte" | "satin" | "gloss" | "metallic" | "pearl" | "chrome";

export type Pattern = "plain" | "linen" | "stripe" | "check" | "herringbone" | "velvet" | "leather" | "carbon";

/** Shapes the studio can draw itself when a shop has no cut-out photo. */
export type Shape = "rim-5" | "rim-mesh" | "rim-multi" | "rim-split" | "sofa" | "armchair" | "table" | "curtain" | "box";

export type SpaceProduct = {
  id: string;
  name: string;
  kind: SpaceKind;
  tool: SpaceTool;
  /** What it is applied to, shown to the shopper: "Wall", "Car body", "Seats", "Wheels"… */
  target: string;
  color: string;
  finish?: Finish;
  pattern?: Pattern;
  /** Second colour for patterns (stripes, checks). */
  accent?: string;
  shape?: Shape;
  /** A cut-out PNG with transparency, for placed products. */
  image?: string;
  /** Real size in centimetres, for placed products. Width is the side-to-side size in the photo. */
  widthCm?: number;
  heightCm?: number;
  depthCm?: number;
  /** Rim diameter in inches, shown to the shopper. */
  rimInches?: number;
  /** Litres per m² cover, for the paint estimate. */
  coverM2PerL?: number;
  priceZar?: number;
  /** "per litre", "per set of 4", "per metre"… */
  priceUnit?: string;
  blurb: string;
  sourceUrl?: string;
  custom?: boolean;
};

export type Pt = { x: number; y: number };
