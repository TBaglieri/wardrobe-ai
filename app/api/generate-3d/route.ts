import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 600;

type ClothingItem = {
  id: string;
  name: string;
  category: string;
  imageUrl?: string;
};

type BodyProfile = {
  age?: string;
  bodyType?: string;
  gender?: string;
  ethnicity?: string;
  hair?: string;
  hairColor?: string;
  hairStyle?: string;
  height?: string;
  skinTone?: string;
  styleAesthetic?: string;
  weight?: string;
  clothingNotes?: string;
};

type Generate3DRequestBody = {
  outfit?: Record<string, ClothingItem>;
  bodyProfile?: BodyProfile;
};

type MeshyCreateTaskResponse = {
  result?: string;
  message?: string;
};

type MeshyTaskResponse = {
  id?: string;
  status?: string;
  progress?: number;
  model_urls?: Record<string, string | undefined>;
  thumbnail_url?: string;
  task_error?: {
    message?: string;
  };
  consumed_credits?: number;
};

const MESHY_BASE_URL = "https://api.meshy.ai/openapi/v2";
const categoryOrder = ["Top", "Bottom", "Layer", "Shoes", "Accessories"];
const meshyTerminalFailures = new Set(["FAILED", "CANCELED", "EXPIRED"]);
const meshyPollIntervalMs = 5000;
const meshyPollTimeoutMs = 4 * 60 * 1000;
const maxUserMeshyInputChars = 400;
const maxMeshyPromptWords = 760;

class MeshyApiError extends Error {
  status: number;
  body: unknown;

  constructor(status: number, statusText: string, body: unknown) {
    const message = normalizeMeshyErrorBody(body) || statusText;
    super(`Meshy returned ${status}: ${message}`);
    this.name = "MeshyApiError";
    this.status = status;
    this.body = body;
  }
}

function normalizeMeshyErrorBody(body: unknown) {
  if (typeof body === "string") return body;
  if (!body || typeof body !== "object") return "";

  const record = body as Record<string, unknown>;
  if (typeof record.message === "string") return record.message;
  if (typeof record.error === "string") return record.error;
  if (record.detail) return JSON.stringify(record.detail);

  return JSON.stringify(record);
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function safeText(value: unknown, fallback = "", limit = 80) {
  if (typeof value !== "string") return fallback;
  return value.trim().replace(/\s+/g, " ").slice(0, limit) || fallback;
}

function trimUserInputForMeshy(input: unknown, maxChars = maxUserMeshyInputChars) {
  if (typeof input !== "string") return "";
  return input.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxChars);
}

function estimateWordCount(prompt: string) {
  return prompt.trim().split(/\s+/).filter(Boolean).length;
}

function validateMeshyPromptLength(prompt: string) {
  const words = prompt.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxMeshyPromptWords) return prompt;
  return words.slice(0, maxMeshyPromptWords).join(" ");
}

function getSelectedGarments(outfit?: Record<string, ClothingItem>) {
  return Object.values(outfit || {})
    .filter((item) => item?.name && item?.category)
    .sort((a, b) => {
      const aIndex = categoryOrder.indexOf(a.category);
      const bIndex = categoryOrder.indexOf(b.category);
      return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
    })
    .slice(0, 5);
}

function buildOutfitDescription(outfit?: Record<string, ClothingItem>, profile: BodyProfile = {}) {
  const garments = getSelectedGarments(outfit);
  const notes = trimUserInputForMeshy(profile.clothingNotes);

  if (garments.length > 0) {
    const garmentText = garments
      .map((item) => {
        const category = item.category.toLowerCase();
        const name = safeText(item.name, "wardrobe item", 70);
        return `${category}: ${name}, preserve its visible color and fabric/material details`;
      })
      .join("; ");
    return notes ? `${garmentText}; styling notes: ${notes}` : garmentText;
  }

  return notes || "cream soft cotton t-shirt, medium blue denim jeans, white leather sneakers";
}

function buildModelPreferenceDescription(profile: BodyProfile = {}) {
  const preferences = [
    safeText(profile.gender, "", 40) && `gender/presentation: ${safeText(profile.gender, "", 40)}`,
    safeText(profile.ethnicity, "", 60) && `ethnicity/appearance preference: ${safeText(profile.ethnicity, "", 60)}`,
    safeText(profile.height, "", 40) && `height: ${safeText(profile.height, "", 40)}`,
    safeText(profile.weight, "", 40) && `weight/proportion reference: ${safeText(profile.weight, "", 40)}`,
    trimUserInputForMeshy(profile.age, 40) && `age: ${trimUserInputForMeshy(profile.age, 40)}`,
    trimUserInputForMeshy(profile.bodyType, 80) && `body type/build: ${trimUserInputForMeshy(profile.bodyType, 80)}`,
    trimUserInputForMeshy(profile.hairColor, 60) && `hair color: ${trimUserInputForMeshy(profile.hairColor, 60)}`,
    trimUserInputForMeshy(profile.hairStyle || profile.hair, 80) && `hair style: ${trimUserInputForMeshy(profile.hairStyle || profile.hair, 80)}`,
    trimUserInputForMeshy(profile.skinTone, 80) && `skin tone: ${trimUserInputForMeshy(profile.skinTone, 80)}`,
    trimUserInputForMeshy(profile.styleAesthetic, 120) && `general style/aesthetic: ${trimUserInputForMeshy(profile.styleAesthetic, 120)}`,
  ].filter(Boolean);

  return preferences.length
    ? preferences.join("; ")
    : "adult fashion model, average height, average build, neutral appearance";
}

function buildMeshyPrompt(outfit?: Record<string, ClothingItem>, profile: BodyProfile = {}) {
  const outfitDescription = buildOutfitDescription(outfit, profile);
  const modelPreferences = buildModelPreferenceDescription(profile);
  const prompt = [
    `Create a full-body full-color textured 3D fashion model wearing: ${outfitDescription}.`,
    `Model preferences: ${modelPreferences}.`,
    "The clothing must have realistic colors and materials: visible fabric texture, natural folds, clean realistic shading, PBR-style materials, soft cotton shirt texture, blue denim texture when jeans are used, and white leather sneaker material when sneakers are used.",
    "Use natural skin tone and hair color/texture detail when possible. Make a colored outfit, not gray clay.",
    "Do not create a gray clay sculpt, monochrome statue, untextured mannequin, plastic mannequin, blank material model, or missing textures.",
    "Neutral standing A-pose, centered, head-to-toe visible, realistic proportions, clean topology, web-ready GLB style.",
  ].join(" ");

  const cleanPrompt = prompt.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
  const validatedPrompt = validateMeshyPromptLength(cleanPrompt);

  logMeshyDebug("prompt built", {
    wordCount: estimateWordCount(validatedPrompt),
    userNotesChars: trimUserInputForMeshy(profile.clothingNotes).length,
  });

  return validatedPrompt;
}

function getSupportedTextureImageUrl(outfit?: Record<string, ClothingItem>) {
  const imageUrl = getSelectedGarments(outfit).find((item) => item.imageUrl)?.imageUrl;
  if (!imageUrl) return "";

  if (/^data:image\/(png|jpeg|jpg);base64,/i.test(imageUrl)) return imageUrl;
  if (/^https?:\/\/.+\.(png|jpe?g)(\?.*)?$/i.test(imageUrl)) return imageUrl;

  return "";
}

function buildMeshyPreviewPayload(prompt: string) {
  return {
    mode: "preview",
    prompt,
    ai_model: "latest",
    model_type: "standard",
    topology: "triangle",
    target_polycount: 30000,
    pose_mode: "a-pose",
    target_formats: ["glb"],
    auto_size: true,
    origin_at: "bottom",
  };
}

function buildMeshyRefinePayload(previewTaskId: string, prompt: string, outfit?: Record<string, ClothingItem>) {
  const textureImageUrl = getSupportedTextureImageUrl(outfit);
  const payload: Record<string, unknown> = {
    mode: "refine",
    preview_task_id: previewTaskId,
    ai_model: "latest",
    enable_pbr: true,
    target_formats: ["glb"],
    auto_size: true,
    origin_at: "bottom",
  };

  if (textureImageUrl) {
    payload.texture_image_url = textureImageUrl;
  } else {
    payload.texture_prompt = prompt.slice(0, 600);
  }

  return payload;
}

function getMeshyModelUrl(task: MeshyTaskResponse) {
  return task.model_urls?.glb || task.model_urls?.gltf || task.model_urls?.fbx || "";
}

function getModelFileType(modelUrl: string) {
  const cleanUrl = modelUrl.split("?")[0].toLowerCase();
  const match = cleanUrl.match(/\.([a-z0-9]+)$/);
  return match ? match[1] : "unknown";
}

function logMeshyDebug(label: string, data: Record<string, unknown>) {
  console.log(`[Meshy] ${label}`, data);
}

async function meshyFetch<T>(path: string, apiKey: string, init: RequestInit = {}): Promise<T> {
  const url = `${MESHY_BASE_URL}${path}`;
  const payloadForLog = init.body ? JSON.parse(String(init.body)) : null;
  logMeshyDebug("request", {
    method: init.method || "GET",
    url,
    payload: payloadForLog,
  });

  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
  });

  const body = (await response.json().catch(async () => ({
    message: await response.text().catch(() => response.statusText),
  }))) as T;

  logMeshyDebug("response", {
    status: response.status,
    body,
  });

  if (!response.ok) {
    throw new MeshyApiError(response.status, response.statusText, body);
  }

  return body;
}

async function createMeshyTask(apiKey: string, payload: Record<string, unknown>) {
  const response = await meshyFetch<MeshyCreateTaskResponse>("/text-to-3d", apiKey, {
    method: "POST",
    body: JSON.stringify(payload),
  });

  if (!response.result) {
    throw new Error(response.message || "Meshy did not return a task id.");
  }

  logMeshyDebug("task created", {
    taskId: response.result,
    mode: payload.mode,
  });

  return response.result;
}

async function getMeshyTask(apiKey: string, taskId: string) {
  const task = await meshyFetch<MeshyTaskResponse>(`/text-to-3d/${taskId}`, apiKey, {
    method: "GET",
  });

  logMeshyDebug("task status", {
    taskId,
    status: task.status,
    progress: task.progress,
    modelFormats: task.model_urls ? Object.keys(task.model_urls) : [],
    error: task.task_error?.message || null,
  });

  return task;
}

async function pollMeshyTask(apiKey: string, taskId: string, label: string) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < meshyPollTimeoutMs) {
    const task = await getMeshyTask(apiKey, taskId);

    if (task.status === "SUCCEEDED") return task;

    if (task.status && meshyTerminalFailures.has(task.status)) {
      throw new Error(task.task_error?.message || `Meshy ${label} task ${task.status}.`);
    }

    await new Promise((resolve) => setTimeout(resolve, meshyPollIntervalMs));
  }

  throw new Error("3D generation is taking longer than expected. Please try again.");
}

async function generateMeshyModel(
  apiKey: string,
  outfit: Record<string, ClothingItem> | undefined,
  bodyProfile: BodyProfile
) {
  const prompt = buildMeshyPrompt(outfit, bodyProfile);
  const previewPayload = buildMeshyPreviewPayload(prompt);
  const previewTaskId = await createMeshyTask(apiKey, previewPayload);
  const previewTask = await pollMeshyTask(apiKey, previewTaskId, "preview");

  const refinePayload = buildMeshyRefinePayload(previewTask.id || previewTaskId, prompt, outfit);
  const refineTaskId = await createMeshyTask(apiKey, refinePayload);
  const refineTask = await pollMeshyTask(apiKey, refineTaskId, "refine");
  const modelUrl = getMeshyModelUrl(refineTask);

  if (!modelUrl) {
    throw new Error("Meshy finished but did not return a viewer-ready model URL.");
  }

  return {
    provider: "meshy",
    previewTaskId,
    taskId: refineTask.id || refineTaskId,
    modelUrl,
    format: getModelFileType(modelUrl),
    promptUsed: prompt,
    metadata: {
      previewProgress: previewTask.progress,
      refineProgress: refineTask.progress,
      thumbnailUrl: refineTask.thumbnail_url || previewTask.thumbnail_url || null,
      consumedCredits: refineTask.consumed_credits ?? null,
    },
  };
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.MESHY_API_KEY;

    if (!apiKey || apiKey.includes("your_meshy")) {
      return NextResponse.json(
        {
          success: false,
          provider: "meshy",
          needsApiKey: true,
          message:
            "Add MESHY_API_KEY to .env.local, then restart the dev server to enable Meshy 3D model generation.",
        },
        { status: 400 }
      );
    }

    const body = (await request.json()) as Generate3DRequestBody;
    const result = await generateMeshyModel(apiKey, body.outfit, body.bodyProfile || {});

    return NextResponse.json({
      success: true,
      provider: "meshy",
      taskId: result.taskId,
      previewTaskId: result.previewTaskId,
      modelUrl: result.modelUrl,
      generatedModelUrl: result.modelUrl,
      format: result.format,
      promptUsed: result.promptUsed,
      metadata: result.metadata,
      message: "3D model ready. Loading 3D model into viewer...",
    });
  } catch (error) {
    const message = getErrorMessage(error);
    console.error("Meshy 3D generation route error:", error);

    return NextResponse.json(
      {
        success: false,
        provider: "meshy",
        message: `3D generation failed: ${message}`,
      },
      { status: 500 }
    );
  }
}
