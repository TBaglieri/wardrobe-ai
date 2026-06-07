/**
 * Shared Tripo REST client primitives.
 *
 * The app uses Tripo for BOTH 2D image generation (`/api/try-on`) and 3D model
 * generation (async: `/api/3d/jobs/start` + `/api/3d/jobs/[taskId]/status`).
 * This module is the single source of truth for:
 *   - resolving the API key (TRIPO_SECRET_KEY, with TRIPO_API_KEY as a legacy
 *     backward-compatible alias),
 *   - calling the Tripo OpenAPI,
 *   - uploading reference/source images,
 *   - creating + polling tasks,
 *   - turning raw provider failures into actionable, human-readable reasons.
 *
 * SECURITY: never log the API key, Authorization header, or any secret. The
 * debug logger below only emits a short, non-reversible fingerprint.
 */

export const TRIPO_BASE_URL = "https://api.tripo3d.ai/v2/openapi";

/**
 * Resolve the Tripo OpenAPI secret key.
 * Preference order (standardize on TRIPO_SECRET_KEY going forward):
 *   1. TRIPO_SECRET_KEY  (preferred)
 *   2. TRIPO_API_KEY     (legacy alias, still supported so old setups work)
 * TRIPO_CLIENT_ID is only needed for Tripo's OAuth / realtime websocket flow,
 * NOT for these server-side REST calls, so it is intentionally not required here.
 */
export function getTripoApiKey(): string {
  const key =
    process.env.TRIPO_SECRET_KEY?.trim() ||
    process.env.TRIPO_API_KEY?.trim() ||
    "";
  return key;
}

/** True when a usable, non-placeholder Tripo key is configured. */
export function hasTripoApiKey(): boolean {
  const key = getTripoApiKey();
  return Boolean(key) && !key.includes("your_tripo") && !key.includes("your_secret");
}

/** Short, non-reversible fingerprint for safe logging (never the full key). */
export function tripoKeyFingerprint(): string | null {
  const key = getTripoApiKey();
  if (!key) return null;
  return `${key.slice(0, 4)}...${key.slice(-4)} (len ${key.length})`;
}

/**
 * Accurate setup hint for a missing/invalid Tripo key — covers BOTH local
 * (.env.local) and Vercel, and calls out the case-sensitive name. The #1 cause
 * of a false "missing key" in production is naming the Vercel variable
 * `Tripo_Secret_Key` instead of `TRIPO_SECRET_KEY` (env names are case-sensitive).
 * Note: only the SECRET key is required for REST calls; TRIPO_CLIENT_ID is optional.
 */
export const TRIPO_KEY_SETUP_HINT =
  "Set TRIPO_SECRET_KEY (or the legacy alias TRIPO_API_KEY) to your Tripo OpenAPI key (starts with tsk_). " +
  "Locally: add it to .env.local and restart the dev server. " +
  "On Vercel: Project → Settings → Environment Variables using the EXACT all-caps name TRIPO_SECRET_KEY (names are case-sensitive), then redeploy.";

/**
 * Dev-only: log which Tripo env vars are present (never their values). Makes a
 * name/case mistake obvious — e.g. PRESENT:false when a key "looks set" means the
 * variable name is wrong.
 */
export function logTripoConfigPresence(label = "config presence"): void {
  if (process.env.NODE_ENV === "production") return;
  const secret = process.env.TRIPO_SECRET_KEY?.trim() || "";
  const apiKey = process.env.TRIPO_API_KEY?.trim() || "";
  const clientId = process.env.TRIPO_CLIENT_ID?.trim() || "";
  const resolved = secret || apiKey;
  logTripoDebug(label, {
    TRIPO_SECRET_KEY_PRESENT: Boolean(secret),
    TRIPO_API_KEY_PRESENT: Boolean(apiKey),
    TRIPO_CLIENT_ID_PRESENT: Boolean(clientId),
    TRIPO_SECRET_SOURCE: secret ? "TRIPO_SECRET_KEY" : apiKey ? "TRIPO_API_KEY" : "missing",
    TRIPO_SECRET_LOOKS_VALID: resolved.startsWith("tsk_"),
    TRIPO_CLIENT_ID_PRESENT_AND_VALID: Boolean(clientId) && clientId.startsWith("tcli_"),
  });
}

export type TripoResponse<T> = {
  code?: number;
  data?: T;
  message?: string;
  suggestion?: string;
};

export class TripoApiError extends Error {
  body: unknown;
  status: number;
  traceId: string;
  reason: string;

  constructor(status: number, statusText: string, body: unknown, traceId: string) {
    const normalized = normalizeTripoError(body) || statusText;
    super(`Tripo returned ${status}: ${normalized}${traceId ? ` (trace ${traceId})` : ""}`);
    this.name = "TripoApiError";
    this.body = body;
    this.status = status;
    this.traceId = traceId;
    this.reason = classifyTripoFailure(status, normalized);
  }
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function normalizeTripoError(body: unknown): string {
  if (typeof body === "string") return body;
  if (!body || typeof body !== "object") return "";

  const record = body as Record<string, unknown>;
  const parts = [
    typeof record.code === "number" ? `code ${record.code}` : "",
    typeof record.message === "string" ? record.message : "",
    typeof record.suggestion === "string" ? record.suggestion : "",
  ].filter(Boolean);

  return parts.length ? parts.join(": ") : JSON.stringify(record);
}

/** Map a raw failure to an actionable reason so the UI shows the real cause. */
export function classifyTripoFailure(status: number, message: string): string {
  const lower = message.toLowerCase();

  if (
    lower.includes("billing hard limit") ||
    lower.includes("billing_hard_limit") ||
    lower.includes("hard limit has been reached")
  ) {
    return "openai_backend_billing_limit";
  }
  if (lower.includes("insufficient") && lower.includes("credit")) {
    return "tripo_insufficient_credits";
  }
  if (status === 401 || status === 403 || lower.includes("unauthorized") || lower.includes("api key")) {
    return "auth";
  }
  if (status === 429 || lower.includes("rate limit") || lower.includes("too many")) {
    return "rate_limit";
  }
  return "provider_error";
}

/** Human-readable hint for a classified failure reason. */
export function describeTripoReason(reason: string): string {
  switch (reason) {
    case "openai_backend_billing_limit":
      return "An OpenAI-backed image model hit its OpenAI billing hard limit (this is NOT your Tripo balance). Use a Tripo-native model.";
    case "tripo_insufficient_credits":
      return "Your Tripo API credit balance is exhausted. Top up API credits at platform.tripo3d.ai (API credits are separate from website credits).";
    case "auth":
      return "Tripo rejected the API key. Confirm TRIPO_SECRET_KEY is the OpenAPI key (starts with tsk_) for the correct workspace.";
    case "rate_limit":
      return "Tripo rate limit / concurrent task limit reached. Wait a moment and retry.";
    default:
      return "";
  }
}

/** Secret-free structured debug logger. */
export function logTripoDebug(label: string, data: Record<string, unknown>) {
  console.log(`[Tripo] ${label} ${JSON.stringify(data)}`);
}

/** Resolve a data: URL or http(s) URL into raw image bytes. */
export async function getImageBuffer(imageUrl: string, label: string): Promise<Buffer> {
  if (imageUrl.startsWith("blob:")) {
    throw new Error(`${label} is a browser blob: URL that the server cannot read.`);
  }

  if (imageUrl.startsWith("data:")) {
    const match = imageUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      throw new Error(`${label} is not a valid base64 image.`);
    }
    return Buffer.from(match[2], "base64");
  }

  const response = await fetch(imageUrl);
  if (!response.ok) {
    throw new Error(`Could not fetch ${label}: ${response.status} ${response.statusText}`);
  }
  const mimeType = response.headers.get("content-type") || "image/png";
  if (!mimeType.startsWith("image/")) {
    throw new Error(`${label} did not resolve to an image.`);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function tripoFetch<T>(
  path: string,
  apiKey: string,
  init: RequestInit = {},
  logPayload?: unknown
): Promise<T> {
  const url = `${TRIPO_BASE_URL}${path}`;
  logTripoDebug("request", {
    method: init.method || "GET",
    payload: logPayload ?? null,
    url,
  });

  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(init.headers || {}),
    },
  });
  const traceId = response.headers.get("X-Tripo-Trace-ID") || "";
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = text;
  }

  logTripoDebug("response", {
    body: response.ok ? "ok" : body,
    status: response.status,
    traceId,
    url,
  });

  if (!response.ok) {
    throw new TripoApiError(response.status, response.statusText, body, traceId);
  }

  return body as T;
}

export type TripoFileReference = { file_token: string; type: string };

/** Upload PNG/JPEG bytes to Tripo and return its image token. */
export async function uploadImageBufferToTripo(
  apiKey: string,
  bytes: Buffer,
  label: string,
  mimeType: "image/png" | "image/jpeg" = "image/png"
): Promise<TripoFileReference> {
  const ext = mimeType === "image/jpeg" ? "jpg" : "png";
  const fileName = `${label.replace(/[^a-z0-9-]/gi, "-").slice(0, 32) || "image"}.${ext}`;
  const formData = new FormData();
  formData.append("file", new Blob([new Uint8Array(bytes)], { type: mimeType }), fileName);

  const body = await tripoFetch<TripoResponse<{ image_token?: string; file_token?: string }>>(
    "/upload",
    apiKey,
    { body: formData, method: "POST" },
    { fileName, mimeType }
  );
  const token = body.data?.image_token || body.data?.file_token;
  if (!token) {
    throw new Error(`Tripo upload did not return an image token for ${label}.`);
  }
  return { file_token: token, type: ext };
}

/** Create a Tripo task and return its task id. */
export async function createTripoTask(
  apiKey: string,
  payload: Record<string, unknown>,
  logPayload?: unknown
): Promise<string> {
  const body = await tripoFetch<TripoResponse<{ task_id?: string }>>(
    "/task",
    apiKey,
    {
      body: JSON.stringify(payload),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    },
    logPayload ?? payload
  );

  if (body.code !== 0 || !body.data?.task_id) {
    throw new Error(normalizeTripoError(body) || "Tripo did not return a task id.");
  }
  logTripoDebug("task created", { taskId: body.data.task_id, type: payload.type });
  return body.data.task_id;
}

export type TripoTaskData = {
  consumed_credit?: number;
  consumed_credits?: number;
  create_time?: number;
  error_code?: number;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  progress?: number;
  queuing_num?: number;
  running_left_time?: number;
  status?: string;
  task_id?: string;
  type?: string;
};

export async function getTripoTask(apiKey: string, taskId: string): Promise<TripoTaskData> {
  const body = await tripoFetch<TripoResponse<TripoTaskData>>(
    `/task/${taskId}`,
    apiKey,
    { headers: { "Content-Type": "application/json" }, method: "GET" }
  );
  if (body.code !== 0 || !body.data) {
    throw new Error(normalizeTripoError(body) || `Could not read Tripo task ${taskId}.`);
  }
  return body.data;
}

const TERMINAL_FAILURES = new Set([
  "failed",
  "banned",
  "expired",
  "cancelled",
  "canceled",
  "unknown",
]);

/**
 * Poll a Tripo task until `extractResult` returns a truthy value (the asset is
 * ready) or the task fails / times out. Generic over 2D images and 3D models.
 */
export async function pollTripoTask<TResult>(
  apiKey: string,
  taskId: string,
  extractResult: (task: TripoTaskData) => TResult | "",
  opts: { intervalMs?: number; timeoutMs?: number; label?: string } = {}
): Promise<{ task: TripoTaskData; result: TResult }> {
  const intervalMs = opts.intervalMs ?? 3000;
  const timeoutMs = opts.timeoutMs ?? 170 * 1000;
  const label = opts.label || "task";
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const task = await getTripoTask(apiKey, taskId);
    const status = (task.status || "unknown").toLowerCase();
    const result = extractResult(task);

    logTripoDebug("task status", {
      taskId,
      status,
      progress: task.progress,
      outputKeys: task.output ? Object.keys(task.output) : [],
      consumedCredit: task.consumed_credit ?? task.consumed_credits ?? null,
    });

    if (result) {
      if (["success", "succeeded", "completed"].includes(status) || (task.progress || 0) >= 100) {
        return { task, result: result as TResult };
      }
    }

    if (TERMINAL_FAILURES.has(status)) {
      throw new Error(
        `Tripo ${label} ${status}${task.error_code ? ` with code ${task.error_code}` : ""}.`
      );
    }

    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(`Tripo ${label} is taking longer than expected. Please try again.`);
}
