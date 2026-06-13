import { NextResponse } from "next/server";
import sharp from "sharp";
import { isDurableStorageConfigured } from "@/lib/supabase-admin";
import {
  hostGeneratedImage,
  imageInputToBuffer,
  TTL_7_DAYS,
} from "@/lib/image-host";
import {
  buildGhostPrompt,
  GHOST_NEGATIVE_PROMPT,
  type GhostOptions,
} from "@/lib/ghost-prompt";
import {
  describeTripoReason,
  hasTripoApiKey,
  TripoApiError,
  TRIPO_KEY_SETUP_HINT,
} from "@/lib/tripo-client";
import { generateTripoImage, type TripoImageReference } from "@/lib/tripo-image";
import { resolveTripoTaskImageModel } from "@/lib/tripo-2d-config";

export const runtime = "nodejs";
// One Tripo generate_image task (~20-40s) + one storage upload.
export const maxDuration = 60;

/**
 * Ghost / invisible mannequin product photo generation.
 *
 * Provider: Tripo `generate_image` (default model Nano Banana 2 /
 * gemini_3.1_flash_image_preview — override with TRIPO_GHOST_IMAGE_MODEL,
 * cap-enforced) as a true image-to-image task: the uploaded garment photo(s)
 * are reference images with a strong ghost-mannequin instruction from
 * lib/ghost-prompt (the same builder the client's "Copy settings" uses; its
 * Avoid list maps onto Tripo's dedicated negative_prompt). Bills Tripo API
 * credits — never an OpenAI backend, so no OpenAI billing hard limits.
 * Honest gating: a missing TRIPO key or storage returns a clear error — the
 * UI never pretends generation happened.
 */

type RequestBody = {
  images?: Partial<Record<"front" | "back" | "collar" | "detail", string>>;
  garmentType?: string;
  sourceKind?: string;
  outputStyle?: string;
  advanced?: Record<string, boolean>;
  ownerId?: string;
};

const VIEW_ORDER = ["front", "back", "collar", "detail"] as const;
const MAX_INPUT_BYTES = 8 * 1024 * 1024;

function jsonError(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, provider: "tripo", message, ...extra }, { status });
}

export async function POST(request: Request) {
  try {
    if (!hasTripoApiKey()) {
      return jsonError(
        `Ghost generation is ready in the interface, but the image provider still needs to be connected. ${TRIPO_KEY_SETUP_HINT}`,
        400,
        { needsApiKey: true }
      );
    }
    if (!isDurableStorageConfigured()) {
      return jsonError(
        "Ghost results need hosted image URLs. Configure Supabase Storage (SUPABASE_SERVICE_ROLE_KEY) first.",
        400,
        { needsStorage: true }
      );
    }

    const body = (await request.json()) as RequestBody;
    const images = body.images || {};
    if (!images.front) {
      return jsonError("Add a front garment photo before generating.");
    }

    // Decode every provided view into a reference image. Tripo's upload takes
    // PNG/JPEG, so anything else (e.g. webp closet items) is re-encoded.
    const views: GhostOptions["views"] = [];
    const references: TripoImageReference[] = [];
    for (const view of VIEW_ORDER) {
      const source = images[view];
      if (!source) continue;
      const { buffer, contentType } = await imageInputToBuffer(source);
      if (buffer.length > MAX_INPUT_BYTES) {
        return jsonError(`The ${view} image is too large (max 8 MB).`);
      }
      const isJpeg = contentType.includes("jpeg") || contentType.includes("jpg");
      const isPng = contentType.includes("png");
      references.push({
        buffer: isJpeg || isPng ? buffer : await sharp(buffer).png().toBuffer(),
        label: `ghost-${view}`,
        mimeType: isJpeg ? "image/jpeg" : "image/png",
      });
      views.push(view);
    }

    const options: GhostOptions = {
      garmentType: body.garmentType || "Other",
      sourceKind: body.sourceKind || "Flat lay photo",
      outputStyle: body.outputStyle || "Clean ecommerce white",
      advanced: body.advanced || {},
      views,
    };
    // The builder appends the Avoid list for single-prompt providers; Tripo has
    // a real negative_prompt field, so move it there (also keeps the prompt
    // inside Tripo's 1024-char limit).
    const fullPrompt = buildGhostPrompt(options);
    const prompt = fullPrompt.replace(/\s*Avoid: .*$/, "");

    const model = resolveTripoTaskImageModel(process.env.TRIPO_GHOST_IMAGE_MODEL);
    const result = await generateTripoImage({
      prompt,
      negativePrompt: GHOST_NEGATIVE_PROMPT,
      modelVersion: model.providerModelId,
      referenceImages: references,
      label: "ghost mannequin",
    });

    const owner = `${(body.ownerId || "anon").slice(0, 40)}-${Date.now().toString(36)}`;
    const hosted = await hostGeneratedImage(result.buffer, {
      ownerSegment: owner,
      type: "ghost-results",
      extension: "png",
      contentType: "image/png",
      ttlSeconds: TTL_7_DAYS,
    });

    return NextResponse.json({
      success: true,
      provider: "tripo",
      model: model.providerModelId,
      resultImageUrl: hosted.url,
      prompt: fullPrompt,
      views,
      message: "Ghost mannequin product shot generated.",
    });
  } catch (error) {
    if (error instanceof TripoApiError) {
      const hint = describeTripoReason(error.reason);
      return jsonError(hint ? `${error.message} ${hint}` : error.message, 502, {
        reason: error.reason,
      });
    }
    const message =
      error instanceof Error ? error.message : "Ghost mannequin generation failed.";
    return jsonError(message, 500);
  }
}
