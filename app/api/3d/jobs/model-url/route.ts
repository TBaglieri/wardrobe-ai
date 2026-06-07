import { NextResponse } from "next/server";
import { getErrorMessage, getTripoApiKey, getTripoTask, hasTripoApiKey } from "@/lib/tripo-client";
import { normalize3DTaskStatus } from "@/lib/tripo-3d";
import {
  getSupabaseAdmin,
  isDurableStorageConfigured,
  isValidModelPath,
  SUPABASE_3D_BUCKET,
} from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const maxDuration = 30;

const SIGNED_URL_TTL = 60 * 60; // 1 hour

/**
 * GET /api/3d/jobs/model-url?path=<durablePath>&taskId=<tripoTaskId>
 *
 * Resolves a fresh, loadable URL for a completed 3D model:
 *  1. durable Supabase object  → a fresh signed URL (source "supabase")
 *  2. else the temporary Tripo URL (source "tripo-temporary")
 *  3. else a clear "unavailable" error
 *
 * The SUPABASE_SERVICE_ROLE_KEY stays server-side; the browser only ever gets the
 * resulting time-limited signed URL.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const path = (searchParams.get("path") || "").trim();
  const taskId = (searchParams.get("taskId") || "").trim();

  // 1) Durable Supabase copy (preferred).
  if (path && isDurableStorageConfigured()) {
    if (!isValidModelPath(path)) {
      return NextResponse.json(
        { success: false, message: "Invalid model path." },
        { status: 400 }
      );
    }
    try {
      const admin = getSupabaseAdmin();
      const { data, error } = await admin!.storage
        .from(SUPABASE_3D_BUCKET)
        .createSignedUrl(path, SIGNED_URL_TTL);
      if (!error && data?.signedUrl) {
        return NextResponse.json({
          success: true,
          modelUrl: data.signedUrl,
          source: "supabase",
          expiresIn: SIGNED_URL_TTL,
        });
      }
      // fall through to Tripo if signing failed
    } catch (error) {
      console.error("[3d-model-url] sign failed", getErrorMessage(error));
      // fall through to Tripo
    }
  }

  // 2) Temporary Tripo URL fallback.
  if (taskId && hasTripoApiKey()) {
    try {
      const task = await getTripoTask(getTripoApiKey(), taskId);
      const normalized = normalize3DTaskStatus(task);
      if (normalized.status === "completed" && normalized.modelUrl) {
        return NextResponse.json({
          success: true,
          modelUrl: normalized.modelUrl,
          source: "tripo-temporary",
          expiresIn: null,
        });
      }
    } catch (error) {
      console.error("[3d-model-url] tripo lookup failed", getErrorMessage(error));
    }
  }

  // 3) Nothing usable.
  return NextResponse.json(
    {
      success: false,
      message:
        "3D model file is unavailable. The temporary provider link expired before it was copied to storage.",
    },
    { status: 404 }
  );
}
