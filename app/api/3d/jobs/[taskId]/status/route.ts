import { NextResponse } from "next/server";
import {
  getErrorMessage,
  getTripoApiKey,
  getTripoTask,
  hasTripoApiKey,
  logTripoDebug,
} from "@/lib/tripo-client";
import { normalize3DTaskStatus } from "@/lib/tripo-3d";

export const runtime = "nodejs";
// A single quick Tripo status read — returns in well under a second.
export const maxDuration = 30;

/**
 * GET /api/3d/jobs/[taskId]/status
 *
 * `taskId` is the Tripo task id returned by /api/3d/jobs/start. The app stores
 * 3D jobs client-side (localStorage + IndexedDB) and polls this endpoint with
 * the saved task id, so the server stays stateless and fast (Vercel Hobby safe).
 * When Supabase becomes the job store, a route can load the row by its own id,
 * read `tripo_task_id`, and reuse normalize3DTaskStatus unchanged.
 */
export async function GET(
  _request: Request,
  ctx: { params: Promise<{ taskId: string }> }
) {
  const { taskId } = await ctx.params;

  if (!hasTripoApiKey()) {
    return NextResponse.json(
      {
        success: false,
        transient: false,
        provider: "tripo",
        message:
          "Tripo 3D generation is not configured. Add TRIPO_SECRET_KEY and TRIPO_CLIENT_ID to .env.local.",
      },
      { status: 400 }
    );
  }

  if (!taskId) {
    return NextResponse.json(
      { success: false, transient: false, message: "Missing Tripo task id." },
      { status: 400 }
    );
  }

  try {
    const apiKey = getTripoApiKey();
    const task = await getTripoTask(apiKey, taskId);
    const normalized = normalize3DTaskStatus(task);

    if (
      normalized.status === "failed" &&
      /no model URL/i.test(normalized.error || "") &&
      process.env.NODE_ENV !== "production"
    ) {
      logTripoDebug("3D completed without a model url", {
        taskId,
        outputKeys: task.output ? Object.keys(task.output) : [],
      });
    }

    return NextResponse.json({
      success: true,
      job: {
        tripoTaskId: taskId,
        provider: "tripo",
        status: normalized.status,
        progress: normalized.progress,
        resultModelUrl: normalized.modelUrl || undefined,
        resultModelFormat: normalized.modelFormat || undefined,
        thumbnailUrl: normalized.thumbnailUrl || undefined,
        error: normalized.error || undefined,
        updatedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    // Transient read failure (network/5xx). Tell the client to KEEP the job in
    // its current state and retry on the next poll — never false-fail a running
    // job just because one status read failed. A real Tripo failure comes back
    // above as job.status === "failed" with success: true.
    logTripoDebug("3D status poll error (transient)", {
      taskId,
      message: getErrorMessage(error),
    });
    return NextResponse.json(
      {
        success: false,
        transient: true,
        provider: "tripo",
        message: getErrorMessage(error),
      },
      { status: 200 }
    );
  }
}
