// Server-only module: imported exclusively by Node runtime API routes.

/**
 * Shared Tripo image generation (`generate_image` task).
 *
 * One helper for every server feature that needs a single generated image —
 * Ghost Mannequin (image-to-image edit of garment photos) and AI model casting
 * previews (text-to-image). The main 2D try-on stays on FASHN; 3D stays on
 * Tripo's model tasks. This replaces the direct OpenAI SDK calls that kept
 * dying on OpenAI's "billing hard limit" — Tripo-native models (Nano Banana
 * family / Flux) bill against Tripo API credits instead.
 *
 * API shape (platform.tripo3d.ai docs → Image Generation → Advanced):
 *   POST /task { type:"generate_image", model_version, prompt (≤1024 chars),
 *                negative_prompt (≤255), file:{type,file_token} | files:[...] }
 *   → poll /task/{id} until output.generated_image is a URL.
 */

import {
  createTripoTask,
  getImageBuffer,
  getTripoApiKey,
  pollTripoTask,
  uploadImageBufferToTripo,
  type TripoFileReference,
} from "@/lib/tripo-client";

/** Tripo rejects prompts beyond ~1024 chars and negatives beyond 255. */
export const TRIPO_IMAGE_PROMPT_MAX = 1024;
export const TRIPO_NEGATIVE_PROMPT_MAX = 255;

export function clampTripoPrompt(prompt: string): string {
  const trimmed = prompt.trim().replace(/\s+/g, " ");
  return trimmed.length <= TRIPO_IMAGE_PROMPT_MAX
    ? trimmed
    : `${trimmed.slice(0, TRIPO_IMAGE_PROMPT_MAX - 1)}…`;
}

export function clampTripoNegativePrompt(negative: string): string {
  const trimmed = negative.trim();
  return trimmed.length <= TRIPO_NEGATIVE_PROMPT_MAX
    ? trimmed
    : trimmed.slice(0, TRIPO_NEGATIVE_PROMPT_MAX);
}

export type TripoImageReference = {
  buffer: Buffer;
  label: string;
  mimeType?: "image/png" | "image/jpeg";
};

export type TripoImageResult = {
  buffer: Buffer;
  imageUrl: string;
  taskId: string;
  consumedCredits: number | null;
};

/**
 * Generate one image via a Tripo `generate_image` task and return its bytes
 * (Tripo's result URLs are temporary — callers re-host durably themselves).
 * Reference images make it an image-to-image edit; none makes it text-to-image.
 */
export async function generateTripoImage(options: {
  prompt: string;
  modelVersion: string;
  negativePrompt?: string;
  referenceImages?: TripoImageReference[];
  label?: string;
  timeoutMs?: number;
}): Promise<TripoImageResult> {
  const apiKey = getTripoApiKey();
  const label = options.label || "image generation";

  const references: TripoFileReference[] = [];
  for (const reference of options.referenceImages || []) {
    references.push(
      await uploadImageBufferToTripo(
        apiKey,
        reference.buffer,
        reference.label,
        reference.mimeType || "image/png"
      )
    );
  }

  const payload: Record<string, unknown> = {
    type: "generate_image",
    model_version: options.modelVersion,
    prompt: clampTripoPrompt(options.prompt),
  };
  if (options.negativePrompt) {
    payload.negative_prompt = clampTripoNegativePrompt(options.negativePrompt);
  }
  // Docs: one reference goes in `file`, several in `files`.
  if (references.length === 1) payload.file = references[0];
  else if (references.length > 1) payload.files = references;

  const taskId = await createTripoTask(apiKey, payload, {
    type: "generate_image",
    model_version: options.modelVersion,
    promptChars: String(options.prompt || "").length,
    referenceCount: references.length,
  });

  const { task, result: imageUrl } = await pollTripoTask<string>(
    apiKey,
    taskId,
    (current) =>
      (current.output?.generated_image as string) ||
      (current.output?.rendered_image as string) ||
      "",
    { label, timeoutMs: options.timeoutMs ?? 170 * 1000 }
  );

  const buffer = await getImageBuffer(imageUrl, `${label} result`);
  return {
    buffer,
    imageUrl,
    taskId,
    consumedCredits: task.consumed_credit ?? task.consumed_credits ?? null,
  };
}
