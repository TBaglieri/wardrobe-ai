import { NextResponse } from "next/server";
import {
  describeTripoReason,
  getErrorMessage,
  getTripoApiKey,
  hasTripoApiKey,
  logTripoDebug,
  TripoApiError,
  tripoKeyFingerprint,
  TRIPO_KEY_SETUP_HINT,
} from "@/lib/tripo-client";
import { createTripo3DTask } from "@/lib/tripo-3d";
import { getUserFromRequest } from "@/lib/auth-server";

export const runtime = "nodejs";
// Returns quickly: one image upload + one Tripo "create task" call (no polling).
// Stays well under the Vercel Hobby 60s cap — the long reconstruction happens
// asynchronously and is observed via GET /api/3d/jobs/[taskId]/status.
export const maxDuration = 60;

type StartBody = {
  source2DResultId?: string;
  sourceImageUrl?: string;
  imageUrl?: string;
  outfitMetadata?: { categories?: string[]; itemIds?: string[] };
  styleNotes?: string;
  modelPreferences?: Record<string, unknown>;
};

export async function POST(request: Request) {
  try {
    // Registered users only — guests cannot generate 3D. Enforced server-side so
    // hiding the button in the UI is not the only protection. Checked BEFORE any
    // Tripo work so no provider call happens for guests/unauthenticated requests.
    const authedUser = await getUserFromRequest(request);
    if (!authedUser) {
      return NextResponse.json(
        {
          success: false,
          provider: "tripo",
          needsAccount: true,
          message: "Create an account to generate 3D models.",
        },
        { status: 401 }
      );
    }

    if (!hasTripoApiKey()) {
      return NextResponse.json(
        {
          success: false,
          provider: "tripo",
          needsApiKey: true,
          message:
            `Tripo 3D generation is not configured. ${TRIPO_KEY_SETUP_HINT}`,
        },
        { status: 400 }
      );
    }

    const apiKey = getTripoApiKey();
    const body = (await request.json()) as StartBody;
    const sourceImageUrl = (body.sourceImageUrl || body.imageUrl || "").trim();

    // 3D MUST be built from a finished 2D look — never a generic fallback.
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

    logTripoDebug("3D job start", {
      hasSourceImage: true,
      source2DResultId: body.source2DResultId || null,
      outfitCategories: body.outfitMetadata?.categories || [],
      styleNotesLength: (body.styleNotes || "").length,
      modelPreferencesProvided: Boolean(body.modelPreferences),
      keyFingerprint: tripoKeyFingerprint(),
    });

    // Create the Tripo task and return immediately with its task id.
    const { taskId, fileType } = await createTripo3DTask(apiKey, sourceImageUrl);

    return NextResponse.json({
      success: true,
      job: {
        // The client tracks jobs by its own local id + the tripoTaskId below;
        // the server stays stateless (no job store needed for Hobby).
        provider: "tripo",
        type: "3d",
        status: "generating",
        tripoTaskId: taskId,
        source2DResultId: body.source2DResultId || null,
        fileType,
        createdAt: new Date().toISOString(),
      },
      message: "3D generation started. Poll the status endpoint for completion.",
    });
  } catch (error) {
    const message = getErrorMessage(error);
    const reason = error instanceof TripoApiError ? error.reason : "error";
    const status = error instanceof TripoApiError ? error.status : 500;
    const hint = describeTripoReason(reason);

    console.error("[Tripo] 3D start route error", {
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
        // No Tripo task was created, so the caller must NOT consume a usage credit.
        message: hint
          ? `Could not start Tripo 3D generation: ${message} — ${hint}`
          : `Could not start Tripo 3D generation: ${message}`,
      },
      { status: httpStatus }
    );
  }
}
