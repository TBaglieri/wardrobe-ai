import { NextResponse } from "next/server";
import {
  createCompositeReferenceImage,
  normalizeImageToPng,
} from "@/lib/tripo-composite";
import {
  IMAGES_PER_REQUEST,
  MAX_CREDITS_PER_IMAGE,
  resolve2DAspectRatio,
  resolveTripo2DModel,
  type ResolvedTripo2DModel,
} from "@/lib/tripo-2d-config";
import {
  getTripoApiKey,
  logTripoConfigPresence,
  TRIPO_KEY_SETUP_HINT,
} from "@/lib/tripo-client";

export const runtime = "nodejs";
export const maxDuration = 180;

type ClothingItem = {
  id: string;
  name: string;
  category: string;
  imageUrl?: string;
  storagePath?: string;
};

type BodyProfile = {
  age?: string;
  bodyType?: string;
  gender?: string;
  ethnicity?: string;
  height?: string;
  weight?: string;
  bodyNotes?: string;
  clothingNotes?: string;
  hairColor?: string;
  hairStyle?: string;
  modelSource?: string;
  skinTone?: string;
  styleAesthetic?: string;
  // Pre-formatted, consolidated identity string built by the client from the
  // saved profile + model preferences (height as 5'11", ethnicity-derived skin
  // tone, etc.). When present it is used as the authoritative identity line.
  identitySummary?: string;
};

type TryOnRequestBody = {
  modelImageUrl?: string;
  outfit?: Record<string, ClothingItem>;
  bodyProfile?: BodyProfile;
};

type TripoFileReference = {
  file_token: string;
  type: string;
};

type TripoTaskData = {
  consumed_credit?: number;
  consumed_credits?: number;
  create_time?: number;
  error_code?: number;
  input?: Record<string, unknown>;
  output?: {
    generated_image?: string;
    rendered_image?: string;
  };
  progress?: number;
  queuing_num?: number;
  running_left_time?: number;
  status?: string;
  task_id?: string;
  type?: string;
};

type TripoResponse<T> = {
  code?: number;
  data?: T;
  message?: string;
  suggestion?: string;
};

const TRIPO_BASE_URL = "https://api.tripo3d.ai/v2/openapi";
const categoryOrder = ["Top", "Bottom", "Layer", "Shoes", "Accessories"];
const terminalStatuses = new Set([
  "success",
  "succeeded",
  "completed",
  "failed",
  "banned",
  "expired",
  "cancelled",
  "canceled",
  "unknown",
]);

// The model selection, per-image credit costs, reference-file caps, and
// OpenAI-backed warnings now live in lib/tripo-2d-config.ts (single source of
// truth, easy to edit). IMPORTANT: gpt_4o / gpt_image_* are OpenAI-backed
// (gpt-image-1) and bill against an OpenAI backend, NOT your Tripo wallet — the
// config rejects them so they can never become the default.
const DEFAULT_IMAGE_MODEL = "gemini_2.5_flash_image_preview";

const pollIntervalMs = 2500;
const pollTimeoutMs = 170 * 1000;
// Tripo rejects over-long prompts (code 1004). 1024 is the known-safe ceiling
// for the main prompt; the negative prompt has a much stricter 255-char cap.
const maxTripoPromptChars = 1024;
const maxTripoNegativePromptChars = 255;

class TripoApiError extends Error {
  body: unknown;
  status: number;
  traceId: string;
  reason: string;

  constructor(status: number, statusText: string, body: unknown, traceId: string) {
    const normalized = normalizeTripoError(body) || statusText;
    super(`Tripo returned ${status}: ${normalized}${traceId ? ` (trace ${traceId})` : ""}`);
    this.name = "TripoApiError";
    this.body = body;
    this.status = status;
    this.traceId = traceId;
    this.reason = classifyTripoFailure(status, normalized);
  }
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function normalizeTripoError(body: unknown) {
  if (typeof body === "string") return body;
  if (!body || typeof body !== "object") return "";

  const record = body as Record<string, unknown>;
  const parts = [
    typeof record.code === "number" ? `code ${record.code}` : "",
    typeof record.message === "string" ? record.message : "",
    typeof record.suggestion === "string" ? record.suggestion : "",
  ].filter(Boolean);

  return parts.length ? parts.join(": ") : JSON.stringify(record);
}

// Turns a raw provider failure into an actionable, human-readable reason so the
// app surfaces the real cause instead of a generic 500.
function classifyTripoFailure(status: number, message: string) {
  const lower = message.toLowerCase();

  if (
    lower.includes("billing hard limit") ||
    lower.includes("billing_hard_limit") ||
    lower.includes("hard limit has been reached")
  ) {
    return "openai_backend_billing_limit";
  }
  if (lower.includes("insufficient") && lower.includes("credit")) {
    return "tripo_insufficient_credits";
  }
  if (status === 401 || status === 403 || lower.includes("unauthorized") || lower.includes("api key")) {
    return "auth";
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("too many")) {
    return "rate_limit";
  }
  return "provider_error";
}

function describeReason(reason: string, model: string) {
  switch (reason) {
    case "openai_backend_billing_limit":
      return `The "${model}" image model is OpenAI-backed (gpt-image-1) and its OpenAI billing hard limit was hit. This is NOT your Tripo credit balance. Set TRIPO_IMAGE_MODEL to a Tripo-native model such as "${DEFAULT_IMAGE_MODEL}" or "flux.1_kontext_pro", then restart the dev server.`;
    case "tripo_insufficient_credits":
      return "Your Tripo API credit balance is exhausted. Top up API credits at platform.tripo3d.ai (API credits are separate from website credits).";
    case "auth":
      return "Tripo rejected the API key. Confirm TRIPO_SECRET_KEY is the OpenAPI key (starts with tsk_) for the correct workspace.";
    case "rate_limit":
      return "Tripo rate limit / concurrent task limit reached. Wait a moment and retry.";
    default:
      return "";
  }
}

function safeText(value: unknown, fallback = "", limit = 120) {
  if (typeof value !== "string") return fallback;
  return value
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit) || fallback;
}

function trimPromptForTripo(prompt: string) {
  return prompt
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxTripoPromptChars);
}

function getSelectedGarments(outfit?: Record<string, ClothingItem>) {
  return Object.values(outfit || {})
    .filter((item) => item?.name || item?.imageUrl)
    .sort((a, b) => {
      const aIndex = categoryOrder.indexOf(a.category);
      const bIndex = categoryOrder.indexOf(b.category);

      return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
    })
    .slice(0, 5);
}

function buildModelPreferenceDescription(bodyProfile: BodyProfile = {}) {
  // Prefer the consolidated identity the client already formatted (height as
  // 5'11", ethnicity-derived skin tone, hair, build). This is the authoritative
  // "match this exact person" line and avoids ambiguous raw values (e.g. "66").
  const summary = safeText(bodyProfile.identitySummary, "", 320);
  if (summary) return summary;

  const preferences = [
    safeText(bodyProfile.age, "", 40) && `age: ${safeText(bodyProfile.age, "", 40)}`,
    safeText(bodyProfile.gender, "", 40) && `gender/presentation: ${safeText(bodyProfile.gender, "", 40)}`,
    safeText(bodyProfile.ethnicity, "", 60) && `ethnicity/appearance: ${safeText(bodyProfile.ethnicity, "", 60)}`,
    safeText(bodyProfile.height, "", 40) && `height: ${safeText(bodyProfile.height, "", 40)}`,
    safeText(bodyProfile.weight, "", 40) && `weight/proportion: ${safeText(bodyProfile.weight, "", 40)}`,
    safeText(bodyProfile.skinTone, "", 80) && `skin tone: ${safeText(bodyProfile.skinTone, "", 80)}`,
    safeText(bodyProfile.bodyType, "", 80) && `body type/build: ${safeText(bodyProfile.bodyType, "", 80)}`,
    safeText(bodyProfile.hairColor, "", 60) && `hair color: ${safeText(bodyProfile.hairColor, "", 60)}`,
    safeText(bodyProfile.hairStyle, "", 80) && `hair style: ${safeText(bodyProfile.hairStyle, "", 80)}`,
  ].filter(Boolean);

  // Only user-provided preferences are included; otherwise the neutral default.
  return preferences.length
    ? preferences.join("; ")
    : "adult fashion model with neutral appearance";
}

type ImageReferencePlan = {
  // 1-based image index -> description used for the image[n] prompt syntax
  description: string;
}[];

// Canonical categories named in the prompt, in head-to-toe order.
const SUMMARY_CATEGORIES = ["Top", "Bottom", "Shoes", "Layer", "Accessories"] as const;
const MISSING_CATEGORY_NOTE: Record<string, string> = {
  Top: "default neutral top",
  Bottom: "default neutral bottoms",
  Shoes: "default white sneakers",
  Layer: "none",
  Accessories: "none",
};

function normalizeSummaryCategory(category: string): (typeof SUMMARY_CATEGORIES)[number] | null {
  const v = category.toLowerCase();
  if (v.includes("access")) return "Accessories";
  if (v.includes("layer") || v.includes("jacket") || v.includes("coat") || v.includes("outerwear") || v.includes("hoodie")) return "Layer";
  if (v.includes("shoe") || v.includes("sneaker") || v.includes("boot")) return "Shoes";
  if (v.includes("bottom") || v.includes("pant") || v.includes("jean") || v.includes("trouser") || v.includes("short") || v.includes("skirt")) return "Bottom";
  if (v.includes("top") || v.includes("shirt") || v.includes("tee")) return "Top";
  return null;
}

/**
 * Builds the per-category reference summary so the prompt explicitly tells Tripo
 * which uploaded image belongs to which category, and what to do for missing
 * categories (default logic only for the missing pieces).
 * e.g. "Top reference: uploaded cream t-shirt. Bottom reference: uploaded blue
 * jeans. Shoes reference: uploaded white sneakers. Layer reference: none, use no
 * jacket unless style notes require it. Accessories reference: none, keep
 * accessories minimal."
 */
// Per-category negative constraints so a selected reference can't be silently
// swapped (e.g. uploaded red shorts replaced with denim, or the whistle dropped).
// Terse, high-signal negatives for the categories the model most often gets
// wrong (kept short to fit Tripo's prompt-length limit). A global "reproduce
// exactly, no substitution" rule in the prompt covers every other category.
const CATEGORY_NEGATIVE: Record<string, string> = {
  Top: "keep its color and any logo/text",
  Bottom: "keep its color; NOT denim, jeans, pants, or a skirt",
  Accessories: "must be clearly visible, never omit",
};

function buildCategoryReferenceSummary(garments: ClothingItem[]) {
  const byCategory = new Map<string, ClothingItem>();
  for (const garment of garments) {
    const category = normalizeSummaryCategory(garment.category);
    if (category && !byCategory.has(category)) byCategory.set(category, garment);
  }

  return SUMMARY_CATEGORIES.map((category) => {
    const item = byCategory.get(category);
    if (item && (item.imageUrl || item.name)) {
      const name = safeText(item.name, "selected item", 60);
      const neg = CATEGORY_NEGATIVE[category];
      return neg
        ? `${category} REQUIRED: "${name}" (${neg})`
        : `${category} REQUIRED: "${name}"`;
    }
    return `${category}: ${MISSING_CATEGORY_NOTE[category]}`;
  }).join(". ");
}

function buildStyleNotes(bodyProfile: BodyProfile = {}) {
  return [bodyProfile.clothingNotes, bodyProfile.styleAesthetic]
    .map((value) => safeText(value, "", 180))
    .filter(Boolean)
    .join("; ");
}

function buildTripo2DPrompt(
  bodyProfile: BodyProfile = {},
  garments: ClothingItem[],
  aspectRatio: string,
  mode: string
) {
  const modelPreferences = buildModelPreferenceDescription(bodyProfile);
  const styleNotes = buildStyleNotes(bodyProfile);
  const categorySummary = buildCategoryReferenceSummary(garments);
  const boardNote =
    mode === "composite"
      ? "The reference image is a labeled board with one panel per required garment; dress the model in ALL panels and do not copy the board layout. "
      : "";

  // Mandatory-constraint prompt, kept under Tripo's ~1024-char prompt limit (a
  // longer prompt is rejected with code 1004). Identity + the REQUIRED outfit
  // lead so they survive truncation; the uploaded references are constraints,
  // NOT inspiration, so the bottom can't become denim and the accessory can't
  // be dropped. A global "reproduce exactly" rule covers every category; the
  // per-item negatives target the highest-risk swaps (bottom, accessories).
  return trimPromptForTripo(
    `Photorealistic full-body ecommerce fashion photo of ONE real person. ` +
      `Uploaded clothing references are MANDATORY — reproduce each exactly; no substitution, recolor, or omission. ` +
      `Model (match exactly; keep gender, skin tone, hair, build, height): ${modelPreferences}. ` +
      `Required outfit: ${categorySummary}. ` +
      boardNote +
      `Style notes (secondary; do not override the references): ${styleNotes || "none"}. ` +
      `${aspectRatio} vertical; full body head-to-toe including shoes and feet; front-facing neutral studio pose; clean light-gray studio background. ` +
      `Avoid: denim unless the uploaded bottom is denim, recoloring garments, hidden or omitted accessories, swapping categories, changing the person, cropped feet.`
  );
}

function buildNegativePrompt() {
  // Tripo caps the negative prompt at 255 chars. Build from a priority-ordered
  // list (most important first) and stop before exceeding the cap, so it can
  // never be silently rejected with code 1004 even if terms are added later.
  const terms = [
    "cropped body",
    "hidden feet",
    "hidden hands",
    "cropped shoes",
    "missing feet",
    "missing hands",
    "dramatic pose",
    "busy background",
    "harsh shadows",
    "distorted anatomy",
    "extra limbs",
    "product-only image",
    "flat lay",
    "mannequin-only image",
    "text",
    "watermark",
  ];
  let out = "";
  for (const term of terms) {
    const next = out ? `${out}, ${term}` : term;
    if (next.length > maxTripoNegativePromptChars) break;
    out = next;
  }
  return out;
}

function validateTripoConfig() {
  // Standardized key resolution: TRIPO_SECRET_KEY (preferred), TRIPO_API_KEY
  // (legacy alias) — see lib/tripo-client.ts.
  const apiKey = getTripoApiKey();
  logTripoConfigPresence("2D config check");
  // Explicit, credit-capped model selection (see lib/tripo-2d-config.ts).
  const selected = resolveTripo2DModel();
  const aspectRatio = resolve2DAspectRatio();

  // Safe, secret-free log of exactly which 2D model the app will use.
  logTripoDebug("config", {
    baseUrl: TRIPO_BASE_URL,
    hasTripoKey: Boolean(apiKey),
    keyLooksLikeTripo: Boolean(apiKey?.startsWith("tsk_")),
    keyFingerprint: apiKey ? `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}` : null,
    keyLength: apiKey?.length || 0,
    modelLabel: selected.label,
    providerModelId: selected.providerModelId,
    estimatedCreditsPerImage: selected.estimatedCreditsPerImage,
    creditLimit: MAX_CREDITS_PER_IMAGE,
    modelSource: selected.source,
    maxReferenceFiles: selected.maxReferenceFiles,
    aspectRatio,
    imagesPerRequest: IMAGES_PER_REQUEST,
    openAiBacked: selected.openAiBacked,
    useComposite: process.env.TRIPO_USE_COMPOSITE === "1",
  });

  if (!apiKey || apiKey.includes("your_tripo") || apiKey.includes("your_secret")) {
    throw new Error(`Tripo API key not detected. ${TRIPO_KEY_SETUP_HINT}`);
  }

  if (!apiKey.startsWith("tsk_")) {
    logTripoDebug("config warning", {
      warning: "TRIPO_API_KEY does not start with tsk_. Confirm it is the OpenAPI key.",
    });
  }

  // If an env override was requested but rejected (too expensive / unknown /
  // OpenAI-backed), make that loud — we silently fell back to the safe default.
  const requested = process.env.TRIPO_IMAGE_MODEL?.trim();
  if (requested && requested !== selected.providerModelId && requested !== selected.source) {
    logTripoDebug("config warning", {
      warning: `Requested TRIPO_IMAGE_MODEL="${requested}" was not used (over the ${MAX_CREDITS_PER_IMAGE}-credit limit, unknown, or OpenAI-backed). Falling back to "${selected.providerModelId}" (~${selected.estimatedCreditsPerImage} credits/image).`,
    });
  }

  return { apiKey, selected, aspectRatio };
}

async function getImageBuffer(imageUrl: string, label: string) {
  if (imageUrl.startsWith("data:")) {
    const match = imageUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);

    if (!match) {
      throw new Error(`${label} is not a valid base64 image.`);
    }

    return Buffer.from(match[2], "base64");
  }

  const response = await fetch(imageUrl);

  if (!response.ok) {
    throw new Error(`Could not fetch ${label}: ${response.status} ${response.statusText}`);
  }

  const mimeType = response.headers.get("content-type") || "image/png";

  if (!mimeType.startsWith("image/")) {
    throw new Error(`${label} did not resolve to an image.`);
  }

  return Buffer.from(await response.arrayBuffer());
}

async function tripoFetch<T>(
  path: string,
  apiKey: string,
  init: RequestInit = {},
  logPayload?: unknown
) {
  const url = `${TRIPO_BASE_URL}${path}`;
  logTripoDebug("request", {
    method: init.method || "GET",
    payload: logPayload || null,
    url,
  });

  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
  });
  const traceId = response.headers.get("X-Tripo-Trace-ID") || "";
  const text = await response.text();
  let body: unknown = text;

  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = text;
  }

  logTripoDebug("response", {
    body: response.ok ? "ok" : body,
    status: response.status,
    traceId,
    url,
  });

  if (!response.ok) {
    throw new TripoApiError(response.status, response.statusText, body, traceId);
  }

  return body as T;
}

async function uploadPngToTripo(apiKey: string, png: Buffer, label: string) {
  const formData = new FormData();
  const fileName = `${safeText(label, "reference", 32).replace(/[^a-z0-9-]/gi, "-")}.png`;

  formData.append("file", new Blob([new Uint8Array(png)], { type: "image/png" }), fileName);

  const body = await tripoFetch<TripoResponse<{ image_token?: string; file_token?: string }>>(
    "/upload",
    apiKey,
    { body: formData, method: "POST" },
    { fileName, mimeType: "image/png" }
  );
  const token = body.data?.image_token || body.data?.file_token;

  if (!token) {
    throw new Error(`Tripo upload did not return an image token for ${label}.`);
  }

  return { file_token: token, type: "png" } as TripoFileReference;
}

async function createTripoTask(apiKey: string, payload: Record<string, unknown>) {
  const body = await tripoFetch<TripoResponse<{ task_id?: string }>>(
    "/task",
    apiKey,
    {
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    },
    { ...payload, files: Array.isArray(payload.files) ? `[${(payload.files as unknown[]).length} files]` : undefined }
  );

  if (body.code !== 0 || !body.data?.task_id) {
    throw new Error(normalizeTripoError(body) || "Tripo did not return a task id.");
  }

  logTripoDebug("task created", { taskId: body.data.task_id, type: payload.type });

  return body.data.task_id;
}

async function getTripoTask(apiKey: string, taskId: string) {
  const body = await tripoFetch<TripoResponse<TripoTaskData>>(
    `/task/${taskId}`,
    apiKey,
    { headers: { "Content-Type": "application/json" }, method: "GET" }
  );

  if (body.code !== 0 || !body.data) {
    throw new Error(normalizeTripoError(body) || `Could not read Tripo task ${taskId}.`);
  }

  logTripoDebug("task status", {
    consumedCredit: body.data.consumed_credit || body.data.consumed_credits || null,
    outputKeys: body.data.output ? Object.keys(body.data.output) : [],
    progress: body.data.progress,
    status: body.data.status,
    taskId,
  });

  return body.data;
}

function getGeneratedImageUrl(task: TripoTaskData) {
  return task.output?.generated_image || task.output?.rendered_image || "";
}

async function pollTripoTask(apiKey: string, taskId: string) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < pollTimeoutMs) {
    const task = await getTripoTask(apiKey, taskId);
    const status = (task.status || "unknown").toLowerCase();
    const outputUrl = getGeneratedImageUrl(task);

    if (outputUrl && ["success", "succeeded", "completed"].includes(status)) return task;
    if (outputUrl && (task.progress || 0) >= 100) return task;

    if (terminalStatuses.has(status)) {
      throw new Error(`Tripo task ${status}${task.error_code ? ` with code ${task.error_code}` : ""}.`);
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error("Tripo 2D generation is taking longer than expected. Please try again.");
}

async function downloadImageAsDataUrl(imageUrl: string) {
  const response = await fetch(imageUrl);

  if (!response.ok) return imageUrl;

  const mimeType = response.headers.get("content-type") || "image/png";
  const bytes = Buffer.from(await response.arrayBuffer());

  return `data:${mimeType};base64,${bytes.toString("base64")}`;
}

function logTripoDebug(label: string, data: Record<string, unknown>) {
  console.log(`[Tripo] ${label} ${JSON.stringify(data)}`);
}

/**
 * Decides how to send the selected garment references to Tripo:
 *  - If the model accepts >= number of garments, send them individually
 *    (highest fidelity, image[n] mapped to each category).
 *  - If there are more garments than the model's cap (or TRIPO_USE_COMPOSITE=1),
 *    build a single labeled composite reference sheet so every category still
 *    influences the look while staying within the model's file limit.
 *
 * NOTE: we intentionally do NOT send the default Sketchfab mannequin thumbnail
 * as a reference. Feeding a 3D mannequin render to the image model biased the
 * output toward a plasticky/mannequin look and hurt photorealism. The body now
 * comes entirely from the text "Model preferences", which produces real-life
 * fashion-photography results — and only real garment uploads are sent.
 */
async function buildReferenceUploads(
  apiKey: string,
  maxFiles: number,
  garments: ClothingItem[]
) {
  const forceComposite = process.env.TRIPO_USE_COMPOSITE === "1";

  // Gather raw buffers (normalized to PNG) for every selected garment.
  const garmentRefs: { label: string; category: string; buffer: Buffer }[] = [];
  for (const garment of garments) {
    if (!garment.imageUrl) continue;
    // Never send a browser blob: URL to Tripo — getImageBuffer resolves data:
    // URLs and http(s) URLs into real bytes that we re-upload to Tripo.
    if (garment.imageUrl.startsWith("blob:")) {
      logTripoDebug("skipping blob url reference", { category: garment.category });
      continue;
    }
    const raw = await getImageBuffer(garment.imageUrl, `${garment.category}-${garment.name}`);
    garmentRefs.push({
      label: `${garment.category}: ${safeText(garment.name, "item", 40)}`,
      category: garment.category,
      buffer: await normalizeImageToPng(raw),
    });
  }

  // Text-only model (or no garments): nothing to upload.
  if (maxFiles === 0 || garmentRefs.length === 0) {
    return { files: [] as TripoFileReference[], referencePlan: [] as ImageReferencePlan, mode: "text_only" };
  }

  const useComposite = forceComposite || garmentRefs.length > maxFiles;

  const files: TripoFileReference[] = [];
  const referencePlan: ImageReferencePlan = [];

  if (useComposite) {
    try {
      const composite = await createCompositeReferenceImage(
        garmentRefs.map((g) => ({
          label: `${g.category.toUpperCase()} REQUIRED`,
          buffer: g.buffer,
        }))
      );
      files.push(await uploadPngToTripo(apiKey, composite, "outfit-reference-sheet"));
      referencePlan.push({
        description: `a single labeled reference board; each labeled panel is a SEPARATE required garment by category (${garmentRefs
          .map((g) => g.category)
          .join(", ")}). Do NOT copy the board layout — dress one realistic model in ALL of these required garments together, matching each panel's exact color, silhouette, and fabric`,
      });
      return { files, referencePlan, mode: "composite" };
    } catch (error) {
      // If compositing fails, degrade to the first N individual garments that
      // still fit within the model's file cap rather than failing the request.
      logTripoDebug("composite failed, using individual uploads", {
        error: getErrorMessage(error),
      });
    }
  }

  const remainingSlots = Math.max(0, maxFiles - files.length);
  for (const garment of garmentRefs.slice(0, remainingSlots)) {
    files.push(await uploadPngToTripo(apiKey, garment.buffer, garment.label));
    referencePlan.push({ description: garment.label });
  }

  return { files, referencePlan, mode: useComposite ? "individual_fallback" : "individual" };
}

async function generate2DWithTripo(
  apiKey: string,
  selected: ResolvedTripo2DModel,
  aspectRatio: string,
  outfit: Record<string, ClothingItem> | undefined,
  bodyProfile: BodyProfile
) {
  const garments = getSelectedGarments(outfit);
  const { files, mode } = await buildReferenceUploads(
    apiKey,
    selected.maxReferenceFiles,
    garments
  );

  const prompt = buildTripo2DPrompt(bodyProfile, garments, aspectRatio, mode);
  const styleNotes = buildStyleNotes(bodyProfile);
  const modelPreferencesProvided =
    buildModelPreferenceDescription(bodyProfile) !== "adult fashion model with neutral appearance";
  const basePayload: Record<string, unknown> = {
    type: "generate_image",
    model_version: selected.providerModelId,
    prompt,
    negative_prompt: buildNegativePrompt(),
    // Exactly one image per request (see lib/tripo-2d-config.ts).
    num_images: IMAGES_PER_REQUEST,
  };

  if (files.length > 0) basePayload.files = files;

  // Comprehensive, secret-free generation log.
  logTripoDebug("generation plan", {
    modelLabel: selected.label,
    providerModelId: selected.providerModelId,
    estimatedCreditsPerImage: selected.estimatedCreditsPerImage,
    endpoint: `${TRIPO_BASE_URL}/task`,
    aspectRatio,
    imagesPerRequest: IMAGES_PER_REQUEST,
    referenceMode: mode,
    multiImageOrComposite: mode === "composite" ? "composite" : "multi-image",
    fileCount: files.length,
    garmentCount: garments.length,
    selectedCategories: garments.map((g) => g.category),
    garmentFiles: garments.map((g) => ({ category: g.category, name: g.name, hasImage: Boolean(g.imageUrl) })),
    styleNotesLength: styleNotes.length,
    modelPreferencesProvided,
    prompt,
  });

  // Send aspect_ratio, but never let an unsupported optional field break the
  // generation: if Tripo rejects the request (4xx) we retry once without it.
  let taskId: string;
  try {
    taskId = await createTripoTask(apiKey, { ...basePayload, aspect_ratio: aspectRatio });
  } catch (error) {
    const status = error instanceof TripoApiError ? error.status : 0;
    if (status >= 400 && status < 500) {
      logTripoDebug("aspect_ratio rejected, retrying without it", {
        status,
        message: getErrorMessage(error),
      });
      taskId = await createTripoTask(apiKey, basePayload);
    } else {
      throw error;
    }
  }

  const task = await pollTripoTask(apiKey, taskId);
  const providerImageUrl = getGeneratedImageUrl(task);

  if (!providerImageUrl) {
    throw new Error("Tripo completed the 2D task but did not return a generated image URL.");
  }

  logTripoDebug("generation complete", {
    taskId,
    consumedCredit: task.consumed_credit || task.consumed_credits || null,
    estimatedCreditsPerImage: selected.estimatedCreditsPerImage,
    providerImageUrl,
  });

  return {
    generatedImageUrl: await downloadImageAsDataUrl(providerImageUrl),
    prompt,
    providerImageUrl,
    referenceMode: mode,
    taskId,
  };
}

export async function POST(request: Request) {
  // Resolve up-front so error responses can still name the model safely.
  let model = resolveTripo2DModel().providerModelId;

  try {
    const config = validateTripoConfig();
    model = config.selected.providerModelId;
    const body = (await request.json()) as TryOnRequestBody;
    // body.modelImageUrl (the Sketchfab mannequin) is intentionally ignored for
    // 2D realism — only real garment uploads are used as references.
    const result = await generate2DWithTripo(
      config.apiKey,
      config.selected,
      config.aspectRatio,
      body.outfit || {},
      body.bodyProfile || {}
    );

    return NextResponse.json({
      success: true,
      generatedImageUrl: result.generatedImageUrl,
      // The exact prompt used, so the client can attach it to the look and carry
      // it into the 3D job metadata.
      prompt: result.prompt,
      message: `Generated a Tripo 2D outfit preview using task ${result.taskId}.`,
      provider: "tripo",
      model,
      modelLabel: config.selected.label,
      estimatedCreditsPerImage: config.selected.estimatedCreditsPerImage,
      aspectRatio: config.aspectRatio,
      imagesPerRequest: IMAGES_PER_REQUEST,
      referenceMode: result.referenceMode,
      providerImageUrl: result.providerImageUrl,
      taskId: result.taskId,
    });
  } catch (error) {
    const message = getErrorMessage(error);
    const reason = error instanceof TripoApiError ? error.reason : "error";
    const status = error instanceof TripoApiError ? error.status : 500;
    const hint = describeReason(reason, model);

    // Detailed server log (never sent to the client) with the real failure body.
    console.error("[Tripo] 2D try-on route error", {
      reason,
      status,
      model,
      message,
      body: error instanceof TripoApiError ? error.body : undefined,
    });

    const httpStatus = reason === "openai_backend_billing_limit" || reason === "tripo_insufficient_credits" ? 402 : status >= 400 && status < 600 ? status : 500;

    return NextResponse.json(
      {
        success: false,
        provider: "tripo",
        model,
        reason,
        message: hint
          ? `Tripo 2D try-on failed: ${message} — ${hint}`
          : `Tripo 2D try-on failed: ${message}`,
      },
      { status: httpStatus }
    );
  }
}
