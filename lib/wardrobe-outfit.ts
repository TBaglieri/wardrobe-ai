export type WardrobeCategory =
  | "accessories"
  | "bottom"
  | "outerwear"
  | "shoes"
  | "top";

export type WardrobeItem = {
  category: string;
  id?: string;
  name: string;
};

export type NormalizedWardrobeItem = {
  category: WardrobeCategory;
  isDefault?: boolean;
  name: string;
  sourceCategory?: string;
};

export type OutfitPromptOptions = {
  background?: string;
  modelDescription?: string;
  style?: string;
};

const categoryOrder: WardrobeCategory[] = [
  "top",
  "bottom",
  "outerwear",
  "shoes",
  "accessories",
];

// Defaults live here so the fallback outfit can be tuned without touching API code.
export function buildDefaultOutfit(style?: string): Record<WardrobeCategory, string> {
  const styleText = (style || "").toLowerCase();
  const isSummer = styleText.includes("summer");
  const isStreetwear = styleText.includes("street") || styleText.includes("hoodie");
  const isMinimal = styleText.includes("minimal");

  return {
    top: isStreetwear
      ? "clean neutral relaxed hoodie"
      : isSummer
        ? "plain breathable neutral t-shirt"
        : "plain fitted or relaxed neutral t-shirt",
    bottom: isMinimal
      ? "straight-leg neutral trousers"
      : "straight-leg medium wash jeans",
    outerwear: isSummer
      ? "no outerwear unless needed for styling"
      : "light neutral jacket that complements the outfit",
    shoes: "simple clean white sneakers",
    accessories: "minimal accessories such as a subtle watch or small chain",
  };
}

export function normalizeWardrobeCategory(category: string): WardrobeCategory {
  const value = category.toLowerCase().trim();

  if (["accessory", "accessories", "hat", "jewelry", "watch", "bag"].includes(value)) {
    return "accessories";
  }

  if (["bottom", "bottoms", "pants", "jeans", "trousers", "shorts", "skirt"].includes(value)) {
    return "bottom";
  }

  if (["jacket", "layer", "outerwear", "coat", "hoodie"].includes(value)) {
    return "outerwear";
  }

  if (["shoe", "shoes", "sneaker", "sneakers", "boots"].includes(value)) {
    return "shoes";
  }

  return "top";
}

export function getSelectedWardrobeItems(
  outfit?: Record<string, WardrobeItem>
): NormalizedWardrobeItem[] {
  return Object.values(outfit || {})
    .filter((item) => item?.name)
    .map((item) => ({
      category: normalizeWardrobeCategory(item.category),
      name: item.name.trim(),
      sourceCategory: item.category,
    }))
    .sort(
      (a, b) =>
        categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category)
    )
    .slice(0, 12);
}

// User wardrobe items are merged with defaults so the generation is always a complete outfit.
export function mergeOutfitWithDefaults(
  userItems: NormalizedWardrobeItem[],
  defaults: Record<WardrobeCategory, string>
): NormalizedWardrobeItem[] {
  const merged = new Map<WardrobeCategory, NormalizedWardrobeItem>();

  for (const item of userItems) {
    if (!merged.has(item.category)) {
      merged.set(item.category, item);
    }
  }

  for (const category of categoryOrder) {
    if (!merged.has(category)) {
      merged.set(category, {
        category,
        isDefault: true,
        name: defaults[category],
      });
    }
  }

  return categoryOrder
    .map((category) => merged.get(category))
    .filter(Boolean) as NormalizedWardrobeItem[];
}

export function buildFinalOutfitDescription(items: NormalizedWardrobeItem[]) {
  return items
    .map((item) => {
      const source = item.isDefault ? "default" : "user wardrobe item";
      return `${item.category}: ${item.name} (${source})`;
    })
    .join("; ");
}

function getWardrobeUseInstruction(userItems: NormalizedWardrobeItem[]) {
  if (userItems.length === 0) {
    return "No user wardrobe items were provided, so generate a cohesive complete default outfit.";
  }

  if (userItems.length === 1) {
    return `The main focus of the outfit should be ${userItems[0].name}, and the rest of the outfit should be completed with matching default wardrobe pieces.`;
  }

  const names = userItems.map((item) => item.name).join(", ");
  return `Use all provided wardrobe items when possible: ${names}. Fill only missing categories with cohesive default pieces.`;
}

// This is the final prompt assembly point for the wardrobe/virtual-try-on mode.
export function buildGenerationPrompt(
  finalOutfit: NormalizedWardrobeItem[],
  userItems: NormalizedWardrobeItem[],
  options: OutfitPromptOptions = {}
) {
  const finalOutfitDescription = buildFinalOutfitDescription(finalOutfit);
  const additions = [
    options.style ? `The overall outfit style should feel like ${options.style}.` : "",
    options.background ? `The background should be ${options.background}.` : "",
    options.modelDescription ? `The model should be ${options.modelDescription}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  // The 3D/virtual-try-on behavior is emphasized here so garments contour to the body.
  return `
Create a realistic full-body 3D fashion model image of a person wearing a complete styled outfit. The outfit should include: ${finalOutfitDescription}. The model must be visible from head to toe, standing naturally, centered in the frame, with the full outfit clearly visible. The clothing should conform naturally to the model's body like a virtual try-on or 3D fashion preview, with realistic fit, drape, folds, fabric texture, and silhouette. The image should look like realistic fashion photography or a polished 3D fashion render with clean lighting, realistic proportions, and a simple background. The requested wardrobe items should be preserved as the main styling elements when provided. Any missing outfit pieces should be filled with cohesive default pieces so the result looks like a complete outfit. Do not generate an isolated product image. Do not crop the body. Do not show only a single clothing item by itself. Do not make the clothes look pasted on, floating, or disconnected from the body.

${getWardrobeUseInstruction(userItems)}
${additions}

Avoid: cropped body, isolated product, flat lay, clothing only, empty outfit, mannequin-only output, close-up, shoes only, torso only, missing feet, missing hands, extra limbs, distorted anatomy, blurry, low quality, deformed face, unrealistic proportions, floating clothing, pasted clothing, disconnected garments, stiff unnatural fit, bad draping, clipping through body.
`.trim();
}

export function buildCompleteWardrobePrompt(
  outfit: Record<string, WardrobeItem> | undefined,
  options: OutfitPromptOptions = {}
) {
  const userItems = getSelectedWardrobeItems(outfit);
  const defaults = buildDefaultOutfit(options.style);
  const finalOutfit = mergeOutfitWithDefaults(userItems, defaults);

  return {
    defaults,
    finalOutfit,
    finalOutfitDescription: buildFinalOutfitDescription(finalOutfit),
    prompt: buildGenerationPrompt(finalOutfit, userItems, options),
    userItems,
  };
}
