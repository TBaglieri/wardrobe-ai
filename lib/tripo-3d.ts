/**
 * Tripo image-to-3D helpers shared by the async job routes:
 *   - POST /api/3d/jobs/start            → createTripo3DTask (returns fast)
 *   - GET  /api/3d/jobs/[taskId]/status  → getTripoTask + normalize3DTaskStatus
 *
 * Neither route blocks while Tripo reconstructs the model: `start` creates the
 * task and returns the Tripo task id immediately; `status` does a single quick
 * status read. This keeps every request well under serverless timeouts so 3D
 * works on Vercel Hobby. The 3D-specific task shape + output parsing live here so
 * a future Supabase-backed status route can reuse the exact same logic.
 */

import {
  createTripoTask,
  getErrorMessage,
  getImageBuffer,
  logTripoDebug,
  TripoApiError,
  uploadImageBufferToTripo,
  type TripoTaskData,
} from "@/lib/tripo-client";

export type ThreeDJobStatus =
  | "queued"
  | "generating"
  | "texturing"
  | "completed"
  | "failed";

/** Tripo 3D output can land under a few keys depending on model/version. */
export function get3DModelUrl(task: TripoTaskData): string {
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

export function get3DThumbnail(task: TripoTaskData): string {
  const output = (task.output || {}) as Record<string, unknown>;
  const rendered = output.rendered_image;
  return typeof rendered === "string" ? rendered : "";
}

export function get3DModelFormat(modelUrl: string): string {
  const clean = modelUrl.split("?")[0].toLowerCase();
  const match = clean.match(/\.([a-z0-9]+)$/);
  return match ? match[1] : "glb";
}

/**
 * Create a Tripo image-to-3D task from the selected 2D image and return its task
 * id. Does NOT poll — returns as soon as Tripo accepts the task (a few seconds:
 * one upload + one create call).
 */
export async function createTripo3DTask(
  apiKey: string,
  sourceImageUrl: string
): Promise<{ taskId: string; fileType: string }> {
  // 1. Resolve the 2D image (data: or http URL) into bytes and upload it.
  const buffer = await getImageBuffer(sourceImageUrl, "selected 2D look");
  const file = await uploadImageBufferToTripo(apiKey, buffer, "source-2d-look", "image/png");

  // 2. Create the image_to_model task — the uploaded 2D image is the sole input.
  // Quality knobs trade reconstruction TIME (+ Tripo credits) for a better model.
  // 3D is async (start + poll), so slower Tripo runs never hit the serverless cap.
  const envModelVersion = process.env.TRIPO_MODEL_VERSION?.trim();
  // Default to v3.0 (best geometry) so quality is on by default with no env setup.
  // If this ever gets rejected, the retry-minimal fallback drops it (provider default).
  const modelVersion = envModelVersion || "v3.0-20250812";
  // "detailed" = higher-resolution textures (default here, since 3D isn't time-
  // critical). Set TRIPO_TEXTURE_QUALITY=standard to go back to the faster path.
  const textureQuality = process.env.TRIPO_TEXTURE_QUALITY?.trim() || "detailed";
  const useQuad = process.env.TRIPO_QUAD === "1"; // quad topology (cleaner mesh, slower)
  const faceLimitRaw = process.env.TRIPO_FACE_LIMIT?.trim();
  const faceLimit = faceLimitRaw && /^\d+$/.test(faceLimitRaw) ? Number(faceLimitRaw) : undefined;

  const payload: Record<string, unknown> = {
    type: "image_to_model",
    file: { type: file.type, file_token: file.file_token },
    texture: true,
    pbr: true,
    texture_quality: textureQuality,
    auto_size: true,
    orientation: "align_image",
  };
  if (modelVersion) payload.model_version = modelVersion;
  if (useQuad) payload.quad = true;
  if (faceLimit) payload.face_limit = faceLimit;

  logTripoDebug("3D task create", {
    taskType: "image_to_model",
    modelVersion: modelVersion || "(provider default)",
    textureQuality,
    quad: useQuad,
    faceLimit: faceLimit ?? "(provider default)",
    sourceImageKind: sourceImageUrl.startsWith("data:") ? "data-url" : "http-url",
    fileType: file.type,
  });

  let taskId: string;
  try {
    taskId = await createTripoTask(apiKey, payload, {
      type: "image_to_model",
      file: { type: file.type, file_token: "<token>" },
      model_version: modelVersion || undefined,
    });
  } catch (error) {
    // `orientation` is optional — if a model/version rejects it, retry minimal so
    // an optional knob can never block 3D job creation.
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
      // Only keep an EXPLICIT (env-set) version in the fallback — never the
      // hardcoded default — so a retired/invalid version can't block recovery.
      if (envModelVersion) minimal.model_version = envModelVersion;
      taskId = await createTripoTask(apiKey, minimal, { type: "image_to_model" });
    } else {
      throw error;
    }
  }

  return { taskId, fileType: file.type };
}

export type Normalized3DStatus = {
  status: ThreeDJobStatus;
  modelUrl: string;
  modelFormat: string;
  thumbnailUrl: string;
  progress: number;
  error?: string;
};

const TERMINAL_FAILURES = new Set([
  "failed",
  "banned",
  "expired",
  "cancelled",
  "canceled",
  "unknown",
]);

/** Normalize a raw Tripo task into the app's 3D job status + asset URLs. */
export function normalize3DTaskStatus(task: TripoTaskData): Normalized3DStatus {
  const raw = (task.status || "").toLowerCase();
  const progress = typeof task.progress === "number" ? task.progress : 0;
  const modelUrl = get3DModelUrl(task);
  const base: Normalized3DStatus = {
    status: "generating",
    modelUrl: "",
    modelFormat: "",
    thumbnailUrl: get3DThumbnail(task),
    progress,
  };

  const successish =
    ["success", "succeeded", "completed"].includes(raw) || progress >= 100;

  if (successish) {
    if (modelUrl) {
      return {
        ...base,
        status: "completed",
        modelUrl,
        modelFormat: get3DModelFormat(modelUrl),
        progress: 100,
      };
    }
    // Completed by status but no asset — a true failure for our purposes.
    return {
      ...base,
      status: "failed",
      error: "Tripo completed but no model URL was returned.",
    };
  }

  if (TERMINAL_FAILURES.has(raw)) {
    return {
      ...base,
      status: "failed",
      error: `Tripo 3D task ${raw}${task.error_code ? ` (code ${task.error_code})` : ""}.`,
    };
  }

  if (raw === "queued") return { ...base, status: "queued" };

  // Still running — surface a "texturing" phase near the end for nicer UX.
  return { ...base, status: progress >= 85 ? "texturing" : "generating" };
}
