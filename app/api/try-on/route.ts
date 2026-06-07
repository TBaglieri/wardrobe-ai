import { NextResponse } from "next/server";
import {
  createPiapiKlingTryOnTask,
  hasPiapiKey,
  logPiapiConfigPresence,
  PiapiError,
  pollPiapiTask,
} from "@/lib/piapi-client";
import { prepareTryOnImage, type PreparedTryOnImage } from "@/lib/tryon-prep";
import { isDurableStorageConfigured } from "@/lib/supabase-admin";

export const runtime = "nodejs";
// Create the PiAPI task + poll for the result. Kling try-on is usually well under
// a minute; on Vercel Hobby (60s cap) a very slow generation may need an async
// refactor (start + status poll, like 3D) or Vercel Pro. Poll budget is kept
// below the cap to leave room for image prep.
export const maxDuration = 60;

type ClothingItem = {
  id?: string;
  name?: string;
  category?: string;
  imageUrl?: string;
};

type RequestBody = {
  outfit?: Record<string, ClothingItem>;
  modelImageUrl?: string;
  bodyProfile?: { gender?: string; modelImageUrl?: string; clothingNotes?: string };
};

type TryOnCategory = "Top" | "Bottom" | "Shoes" | "Layer" | "Accessories" | "Other";

function categoryOf(item: ClothingItem): TryOnCategory {
  const v = (item.category || "").toLowerCase();
  if (v.includes("access")) return "Accessories";
  if (/(layer|jacket|coat|outerwear|hoodie)/.test(v)) return "Layer";
  if (/(shoe|sneaker|boot)/.test(v)) return "Shoes";
  if (/(bottom|pant|jean|trouser|short|skirt)/.test(v)) return "Bottom";
  if (/(top|shirt|tee)/.test(v)) return "Top";
  return "Other";
}

function pick(outfit: Record<string, ClothingItem>, want: TryOnCategory): ClothingItem | undefined {
  return Object.values(outfit).find((i) => i && categoryOf(i) === want && (i.imageUrl || i.name));
}

// Honest per-category support. Kling ai_try_on directly applies only upper_input
// (Top) + lower_input (Bottom). Shoes/Layer/Accessories have no Kling input field
// (and this endpoint has no prompt/style field), so they are "best_effort":
// preserved in metadata but NOT guaranteed in the output. We never claim more.
const ALL_TRYON_CATEGORIES = ["Top", "Bottom", "Shoes", "Layer", "Accessories"] as const;
type CategorySupport = "applied" | "best_effort" | "not_selected";

function buildCategorySupport(outfit: Record<string, ClothingItem>): Record<string, CategorySupport> {
  const present = new Set(Object.values(outfit).map((i) => categoryOf(i)));
  const support: Record<string, CategorySupport> = {};
  for (const c of ALL_TRYON_CATEGORIES) {
    support[c] = !present.has(c) ? "not_selected" : c === "Top" || c === "Bottom" ? "applied" : "best_effort";
  }
  return support;
}

function jsonError(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, provider: "kling-piapi", message, ...extra }, { status });
}

// A base model photo is REQUIRED by Kling try-on. Resolve from the request, then
// a gender-aware env default. (The app has no built-in model photo, so this must
// be configured for production try-on.)
function resolveModelImage(body: RequestBody): string {
  const explicit = (body.modelImageUrl || body.bodyProfile?.modelImageUrl || "").trim();
  if (explicit) return explicit;
  const g = (body.bodyProfile?.gender || "").toLowerCase();
  const female = g.startsWith("wom") || g.startsWith("fem");
  const byGender = female
    ? process.env.PIAPI_DEFAULT_MODEL_IMAGE_FEMALE
    : process.env.PIAPI_DEFAULT_MODEL_IMAGE_MALE;
  return (byGender || process.env.PIAPI_DEFAULT_MODEL_IMAGE_URL || "").trim();
}

export async function POST(request: Request) {
  try {
    logPiapiConfigPresence("2D try-on request");

    if (!hasPiapiKey()) {
      return jsonError(
        "2D virtual try-on provider is not configured. Add PIAPI_KEY to .env.local (or your Vercel env), then restart the dev server.",
        400,
        { needsApiKey: true }
      );
    }
    if (!isDurableStorageConfigured()) {
      return jsonError(
        "Virtual try-on requires hosted image URLs. Configure Supabase Storage (SUPABASE_SERVICE_ROLE_KEY) so uploads can be hosted before generation."
      );
    }

    const body = (await request.json()) as RequestBody;
    const outfit = body.outfit || {};
    const modelImageUrl = resolveModelImage(body);

    if (!modelImageUrl) {
      return jsonError(
        "2D virtual try-on needs a base model image. Set a profile model photo or PIAPI_DEFAULT_MODEL_IMAGE_URL (a full-body person photo)."
      );
    }

    const top = pick(outfit, "Top");
    const bottom = pick(outfit, "Bottom");
    const topUrl = top?.imageUrl?.trim();
    const bottomUrl = bottom?.imageUrl?.trim();

    if (!topUrl && !bottomUrl) {
      return jsonError(
        "Virtual try-on requires a model image, top image, and bottom image (at least a top or a bottom)."
      );
    }
    for (const [label, url] of [
      ["model", modelImageUrl],
      ["top", topUrl],
      ["bottom", bottomUrl],
    ] as const) {
      if (url && url.startsWith("blob:")) {
        return jsonError(
          `The ${label} image is a temporary blob URL. Re-upload it so it can be hosted for virtual try-on.`
        );
      }
    }

    // Non-guessable, per-request path segment for the (ephemeral, 1h-signed)
    // hosted input images.
    const owner = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

    // Upscale (short side >= 512) + host each required image, then send URLs.
    let model: PreparedTryOnImage;
    let upper: PreparedTryOnImage | null = null;
    let lower: PreparedTryOnImage | null = null;
    try {
      model = await prepareTryOnImage(modelImageUrl, "model", owner);
      if (topUrl) upper = await prepareTryOnImage(topUrl, "top", owner);
      if (bottomUrl) lower = await prepareTryOnImage(bottomUrl, "bottom", owner);
    } catch (prepError) {
      const msg = prepError instanceof Error ? prepError.message : "Could not prepare the try-on images.";
      return jsonError(
        /accessible|host|storage|optimized|blob|3 MB/i.test(msg)
          ? msg
          : `Virtual try-on image URL is not accessible. Make sure uploads are stored in Supabase Storage before generation. (${msg})`
      );
    }

    const input = {
      model_input: model.url,
      ...(upper ? { upper_input: upper.url } : {}),
      ...(lower ? { lower_input: lower.url } : {}),
    };

    if (process.env.NODE_ENV !== "production") {
      const dim = (p: PreparedTryOnImage | null) =>
        p
          ? `${p.originalWidth}x${p.originalHeight}->${p.processedWidth}x${p.processedHeight}${p.wasUpscaled ? " (upscaled)" : ""}`
          : "none";
      console.log("[piapi] 2D try-on plan", {
        provider: "kling-piapi",
        model_input_present: Boolean(input.model_input),
        upper_input_present: Boolean(input.upper_input),
        lower_input_present: Boolean(input.lower_input),
        selectedCategories: Object.values(outfit).map((i) => categoryOf(i)),
        dims: { model: dim(model), top: dim(upper), bottom: dim(lower) },
      });
    }

    const taskId = await createPiapiKlingTryOnTask(input);
    if (process.env.NODE_ENV !== "production") console.log("[piapi] task created", { taskId });

    // Keep the poll under the serverless cap (image prep already used some time).
    const { url } = await pollPiapiTask(taskId, { timeoutMs: 42000 });
    if (process.env.NODE_ENV !== "production") {
      console.log("[piapi] task complete", { taskId, hasUrl: Boolean(url) });
    }

    // Honesty: Kling ai_try_on only applies upper/lower. Shoes/layers/accessories
    // are NOT guaranteed in the output — say so rather than implying otherwise.
    const applied = [upper && "Top", lower && "Bottom"].filter(Boolean) as string[];
    const ignored = [
      ...new Set(
        Object.values(outfit)
          .map((i) => categoryOf(i))
          .filter((c) => c === "Shoes" || c === "Layer" || c === "Accessories")
      ),
    ];
    const note = ignored.length
      ? ` Note: ${ignored.join(", ")} are not applied by virtual try-on.`
      : "";

    return NextResponse.json({
      success: true,
      generatedImageUrl: url,
      provider: "kling-piapi",
      taskId,
      referenceMode: "virtual-try-on",
      message: `Generated a Kling/PiAPI virtual try-on preview (${applied.join(" + ") || "outfit"}).${note}`,
      meta: {
        taskId,
        // Honest support map: Top/Bottom = applied; Shoes/Layer/Accessories =
        // best_effort (metadata only, not applied by Kling); else not_selected.
        categorySupport: buildCategorySupport(outfit),
        appliedCategories: applied,
        bestEffortCategories: ignored,
        modelUpscaled: model.wasUpscaled,
        topUpscaled: upper?.wasUpscaled ?? null,
        bottomUpscaled: lower?.wasUpscaled ?? null,
      },
    });
  } catch (error) {
    if (error instanceof PiapiError) {
      const status = error.status >= 400 && error.status < 600 ? error.status : 502;
      return jsonError(`Virtual try-on failed: ${error.message.replace(/^PiAPI \d+:\s*/, "")}`, status);
    }
    const message = error instanceof Error ? error.message : "Virtual try-on failed.";
    return jsonError(message, 500);
  }
}
