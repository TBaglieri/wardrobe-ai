import { NextResponse } from "next/server";
import { isDurableStorageConfigured } from "@/lib/supabase-admin";
import { hostGeneratedImage, TTL_1_YEAR } from "@/lib/image-host";

export const runtime = "nodejs";
// One OpenAI image generation + one storage upload — fits the serverless cap.
export const maxDuration = 60;

/**
 * Custom AI model (fitting-model identity) preview generation.
 *
 * Provider: OpenAI `gpt-image-1` (the project already uses the OpenAI SDK +
 * OPENAI_API_KEY for the stylist route). Honest gating: if the key or storage
 * is missing we return a clear needsApiKey/needsStorage error — never a faked
 * success.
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
    "Avoid: text, watermarks, logos, props, busy background, distorted anatomy, extra limbs, cartoon, illustration.",
  ].join(" ");
}

function jsonError(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, provider: "openai", message, ...extra }, { status });
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return jsonError(
        "Model preview generation is ready in the interface, but the image provider still needs to be connected. Add OPENAI_API_KEY to your environment.",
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

    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey });
    const model = process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-1";

    const result = await client.images.generate({
      model,
      prompt,
      size: "1024x1536",
      quality:
        (process.env.OPENAI_IMAGE_QUALITY?.trim() as "low" | "medium" | "high") || "medium",
      n: 1,
    });

    const b64 = result.data?.[0]?.b64_json;
    if (!b64) {
      throw new Error("The image provider did not return a model preview.");
    }

    const owner = `${(body.ownerId || "anon").slice(0, 40)}-${Date.now().toString(36)}`;
    const hosted = await hostGeneratedImage(Buffer.from(b64, "base64"), {
      ownerSegment: owner,
      type: "model-previews",
      extension: "png",
      contentType: "image/png",
      ttlSeconds: TTL_1_YEAR,
    });

    return NextResponse.json({
      success: true,
      provider: "openai",
      previewImageUrl: hosted.url,
      prompt,
      message: "Model preview generated.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Model preview generation failed.";
    return jsonError(message, 500);
  }
}
