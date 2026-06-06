import { NextResponse } from "next/server";
import { buildCompleteWardrobePrompt } from "@/lib/wardrobe-outfit";

export const runtime = "nodejs";
export const maxDuration = 180;

type ClothingItem = {
  id: string;
  name: string;
  category: string;
  imageUrl?: string;
};

type BodyProfile = {
  gender?: string;
  ethnicity?: string;
  height?: string;
  weight?: string;
  clothingNotes?: string;
};

type Generate3DRequestBody = {
  outfit?: Record<string, ClothingItem>;
  bodyProfile?: BodyProfile;
};

type TripoTaskResponse = {
  code?: number;
  data?: {
    task_id?: string;
    task_id_list?: string[];
  };
  message?: string;
};

type TripoTaskStatusResponse = {
  code?: number;
  data?: {
    consumed_credit?: number;
    output?: {
      base_model?: string;
      model?: string;
      pbr_model?: string;
      rendered_image?: string;
    };
    progress?: number;
    status?: string;
    task_id?: string;
  };
  message?: string;
};

const TRIPO_BASE_URL = "https://api.tripo3d.ai/v2/openapi";
const categoryOrder = ["Top", "Bottom", "Layer", "Shoes", "Accessories"];

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function safeText(value: unknown, fallback = "not provided", limit = 120) {
  if (typeof value !== "string") return fallback;

  const trimmed = value.trim();
  if (!trimmed) return fallback;

  return trimmed.slice(0, limit);
}

function getGarments(outfit?: Record<string, ClothingItem>) {
  return Object.values(outfit || {})
    .filter((item) => item?.name && item?.category)
    .sort((a, b) => {
      const aIndex = categoryOrder.indexOf(a.category);
      const bIndex = categoryOrder.indexOf(b.category);

      return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
    })
    .slice(0, 8);
}

function buildModelPrompt(
  outfit: Record<string, ClothingItem> | undefined,
  profile: BodyProfile
) {
  const modelDescription = [
    `${safeText(profile.gender, "adult")} full-body fashion model`,
    `${safeText(profile.ethnicity)} heritage`,
    `${safeText(profile.height)} inches tall`,
    `${safeText(profile.weight)} pounds`,
  ].join(", ");
  const wardrobePrompt = buildCompleteWardrobePrompt(outfit, {
    modelDescription,
    style: safeText(profile.clothingNotes, "", 180),
  });

  const prompt = [
    wardrobePrompt.prompt,
    "Generate as one complete full-body 3D outfit model, not an isolated garment or product asset.",
    "The clothes must be part of the body presentation: naturally fitted, wrapped around the torso/legs/feet, with believable fabric folds and no floating or pasted-on garments.",
    "Neutral standing pose, complete head-to-toe body, centered, mobile-friendly geometry, clean topology, PBR texture, no base, no text, no watermark.",
  ].join(" ");

  return prompt.slice(0, 1800);
}

async function tripoFetch<T>(
  path: string,
  apiKey: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${TRIPO_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
  });

  const payload = (await response.json().catch(() => ({}))) as T & {
    message?: string;
  };

  if (!response.ok) {
    throw new Error(
      `Tripo returned ${response.status}: ${payload.message || response.statusText}`
    );
  }

  return payload;
}

async function pollTask(taskId: string, apiKey: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const payload = await tripoFetch<TripoTaskStatusResponse>(
      `/task/${taskId}`,
      apiKey,
      { method: "GET" }
    );
    const task = payload.data;
    const status = task?.status;

    if (status === "success") return task;

    if (
      status &&
      ["failed", "banned", "expired", "cancelled", "unknown"].includes(status)
    ) {
      throw new Error(`Tripo task ${status}.`);
    }

    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  return null;
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.TRIPO_API_KEY;

    if (!apiKey || apiKey.includes("your_tripo")) {
      return NextResponse.json(
        {
          success: false,
          needsApiKey: true,
          message:
            "Add TRIPO_API_KEY to .env.local, then restart the dev server to enable 3D model generation.",
        },
        { status: 400 }
      );
    }

    const body = (await request.json()) as Generate3DRequestBody;
    const garments = getGarments(body.outfit);

    const modelVersion = process.env.TRIPO_MODEL_VERSION || "v3.0-20250812";
    const prompt = buildModelPrompt(body.outfit, body.bodyProfile || {});
    const createPayload = await tripoFetch<TripoTaskResponse>("/task", apiKey, {
      method: "POST",
      body: JSON.stringify({
        type: "text_to_model",
        prompt,
        model_version: modelVersion,
        texture: true,
        texture_quality: "standard",
        pbr: true,
        smart_low_poly: true,
        face_limit: 45000,
        auto_size: true,
      }),
    });

    const taskId = createPayload.data?.task_id || createPayload.data?.task_id_list?.[0];

    if (!taskId) {
      throw new Error(createPayload.message || "Tripo did not return a task id.");
    }

    const task = await pollTask(taskId, apiKey);

    if (!task) {
      return NextResponse.json({
        success: true,
        status: "running",
        taskId,
        message:
          "3D model generation started. It is still processing, so try again in a moment.",
      });
    }

    const modelUrl = task.output?.pbr_model || task.output?.model || task.output?.base_model;

    if (!modelUrl) {
      throw new Error("Tripo finished but did not return a model URL.");
    }

    return NextResponse.json({
      success: true,
      status: task.status,
      taskId,
      generatedModelUrl: modelUrl,
      previewImageUrl: task.output?.rendered_image || null,
      consumedCredit: task.consumed_credit || null,
      message: `Full-body 3D outfit model generated with ${
        garments.length || "default"
      } wardrobe item${garments.length === 1 ? "" : "s"}. You can rotate and inspect it below.`,
    });
  } catch (error) {
    const message = getErrorMessage(error);

    console.error("3D generation route error:", error);

    return NextResponse.json(
      {
        success: false,
        message: `3D generation failed: ${message}`,
      },
      { status: 500 }
    );
  }
}
