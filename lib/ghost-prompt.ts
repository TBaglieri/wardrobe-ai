/**
 * Ghost-mannequin prompt builder. Pure functions shared by the client (the
 * "copy prompt / settings" action in the Ghost studio) and the server route
 * (app/api/ghost/generate) so the prompt the user copies is exactly the prompt
 * that runs.
 */

export const GHOST_GARMENT_TYPES = [
  "T-shirt",
  "Hoodie",
  "Jacket",
  "Sweater",
  "Dress",
  "Pants",
  "Shorts",
  "Skirt",
  "Activewear",
  "Other",
] as const;
export type GhostGarmentType = (typeof GHOST_GARMENT_TYPES)[number];

export const GHOST_SOURCE_KINDS = [
  "Flat lay photo",
  "On a hanger",
  "On a mannequin",
  "On a person / model",
] as const;
export type GhostSourceKind = (typeof GHOST_SOURCE_KINDS)[number];

export const GHOST_OUTPUT_STYLES = [
  "Clean ecommerce white",
  "Transparent background",
  "Soft studio gray",
  "Premium editorial",
  "Shopify square",
  "Marketplace vertical",
] as const;
export type GhostOutputStyle = (typeof GHOST_OUTPUT_STYLES)[number];

/** Advanced toggles, in display order. Keys persist in saved settings. */
export const GHOST_ADVANCED_OPTIONS: Array<{ key: string; label: string }> = [
  { key: "removeBackground", label: "Remove background" },
  { key: "removeHanger", label: "Remove hanger" },
  { key: "removePerson", label: "Remove visible person / model" },
  { key: "removeMannequin", label: "Remove mannequin" },
  { key: "reconstructNeckline", label: "Reconstruct neckline / collar" },
  { key: "preserveTexture", label: "Preserve fabric texture" },
  { key: "preserveLogos", label: "Preserve logos / prints" },
  { key: "keepColor", label: "Keep original garment color" },
  { key: "naturalDepth", label: "Natural garment depth / shadow" },
  { key: "smoothWrinkles", label: "Lightly smooth wrinkles" },
  { key: "ecommerceCrop", label: "Ecommerce crop" },
];

export const GHOST_DEFAULT_ADVANCED: Record<string, boolean> = {
  removeBackground: true,
  removeHanger: true,
  removePerson: true,
  removeMannequin: true,
  reconstructNeckline: true,
  preserveTexture: true,
  preserveLogos: true,
  keepColor: true,
  naturalDepth: true,
  smoothWrinkles: false,
  ecommerceCrop: false,
};

export type GhostOptions = {
  garmentType: GhostGarmentType | string;
  sourceKind: GhostSourceKind | string;
  outputStyle: GhostOutputStyle | string;
  advanced: Record<string, boolean>;
  /** Which reference views the user supplied (front always; others optional). */
  views: Array<"front" | "back" | "collar" | "detail">;
};

const BACKGROUND_BY_STYLE: Record<string, string> = {
  "Clean ecommerce white": "a pure clean white (#ffffff) studio background",
  "Transparent background": "a fully transparent background (no backdrop at all)",
  "Soft studio gray": "a soft seamless light-gray studio background",
  "Premium editorial": "a warm premium editorial studio backdrop with soft gradient lighting",
  "Shopify square": "a pure clean white background, composed for a square ecommerce crop",
  "Marketplace vertical": "a pure clean white background, composed for a vertical marketplace crop",
};

/**
 * Strong "negative prompt". gpt-image-* style providers take a single prompt,
 * so this is appended as an explicit Avoid list; providers with a dedicated
 * negative_prompt field can use it directly.
 */
export const GHOST_NEGATIVE_PROMPT =
  "distorted garment, changed color, changed logo, fake text, warped seams, extra sleeves, missing collar, bad neckline, unrealistic folds, messy background, person visible, mannequin visible, hanger visible, low resolution, blurry, over-smoothed fabric, cartoon, illustration";

export function buildGhostPrompt(options: GhostOptions): string {
  const advanced = options.advanced || {};
  const removals: string[] = [];
  if (advanced.removeMannequin !== false) removals.push("the visible mannequin");
  if (advanced.removeHanger !== false) removals.push("any hanger or clips");
  if (advanced.removePerson !== false) removals.push("any visible person or model");
  if (advanced.removeBackground !== false) removals.push("the original background");

  const preserves: string[] = [
    "the exact garment silhouette, fit and proportions",
    "all seams and stitching",
  ];
  if (advanced.keepColor !== false) preserves.push("the exact original garment color");
  if (advanced.preserveTexture !== false) preserves.push("the real fabric texture and weave");
  if (advanced.preserveLogos !== false)
    preserves.push("every logo, print, graphic and label exactly as photographed");

  const extras: string[] = [];
  if (advanced.reconstructNeckline !== false)
    extras.push(
      "Reconstruct the inner neckline, collar and inside-back naturally so the garment reads as worn by an invisible mannequin."
    );
  if (advanced.naturalDepth !== false)
    extras.push("Give the garment realistic three-dimensional depth with a soft natural contact shadow.");
  if (advanced.smoothWrinkles)
    extras.push("Lightly steam out distracting wrinkles without flattening the natural drape.");
  if (advanced.ecommerceCrop)
    extras.push("Center the garment with even ecommerce margins on all sides.");

  const viewNote =
    options.views.length > 1
      ? `Reference images provided: ${options.views.join(", ")} views — use them together to reconstruct the full garment accurately.`
      : "A single front reference image is provided.";

  const background =
    BACKGROUND_BY_STYLE[options.outputStyle] || BACKGROUND_BY_STYLE["Clean ecommerce white"];

  return [
    `Create a professional ghost mannequin ecommerce product photo of this ${String(
      options.garmentType || "garment"
    ).toLowerCase()} (source photo: ${String(options.sourceKind || "product photo").toLowerCase()}).`,
    `Remove ${removals.join(", ")}.`,
    `Preserve ${preserves.join(", ")}.`,
    ...extras,
    viewNote,
    `Display the clothing as if worn by an invisible mannequin, with clean professional studio lighting, on ${background}.`,
    `Avoid: ${GHOST_NEGATIVE_PROMPT}.`,
  ].join(" ");
}

/** Output styles that should render on a transparent PNG. */
export function ghostWantsTransparent(outputStyle: string): boolean {
  return outputStyle === "Transparent background";
}

/** Canvas size hint per output style (provider-mappable). */
export function ghostSizeFor(outputStyle: string): "square" | "vertical" {
  return outputStyle === "Shopify square" ? "square" : "vertical";
}
