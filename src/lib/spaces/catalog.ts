import type { SpaceProduct } from "./types.ts";

/**
 * Starter pieces so the studio works on day one. They are generic finishes and shapes,
 * not a shop's stock: a shop adds its own (with its own price and link) in Studio.
 */
export const SPACE_PRODUCTS: SpaceProduct[] = [
  // ---- Home: paint ----
  { id: "paint-chalk", name: "Chalk white", kind: "home", tool: "paint", target: "Walls", color: "#efebe3", finish: "matte", coverM2PerL: 9, blurb: "A soft white that keeps rooms bright without glare." },
  { id: "paint-linen", name: "Warm linen", kind: "home", tool: "paint", target: "Walls", color: "#d9c7a7", finish: "matte", coverM2PerL: 9, blurb: "A sandy neutral that warms north-facing rooms." },
  { id: "paint-sage", name: "Sage", kind: "home", tool: "paint", target: "Walls", color: "#9caf88", finish: "matte", coverM2PerL: 9, blurb: "Calm green-grey for bedrooms and kitchens." },
  { id: "paint-ocean", name: "Deep ocean", kind: "home", tool: "paint", target: "Walls", color: "#2f5d8a", finish: "satin", coverM2PerL: 9, blurb: "A strong feature-wall blue." },
  { id: "paint-terracotta", name: "Terracotta", kind: "home", tool: "paint", target: "Walls", color: "#b5653f", finish: "matte", coverM2PerL: 9, blurb: "Earthy clay red, lovely in afternoon light." },
  { id: "paint-charcoal", name: "Charcoal", kind: "home", tool: "paint", target: "Walls, doors", color: "#35373a", finish: "satin", coverM2PerL: 8, blurb: "Near-black for doors, trims and bold walls." },
  { id: "paint-sunflower", name: "Sunflower", kind: "home", tool: "paint", target: "Walls, exterior", color: "#e8b53b", finish: "satin", coverM2PerL: 8, blurb: "Bright yellow for a front door or an exterior accent." },
  { id: "paint-stone", name: "Stone grey (exterior)", kind: "home", tool: "paint", target: "House exterior", color: "#9a968c", finish: "satin", coverM2PerL: 7, blurb: "Weather-friendly grey for outside walls." },

  // ---- Home: fabric ----
  { id: "fab-linen-curtain", name: "Natural linen", kind: "home", tool: "fabric", target: "Curtains", color: "#cdbfa6", pattern: "linen", blurb: "Light, airy linen weave. Tap your curtains." },
  { id: "fab-velvet-emerald", name: "Emerald velvet", kind: "home", tool: "fabric", target: "Curtains, sofa", color: "#1f5e4a", pattern: "velvet", blurb: "Deep velvet with a soft sheen in the folds." },
  { id: "fab-stripe", name: "Awning stripe", kind: "home", tool: "fabric", target: "Curtains, cushions", color: "#f1ece2", accent: "#2b4c7e", pattern: "stripe", blurb: "Bold stripe. The pattern follows the folds." },
  { id: "fab-herringbone", name: "Grey herringbone", kind: "home", tool: "fabric", target: "Sofa, chairs", color: "#8d8a85", pattern: "herringbone", blurb: "Hard-wearing herringbone for upholstery." },
  { id: "fab-cognac", name: "Cognac leather", kind: "home", tool: "fabric", target: "Sofa, chairs", color: "#8a4b26", pattern: "leather", blurb: "Grained leather look for a sofa or chair." },

  // ---- Home: placed, at real size ----
  { id: "place-sofa", name: "Three-seater couch", kind: "home", tool: "place", target: "Floor", shape: "sofa", color: "#6f7d6a", widthCm: 220, heightCm: 85, depthCm: 95, blurb: "220 × 95 cm, 85 cm high. See it at real size, or check it fits a gap." },
  { id: "place-armchair", name: "Armchair", kind: "home", tool: "place", target: "Floor", shape: "armchair", color: "#b08d57", widthCm: 85, heightCm: 90, depthCm: 85, blurb: "85 cm wide. Will it fit beside the window?" },
  { id: "place-table", name: "Coffee table", kind: "home", tool: "place", target: "Floor", shape: "table", color: "#7b5a3c", widthCm: 110, heightCm: 45, depthCm: 60, blurb: "110 × 60 cm, 45 cm high." },
  { id: "place-curtain", name: "Curtain panel", kind: "home", tool: "place", target: "Window", shape: "curtain", color: "#c9b28f", widthCm: 140, heightCm: 250, blurb: "140 × 250 cm drop. Put it over your window." },

  // ---- Car: paint and wraps ----
  { id: "car-red", name: "Gloss red", kind: "car", tool: "paint", target: "Car body", color: "#b3121f", finish: "gloss", blurb: "Classic gloss red. Reflections stay where they are." },
  { id: "car-black-matte", name: "Matte black wrap", kind: "car", tool: "paint", target: "Car body", color: "#1b1b1d", finish: "matte", blurb: "Flat black wrap, no shine." },
  { id: "car-silver", name: "Metallic silver", kind: "car", tool: "paint", target: "Car body", color: "#b9bcc0", finish: "metallic", blurb: "Silver with metal flake." },
  { id: "car-pearl", name: "Pearl white", kind: "car", tool: "paint", target: "Car body", color: "#f2f0ea", finish: "pearl", blurb: "Pearl white with a soft colour shift." },
  { id: "car-cement", name: "Satin cement grey", kind: "car", tool: "paint", target: "Car body", color: "#8a8d8f", finish: "satin", blurb: "The flat-grey look, in satin." },
  { id: "car-blue", name: "Metallic blue", kind: "car", tool: "paint", target: "Car body", color: "#1d3f8f", finish: "metallic", blurb: "Deep metallic blue." },
  { id: "car-chrome", name: "Chrome wrap", kind: "car", tool: "paint", target: "Car body, trims", color: "#c7ccd1", finish: "chrome", blurb: "Mirror chrome. Best on trims and mirrors." },
  { id: "car-tint", name: "Dark window tint", kind: "car", tool: "paint", target: "Windows", color: "#121417", finish: "gloss", blurb: "Tap each window to see a dark tint." },

  // ---- Car: seats ----
  { id: "seat-black-leather", name: "Black leather covers", kind: "car", tool: "fabric", target: "Seats", color: "#1e1e1f", pattern: "leather", blurb: "Tap each seat. The stitching lines and creases stay." },
  { id: "seat-tan-leather", name: "Tan leather covers", kind: "car", tool: "fabric", target: "Seats", color: "#a8703f", pattern: "leather", blurb: "Warm tan leather look." },
  { id: "seat-carbon", name: "Carbon-look trim", kind: "car", tool: "fabric", target: "Dash, trims", color: "#2a2b2e", pattern: "carbon", blurb: "Carbon weave for dash and door trims." },
  { id: "seat-sport-check", name: "Sport check fabric", kind: "car", tool: "fabric", target: "Seats", color: "#2c2c30", accent: "#9b1b1b", pattern: "check", blurb: "Bold check seat fabric." },

  // ---- Car: rims ----
  { id: "rim-5", name: "Five-spoke 17″", kind: "car", tool: "place", target: "Wheels", shape: "rim-5", color: "#c9cdd2", rimInches: 17, widthCm: 43, heightCm: 43, blurb: "Drag the corners onto the wheel. One per wheel." },
  { id: "rim-mesh", name: "Mesh 18″", kind: "car", tool: "place", target: "Wheels", shape: "rim-mesh", color: "#a9adb2", rimInches: 18, widthCm: 46, heightCm: 46, blurb: "Classic mesh design." },
  { id: "rim-multi", name: "Multi-spoke 19″ black", kind: "car", tool: "place", target: "Wheels", shape: "rim-multi", color: "#26272a", rimInches: 19, widthCm: 48, heightCm: 48, blurb: "Gloss black multi-spoke." },
  { id: "rim-split", name: "Split-spoke 20″ bronze", kind: "car", tool: "place", target: "Wheels", shape: "rim-split", color: "#8c6a3f", rimInches: 20, widthCm: 51, heightCm: 51, blurb: "Bronze split-spoke." },
];

export const TOOL_HINT: Record<SpaceProduct["tool"], string> = {
  paint: "Tap the surface to paint. Tap again to add more.",
  fabric: "Tap the curtain, sofa or seat. Tap again to add more.",
  place: "Drag the corners to fit. Drag the middle to move.",
};
