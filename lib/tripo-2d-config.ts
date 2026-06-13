/**
 * Explicit, editable Tripo 2D model + aspect-ratio configuration.
 *
 * WHY THIS FILE EXISTS
 * The app must always generate the most realistic full-body 2D fashion image it
 * can for <= 10 Tripo credits per image, at a 3:4 aspect ratio, and never
 * silently fall back to an expensive "Pro" model. All of those decisions live
 * here so they are easy to audit and edit in one place.
 *
 * ABOUT THE CREDIT NUMBERS
 * Tripo's docs site is a JS app and its exact per-image credit costs are not
 * machine-readable, so the values below are ESTIMATES based on Tripo's published
 * image-generation pricing (and the well-known underlying model prices). Verify
 * against your own workspace at https://platform.tripo3d.ai/docs/billing and
 * edit freely — nothing else in the code hardcodes these numbers.
 *
 * HARD RULE: the default model's estimatedCreditsPerImage MUST be <= 10.
 */

export const MAX_CREDITS_PER_IMAGE = 10;

export type AspectRatio = "3:4" | "9:16" | "1:1" | "4:3" | "16:9";

/**
 * Aspect-ratio priority for this app:
 *   1. 3:4   — DEFAULT for the main full-body 2D fashion generation. Gives a
 *              standing person enough vertical room to be visible head-to-toe
 *              and makes clean source material for 3D conversion.
 *   2. 9:16  — optional social/TikTok export (not the default).
 *   3. 1:1   — thumbnails, gallery cards, and share-preview images ONLY.
 *   4. 4:3 / 16:9 — avoid for full-body (too wide; crops or shrinks the model).
 */
export const DEFAULT_2D_ASPECT_RATIO: AspectRatio = "3:4";
export const THUMBNAIL_ASPECT_RATIO: AspectRatio = "1:1";

/** Exactly one image per request — never generate (or bill for) extras. */
export const IMAGES_PER_REQUEST = 1;

export type Tripo2DModel = {
  /** Human label shown in logs / config. */
  label: string;
  /** Tripo `model_version` value sent to the API. */
  providerModelId: string;
  /** Estimated credits per generated image (see file header — verify + edit). */
  estimatedCreditsPerImage: number;
  /** Aspect ratio used for the main generation. */
  aspectRatio: AspectRatio;
  /** Max reference images this model accepts before we must composite. */
  maxReferenceFiles: number;
  /** What this model is for. */
  purpose: string;
};

export const TRIPO_2D_MODELS = {
  // ── DEFAULT ───────────────────────────────────────────────────────────────
  // "Nano Banana" = Google Gemini 2.5 Flash Image, exposed by Tripo as
  // `gemini_2.5_flash_image_preview`. Best realism-per-credit under the limit
  // (~3 credits/image), Tripo-native billing (NOT OpenAI-backed, so it won't hit
  // OpenAI "billing hard limit" errors), supports text + up to ~10 reference
  // images — ideal for sending every selected garment category individually.
  standard: {
    label: "Best under 10 credits (Nano Banana / Gemini 2.5 Flash Image)",
    providerModelId: "gemini_2.5_flash_image_preview",
    estimatedCreditsPerImage: 3,
    aspectRatio: DEFAULT_2D_ASPECT_RATIO,
    maxReferenceFiles: 10,
    purpose:
      "realistic full-body 2D outfit preview optimized for 3D conversion",
  },

  // ── OPTIONAL ALTERNATIVE (still <= 10 credits) ─────────────────────────────
  // Flux Kontext Pro (~4 credits/image) is a strong photorealistic editor, but
  // it caps reference images at 4 — beyond that we build a composite reference
  // sheet automatically. Switch to this with TRIPO_IMAGE_MODEL=flux.1_kontext_pro
  // (or the key "fluxKontext") if Gemini realism ever regresses for you.
  fluxKontext: {
    label: "Flux Kontext Pro (alternative, <=10 credits)",
    providerModelId: "flux.1_kontext_pro",
    estimatedCreditsPerImage: 4,
    aspectRatio: DEFAULT_2D_ASPECT_RATIO,
    maxReferenceFiles: 4,
    purpose:
      "alternative realistic full-body 2D preview when Gemini is unavailable",
  },
} as const satisfies Record<string, Tripo2DModel>;

export type Tripo2DModelKey = keyof typeof TRIPO_2D_MODELS;
export const DEFAULT_TRIPO_2D_MODEL_KEY: Tripo2DModelKey = "standard";

/**
 * Estimated credits-per-image for models that are NOT app defaults but might be
 * supplied via TRIPO_IMAGE_MODEL. Used purely to ENFORCE the 10-credit cap so we
 * never silently bill for an expensive Pro model. Numbers are estimates — verify.
 */
export const KNOWN_MODEL_CREDITS: Record<string, number> = {
  "gemini_2.5_flash_image_preview": 3, // Nano Banana ("Fast & Consistent")
  "flux.1_kontext_pro": 4,
  "flux.1_dev": 2,
  "gemini_3.1_flash_image_preview": 6, // Nano Banana 2 ("Creative & Balanced") — estimate
  // Over the limit — must never be used as the default:
  "gemini_3_pro_image_preview": 24, // Nano Banana Pro
  "gpt_image_1.5": 20, // OpenAI-backed
  gpt_image_2: 24, // OpenAI-backed
  gpt_4o: 20, // OpenAI-backed
  midjourney: 15,
};

// ── Single-image task models (Ghost Mannequin, AI model casting previews) ────
// These features run one Tripo `generate_image` task per click. Default is
// Nano Banana 2 (Gemini 3.1 Flash Image): the newest Tripo-native image model
// under the 10-credit cap, with the strongest instruction-following for
// image-to-image garment edits and the Gemini family's identity consistency
// for casting portraits. NEVER falls back to an OpenAI-backed model — those
// bill against OpenAI and die on its "billing hard limit".
export const DEFAULT_TRIPO_TASK_IMAGE_MODEL = "gemini_3.1_flash_image_preview";

const OPENAI_BACKED_MODELS = new Set(["gpt_4o", "gpt_image_1.5", "gpt_image_2"]);

export type ResolvedTaskImageModel = {
  providerModelId: string;
  estimatedCreditsPerImage: number;
  source: "default" | "env";
};

/**
 * Resolve the model for a single-image Tripo task from an optional env
 * override (e.g. TRIPO_GHOST_IMAGE_MODEL / TRIPO_MODEL_IMAGE_MODEL). Unknown,
 * over-cap, or OpenAI-backed overrides are rejected in favor of the default —
 * the same hard rules as the main 2D config.
 */
export function resolveTripoTaskImageModel(
  envValue: string | undefined
): ResolvedTaskImageModel {
  const fallback: ResolvedTaskImageModel = {
    providerModelId: DEFAULT_TRIPO_TASK_IMAGE_MODEL,
    estimatedCreditsPerImage: KNOWN_MODEL_CREDITS[DEFAULT_TRIPO_TASK_IMAGE_MODEL] ?? 6,
    source: "default",
  };
  const requested = envValue?.trim();
  if (!requested || requested === DEFAULT_TRIPO_TASK_IMAGE_MODEL) return fallback;
  const credits = KNOWN_MODEL_CREDITS[requested];
  if (
    credits === undefined ||
    credits > MAX_CREDITS_PER_IMAGE ||
    OPENAI_BACKED_MODELS.has(requested)
  ) {
    return fallback;
  }
  return { providerModelId: requested, estimatedCreditsPerImage: credits, source: "env" };
}

export type ResolvedTripo2DModel = Tripo2DModel & {
  /** Where the selection came from, for logging. */
  source: "default" | "env-key" | "env-id";
  /** Whether this model bills against an OpenAI backend (avoid). */
  openAiBacked: boolean;
};

const OPENAI_BACKED = new Set(["gpt_4o", "gpt_image_1.5", "gpt_image_2"]);

/**
 * Resolve which 2D model to use, enforcing the credit cap.
 *
 * Override precedence (all optional):
 *   1. TRIPO_IMAGE_MODEL = a config key ("standard" | "fluxKontext")
 *   2. TRIPO_IMAGE_MODEL = a raw Tripo provider model id
 *   3. otherwise the DEFAULT (Nano Banana)
 *
 * Any override whose estimated cost exceeds MAX_CREDITS_PER_IMAGE is rejected and
 * we fall back to the default — the caller should log the returned `source`.
 */
export function resolveTripo2DModel(
  envModel = process.env.TRIPO_IMAGE_MODEL?.trim()
): ResolvedTripo2DModel {
  const fallback: ResolvedTripo2DModel = {
    ...TRIPO_2D_MODELS[DEFAULT_TRIPO_2D_MODEL_KEY],
    source: "default",
    openAiBacked: false,
  };

  if (!envModel) return fallback;

  // (1) A known config key.
  if (envModel in TRIPO_2D_MODELS) {
    const model = TRIPO_2D_MODELS[envModel as Tripo2DModelKey];
    if (model.estimatedCreditsPerImage > MAX_CREDITS_PER_IMAGE) return fallback;
    return {
      ...model,
      source: "env-key",
      openAiBacked: OPENAI_BACKED.has(model.providerModelId),
    };
  }

  // (2) A raw provider model id. Enforce the cap using our known-credit table;
  // if we don't recognize it, assume it's over the limit and refuse (do not
  // silently use an unknown/possibly-expensive model).
  const estimatedCredits = KNOWN_MODEL_CREDITS[envModel];
  if (estimatedCredits === undefined || estimatedCredits > MAX_CREDITS_PER_IMAGE) {
    return fallback;
  }

  return {
    label: `Custom (${envModel})`,
    providerModelId: envModel,
    estimatedCreditsPerImage: estimatedCredits,
    aspectRatio: DEFAULT_2D_ASPECT_RATIO,
    maxReferenceFiles: KNOWN_MODEL_CREDITS[envModel] && envModel.startsWith("flux") ? 4 : 10,
    purpose: "custom realistic full-body 2D preview (env override)",
    source: "env-id",
    openAiBacked: OPENAI_BACKED.has(envModel),
  };
}

/** Optional env override for the main aspect ratio (kept 3:4 by default). */
export function resolve2DAspectRatio(
  envAspect = process.env.TRIPO_2D_ASPECT_RATIO?.trim() as AspectRatio | undefined
): AspectRatio {
  const allowed: AspectRatio[] = ["3:4", "9:16", "1:1", "4:3", "16:9"];
  if (envAspect && allowed.includes(envAspect)) return envAspect;
  return DEFAULT_2D_ASPECT_RATIO;
}
