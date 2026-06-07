import { NextResponse } from "next/server";
import {
  getErrorMessage,
  getTripoApiKey,
  getTripoTask,
  hasTripoApiKey,
  logTripoDebug,
} from "@/lib/tripo-client";
import { normalize3DTaskStatus } from "@/lib/tripo-3d";
import {
  buildModelStoragePath,
  getSupabaseAdmin,
  isDurableStorageConfigured,
  SUPABASE_3D_BUCKET,
} from "@/lib/supabase-admin";

export const runtime = "nodejs";
// One-time copy of the completed model (download from Tripo + upload to Supabase).
export const maxDuration = 60;

type StoreBody = {
  taskId?: string;
  jobId?: string;
  userId?: string | null;
  guestId?: string | null;
};

function contentTypeFor(ext: string): string {
  if (ext === "glb") return "model/gltf-binary";
  if (ext === "gltf") return "model/gltf+json";
  return "application/octet-stream";
}

export async function POST(request: Request) {
  let body: StoreBody;
  try {
    body = (await request.json()) as StoreBody;
  } catch {
    return NextResponse.json(
      { success: false, durableModelStatus: "failed", message: "Invalid request body." },
      { status: 400 }
    );
  }

  const taskId = (body.taskId || "").trim();
  const jobId = (body.jobId || "").trim();
  if (!taskId || !jobId) {
    return NextResponse.json(
      { success: false, durableModelStatus: "failed", message: "taskId and jobId are required." },
      { status: 400 }
    );
  }

  // Durable storage is optional — never fail the generation just because it isn't
  // set up. The client keeps the temporary Tripo URL as a fallback.
  if (!isDurableStorageConfigured()) {
    return NextResponse.json(
      {
        success: false,
        durableModelStatus: "failed",
        message:
          "Durable storage is not configured. Add SUPABASE_SERVICE_ROLE_KEY (server-side) and create the private 'wardrobe-3d-models' bucket.",
      },
      { status: 200 }
    );
  }
  if (!hasTripoApiKey()) {
    return NextResponse.json(
      { success: false, durableModelStatus: "failed", message: "Tripo is not configured." },
      { status: 200 }
    );
  }

  try {
    // Re-fetch the task so we use a FRESH signed Tripo URL (still valid now).
    const task = await getTripoTask(getTripoApiKey(), taskId);
    const normalized = normalize3DTaskStatus(task);
    if (normalized.status !== "completed" || !normalized.modelUrl) {
      return NextResponse.json(
        {
          success: false,
          durableModelStatus: "failed",
          message: "The Tripo 3D model is not completed yet, so it can't be stored.",
        },
        { status: 200 }
      );
    }

    const ext = normalized.modelFormat || "glb";
    const path = buildModelStoragePath({
      userId: body.userId,
      guestId: body.guestId,
      jobId,
      ext,
    });
    const admin = getSupabaseAdmin();
    if (!admin) {
      return NextResponse.json(
        { success: false, durableModelStatus: "failed", message: "Storage client unavailable." },
        { status: 200 }
      );
    }

    const dir = path.slice(0, path.lastIndexOf("/"));
    const fileName = path.slice(path.lastIndexOf("/") + 1);

    // Idempotent: if already uploaded, don't download/upload again.
    const { data: existing } = await admin.storage.from(SUPABASE_3D_BUCKET).list(dir);
    if (existing?.some((entry) => entry.name === fileName)) {
      logTripoDebug("durable copy: already stored", { jobId, path });
      return NextResponse.json({
        success: true,
        durableModelStatus: "stored",
        durableModelBucket: SUPABASE_3D_BUCKET,
        durableModelPath: path,
        durableModelStoredAt: new Date().toISOString(),
        resultModelFormat: ext,
        alreadyStored: true,
      });
    }

    // Download from Tripo (server-side — no CORS) before the signed URL expires.
    const download = await fetch(normalized.modelUrl);
    if (!download.ok) {
      return NextResponse.json(
        {
          success: false,
          durableModelStatus: "failed",
          durableModelError: `Tripo download failed (${download.status}).`,
          message: "Model generated, but permanent storage failed (download).",
        },
        { status: 200 }
      );
    }
    const buffer = Buffer.from(await download.arrayBuffer());

    const { error: uploadError } = await admin.storage
      .from(SUPABASE_3D_BUCKET)
      .upload(path, buffer, { contentType: contentTypeFor(ext), upsert: true });

    if (uploadError) {
      // Bucket missing / permission / quota — honest failure, keep Tripo fallback.
      console.error("[3d-store] Supabase upload failed", uploadError.message);
      return NextResponse.json(
        {
          success: false,
          durableModelStatus: "failed",
          durableModelError: uploadError.message,
          message:
            "Model generated, but permanent storage failed. The temporary model link may expire. (Check the 'wardrobe-3d-models' bucket exists.)",
        },
        { status: 200 }
      );
    }

    logTripoDebug("durable copy: stored", { jobId, bucket: SUPABASE_3D_BUCKET, path, bytes: buffer.length });

    return NextResponse.json({
      success: true,
      durableModelStatus: "stored",
      durableModelBucket: SUPABASE_3D_BUCKET,
      durableModelPath: path,
      durableModelStoredAt: new Date().toISOString(),
      resultModelFormat: ext,
    });
  } catch (error) {
    const message = getErrorMessage(error);
    console.error("[3d-store] error", message);
    return NextResponse.json(
      {
        success: false,
        durableModelStatus: "failed",
        durableModelError: message,
        message: "Model generated, but permanent storage failed.",
      },
      { status: 200 }
    );
  }
}
