import { NextResponse } from "next/server";
import { isDurableStorageConfigured } from "@/lib/supabase-admin";
import {
  hostGeneratedImage,
  imageInputToBuffer,
  TTL_7_DAYS,
} from "@/lib/image-host";
import {
  buildGhostPrompt,
  ghostSizeFor,
  ghostWantsTransparent,
  type GhostOptions,
} from "@/lib/ghost-prompt";

export const runtime = "nodejs";
// One OpenAI image edit + one storage upload — fits the serverless cap.
export const maxDuration = 60;

/**
 * Ghost / invisible mannequin product photo generation.
 *
 * Provider: OpenAI `gpt-image-1` image EDIT — a true image-to-image task: the
 * uploaded garment photo(s) are sent as reference images with a strong
 * ghost-mannequin instruction (built by lib/ghost-prompt, the same builder the
 * client's "Copy settings" uses). Honest gating: missing OPENAI_API_KEY or
 * storage returns a clear error — the UI never pretends generation happened.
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
  return NextResponse.json({ success: false, provider: "openai", message, ...extra }, { status });
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      return jsonError(
        "Ghost generation is ready in the interface, but the image provider still needs to be connected. Add OPENAI_API_KEY to your environment.",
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

    // Decode every provided view into a file for the image-edit call.
    const { default: OpenAI, toFile } = await import("openai");
    const views: GhostOptions["views"] = [];
    const files = [] as Awaited<ReturnType<typeof toFile>>[];
    for (const view of VIEW_ORDER) {
      const source = images[view];
      if (!source) continue;
      const { buffer, contentType } = await imageInputToBuffer(source);
      if (buffer.length > MAX_INPUT_BYTES) {
        return jsonError(`The ${view} image is too large (max 8 MB).`);
      }
      const ext = contentType.includes("webp")
        ? "webp"
        : contentType.includes("jpeg") || contentType.includes("jpg")
          ? "jpg"
          : "png";
      files.push(
        await toFile(buffer, `${view}.${ext}`, {
          type: contentType.startsWith("image/") ? contentType : "image/png",
        })
      );
      views.push(view);
    }

    const options: GhostOptions = {
      garmentType: body.garmentType || "Other",
      sourceKind: body.sourceKind || "Flat lay photo",
      outputStyle: body.outputStyle || "Clean ecommerce white",
      advanced: body.advanced || {},
      views,
    };
    const prompt = buildGhostPrompt(options);
    const transparent = ghostWantsTransparent(options.outputStyle as string);
    const size = ghostSizeFor(options.outputStyle as string) === "square" ? "1024x1024" : "1024x1536";

    const client = new OpenAI({ apiKey });
    const model = process.env.OPENAI_IMAGE_MODEL?.trim() || "gpt-image-1";

    const result = await client.images.edit({
      model,
      image: files.length === 1 ? files[0] : files,
      prompt,
      size,
      quality:
        (process.env.OPENAI_IMAGE_QUALITY?.trim() as "low" | "medium" | "high") || "medium",
      ...(transparent ? { background: "transparent" as const } : {}),
      n: 1,
    });

    const b64 = result.data?.[0]?.b64_json;
    if (!b64) {
      throw new Error("The image provider did not return a ghost mannequin result.");
    }

    const owner = `${(body.ownerId || "anon").slice(0, 40)}-${Date.now().toString(36)}`;
    const hosted = await hostGeneratedImage(Buffer.from(b64, "base64"), {
      ownerSegment: owner,
      type: "ghost-results",
      extension: "png",
      contentType: "image/png",
      ttlSeconds: TTL_7_DAYS,
    });

    return NextResponse.json({
      success: true,
      provider: "openai",
      resultImageUrl: hosted.url,
      prompt,
      views,
      message: "Ghost mannequin product shot generated.",
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Ghost mannequin generation failed.";
    return jsonError(message, 500);
  }
}
