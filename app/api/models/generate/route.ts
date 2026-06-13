import { NextResponse } from "next/server";
import { isDurableStorageConfigured } from "@/lib/supabase-admin";
import { hostGeneratedImage, TTL_1_YEAR } from "@/lib/image-host";
import {
  describeTripoReason,
  hasTripoApiKey,
  TripoApiError,
  TRIPO_KEY_SETUP_HINT,
} from "@/lib/tripo-client";
import { generateTripoImage } from "@/lib/tripo-image";
import { resolveTripoTaskImageModel } from "@/lib/tripo-2d-config";

export const runtime = "nodejs";
// One Tripo generate_image task (~20-40s) + one storage upload.
export const maxDuration = 60;

/**
 * Custom AI model (fitting-model identity) preview generation.
 *
 * Provider: Tripo `generate_image` (default Nano Banana 2 /
 * gemini_3.1_flash_image_preview — override with TRIPO_MODEL_IMAGE_MODEL,
 * cap-enforced). Bills Tripo API credits, never an OpenAI backend. Honest
 * gating: if the key or storage is missing we return a clear
 * needsApiKey/needsStorage error — never a faked success.
 */

type ModelDetails = {
  gender?: string;
  age?: string;
  height?: string;
  bodyType?: string;
  skinTone?: string;
  hairColor?: string;
  hairStyle?: string;
  ethnicity?: string;
  styleAesthetic?: string;
};

type RequestBody = {
  name?: string;
  styleTitle?: string;
  details?: ModelDetails;
  ownerId?: string;
};

const MODEL_NEGATIVE_PROMPT =
  "text, watermark, logo, props, busy background, distorted anatomy, extra limbs, cropped body, cartoon, illustration, blurry";

function buildModelPrompt(body: RequestBody): string {
  const d = body.details || {};
  const traits = [
    d.gender === "Man" ? "an adult man" : "an adult woman",
    d.age && `around ${d.age} years old`,
    d.ethnicity && `${d.ethnicity} appearance`,
    d.skinTone && `${d.skinTone} skin tone`,
    d.height,
    d.bodyType && `${d.bodyType} build`,
    d.hairColor && `${d.hairColor} hair`,
    d.hairStyle && `${d.hairStyle} hairstyle`,
  ].filter(Boolean);
  const style = (d.styleAesthetic || body.styleTitle || "clean minimal fashion").trim();
  return [
    `Professional full-body fashion model casting photo of ${traits.join(", ") || "a realistic adult fashion model"}.`,
    `Styling direction: ${style}.`,
    "The model stands facing the camera, full body visible head to toe, neutral confident expression, wearing simple well-fitted neutral clothing (plain top and trousers) so outfits can be swapped later.",
    "Clean seamless studio background, soft professional lighting, realistic photography, sharp focus.",
  ].join(" ");
}

function jsonError(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, provider: "tripo", message, ...extra }, { status });
}

export async function POST(request: Request) {
  try {
    if (!hasTripoApiKey()) {
      return jsonError(
        `Model preview generation is ready in the interface, but the image provider still needs to be connected. ${TRIPO_KEY_SETUP_HINT}`,
        400,
        { needsApiKey: true }
      );
    }
    if (!isDurableStorageConfigured()) {
      return jsonError(
        "Model previews need hosted image URLs. Configure Supabase Storage (SUPABASE_SERVICE_ROLE_KEY) first.",
        400,
        { needsStorage: true }
      );
    }

    const body = (await request.json()) as RequestBody;
    const prompt = buildModelPrompt(body);

    const model = resolveTripoTaskImageModel(process.env.TRIPO_MODEL_IMAGE_MODEL);
    const result = await generateTripoImage({
      prompt,
      negativePrompt: MODEL_NEGATIVE_PROMPT,
      modelVersion: model.providerModelId,
      label: "model casting preview",
    });

    const owner = `${(body.ownerId || "anon").slice(0, 40)}-${Date.now().toString(36)}`;
    const hosted = await hostGeneratedImage(result.buffer, {
      ownerSegment: owner,
      type: "model-previews",
      extension: "png",
      contentType: "image/png",
      ttlSeconds: TTL_1_YEAR,
    });

    return NextResponse.json({
      success: true,
      provider: "tripo",
      model: model.providerModelId,
      previewImageUrl: hosted.url,
      prompt,
      message: "Model preview generated.",
    });
  } catch (error) {
    if (error instanceof TripoApiError) {
      const hint = describeTripoReason(error.reason);
      return jsonError(hint ? `${error.message} ${hint}` : error.message, 502, {
        reason: error.reason,
      });
    }
    const message =
      error instanceof Error ? error.message : "Model preview generation failed.";
    return jsonError(message, 500);
  }
}
