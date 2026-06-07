import { NextResponse } from "next/server";
import {
  createTripoTask,
  describeTripoReason,
  getErrorMessage,
  getImageBuffer,
  getTripoApiKey,
  hasTripoApiKey,
  logTripoDebug,
  pollTripoTask,
  TripoApiError,
  tripoKeyFingerprint,
  uploadImageBufferToTripo,
  type TripoTaskData,
} from "@/lib/tripo-client";

export const runtime = "nodejs";
// TODO(3d-timeout): Tripo image-to-3D takes ~1-3 min. This requests up to 300s and the
// poll timeout below stays just under it so we fail cleanly, never hang. BUT Vercel Hobby
// caps serverless functions at 60s, so 3D times out there. For production either use
// Vercel Pro (300s) OR refactor to async: return the Tripo task_id immediately and poll
// for completion from the client. 2D (/api/try-on) is fast and unaffected. See README.
export const maxDuration = 300;

type ClothingItem = {
  id: string;
  name: string;
  category: string;
  imageUrl?: string;
};

type BodyProfile = Record<string, unknown> & {
  sourceImageUrl?: string;
};

type Generate3DRequestBody = {
  // The selected completed 2D look — the PRIMARY input for Tripo image-to-3D.
  imageUrl?: string;
  sourceImageUrl?: string;
  // Metadata only (preserved for traceability; the 2D image carries the outfit).
  sourceLookId?: string;
  outfit?: Record<string, ClothingItem>;
  bodyProfile?: BodyProfile;
};

const pollIntervalMs = 4000;
const pollTimeoutMs = 285 * 1000;

/** Tripo 3D output can land under a few keys depending on model/version. */
function getModelUrl(task: TripoTaskData): string {
  const output = (task.output || {}) as Record<string, unknown>;
  const candidates = [
    output.pbr_model,
    output.model,
    output.base_model,
    output.model_glb,
    output.glb,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate) return candidate;
  }
  return "";
}

function getModelThumbnail(task: TripoTaskData): string {
  const output = (task.output || {}) as Record<string, unknown>;
  const rendered = output.rendered_image;
  return typeof rendered === "string" ? rendered : "";
}

function getModelFileType(modelUrl: string): string {
  const clean = modelUrl.split("?")[0].toLowerCase();
  const match = clean.match(/\.([a-z0-9]+)$/);
  return match ? match[1] : "glb";
}

/** Resolve the 2D source image from whichever field the client provided. */
function resolveSourceImage(body: Generate3DRequestBody): string {
  return (
    body.imageUrl ||
    body.sourceImageUrl ||
    body.bodyProfile?.sourceImageUrl ||
    ""
  ).trim();
}

async function generate3DFromImage(apiKey: string, sourceImageUrl: string) {
  // 1. Resolve the 2D image (data: URL or http URL) into real bytes.
  const buffer = await getImageBuffer(sourceImageUrl, "selected 2D look");

  // 2. Upload it to Tripo and get an image token.
  const file = await uploadImageBufferToTripo(apiKey, buffer, "source-2d-look", "image/png");

  // 3. Create an image-to-model task. The uploaded 2D image is the sole input —
  //    Tripo reconstructs the garments + body directly from it, so a faithful 2D
  //    preview yields a faithful 3D model (no generic text fallback).
  const modelVersion = process.env.TRIPO_MODEL_VERSION?.trim();
  const payload: Record<string, unknown> = {
    type: "image_to_model",
    file: { type: file.type, file_token: file.file_token },
    texture: true,
    pbr: true,
    auto_size: true,
    orientation: "align_image",
  };
  if (modelVersion) payload.model_version = modelVersion;

  logTripoDebug("3D generation plan", {
    endpoint: "/task",
    taskType: "image_to_model",
    modelVersion: modelVersion || "(provider default)",
    sourceImageKind: sourceImageUrl.startsWith("data:") ? "data-url" : "http-url",
    fileType: file.type,
    texture: true,
    pbr: true,
  });

  // 4. Create the task, then poll until a model URL is ready.
  let taskId: string;
  try {
    taskId = await createTripoTask(apiKey, payload, {
      type: "image_to_model",
      file: { type: file.type, file_token: "<token>" },
      model_version: modelVersion || undefined,
    });
  } catch (error) {
    // If `orientation` (an optional field) is ever rejected, retry without it so
    // an optional knob can never break 3D generation.
    const status = error instanceof TripoApiError ? error.status : 0;
    if (status >= 400 && status < 500) {
      logTripoDebug("image_to_model rejected, retrying minimal payload", {
        status,
        message: getErrorMessage(error),
      });
      const minimal: Record<string, unknown> = {
        type: "image_to_model",
        file: { type: file.type, file_token: file.file_token },
        texture: true,
        pbr: true,
      };
      if (modelVersion) minimal.model_version = modelVersion;
      taskId = await createTripoTask(apiKey, minimal, { type: "image_to_model" });
    } else {
      throw error;
    }
  }

  const { task, result: modelUrl } = await pollTripoTask<string>(
    apiKey,
    taskId,
    getModelUrl,
    { intervalMs: pollIntervalMs, timeoutMs: pollTimeoutMs, label: "image_to_model" }
  );

  logTripoDebug("3D generation complete", {
    taskId,
    modelUrl,
    consumedCredit: task.consumed_credit ?? task.consumed_credits ?? null,
  });

  return {
    taskId,
    modelUrl,
    format: getModelFileType(modelUrl),
    thumbnailUrl: getModelThumbnail(task),
  };
}

export async function POST(request: Request) {
  try {
    if (!hasTripoApiKey()) {
      return NextResponse.json(
        {
          success: false,
          provider: "tripo",
          needsApiKey: true,
          message:
            "Tripo 3D generation is not configured. Add TRIPO_SECRET_KEY and TRIPO_CLIENT_ID to .env.local, then restart the dev server.",
        },
        { status: 400 }
      );
    }

    const apiKey = getTripoApiKey();
    const body = (await request.json()) as Generate3DRequestBody;
    const sourceImageUrl = resolveSourceImage(body);

    logTripoDebug("3D request received", {
      hasSourceImage: Boolean(sourceImageUrl),
      sourceLookId: body.sourceLookId || null,
      outfitCategories: body.outfit ? Object.keys(body.outfit) : [],
      keyFingerprint: tripoKeyFingerprint(),
    });

    // No fallback to generic text-to-3D: 3D MUST be built from the selected 2D
    // result, otherwise it would ignore the uploaded outfit (the whole bug).
    if (!sourceImageUrl) {
      return NextResponse.json(
        {
          success: false,
          provider: "tripo",
          message:
            "Generate a 2D outfit preview first, then send that look to 3D — the 3D model is built from your selected 2D image.",
        },
        { status: 400 }
      );
    }

    const result = await generate3DFromImage(apiKey, sourceImageUrl);

    return NextResponse.json({
      success: true,
      provider: "tripo",
      taskId: result.taskId,
      modelUrl: result.modelUrl,
      generatedModelUrl: result.modelUrl,
      format: result.format,
      thumbnailUrl: result.thumbnailUrl,
      // Echo source metadata back so the client can attach it to the job record.
      source: {
        sourceLookId: body.sourceLookId || null,
        sourceImageUsed: true,
        outfitCategories: body.outfit ? Object.keys(body.outfit) : [],
      },
      message: "3D model ready. Loading it into the viewer...",
    });
  } catch (error) {
    const message = getErrorMessage(error);
    const reason = error instanceof TripoApiError ? error.reason : "error";
    const status = error instanceof TripoApiError ? error.status : 500;
    const hint = describeTripoReason(reason);

    console.error("[Tripo] 3D generation route error", {
      reason,
      status,
      message,
      body: error instanceof TripoApiError ? error.body : undefined,
    });

    const httpStatus =
      reason === "openai_backend_billing_limit" || reason === "tripo_insufficient_credits"
        ? 402
        : status >= 400 && status < 600
          ? status
          : 500;

    return NextResponse.json(
      {
        success: false,
        provider: "tripo",
        reason,
        message: hint
          ? `Tripo 3D generation failed: ${message} — ${hint}`
          : `Tripo 3D generation failed: ${message}`,
      },
      { status: httpStatus }
    );
  }
}
