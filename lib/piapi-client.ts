/**
 * SERVER-ONLY PiAPI client for Kling Virtual Try-On (2D outfit preview).
 *
 * PIAPI_KEY is read here and sent as the `x-api-key` header. It is never exposed
 * to the browser (not a NEXT_PUBLIC_ var) and never logged. Imported only by the
 * Node-runtime /api/try-on route.
 *
 * Docs assumed:
 *   POST /api/v1/task           { model:"kling", task_type:"ai_try_on", input:{...} } -> { data:{ task_id } }
 *   GET  /api/v1/task/{task_id}  -> { data:{ status, output } }
 * Output parsing is defensive (the exact field shape can vary), and the raw task
 * is logged in development if no image URL is found so the shape can be confirmed.
 */
const PIAPI_BASE = "https://api.piapi.ai/api/v1";

export function getPiapiKey(): string {
  return process.env.PIAPI_KEY?.trim() || "";
}

export function hasPiapiKey(): boolean {
  const key = getPiapiKey();
  return Boolean(key) && !key.includes("your_piapi");
}

/** Dev-only: log whether the key is present (never the value). */
export function logPiapiConfigPresence(label = "piapi config"): void {
  if (process.env.NODE_ENV === "production") return;
  console.log(`[piapi] ${label}`, { PIAPI_KEY_PRESENT: hasPiapiKey() });
}

export class PiapiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(`PiAPI ${status}: ${message}`);
    this.name = "PiapiError";
    this.status = status;
    this.body = body;
  }
}

type PiapiEnvelope = { code?: number; message?: string; data?: Record<string, unknown> };

async function piapiFetch(path: string, init: RequestInit): Promise<PiapiEnvelope> {
  const res = await fetch(`${PIAPI_BASE}${path}`, {
    ...init,
    headers: {
      "x-api-key": getPiapiKey(),
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body: PiapiEnvelope | string;
  try {
    body = JSON.parse(text) as PiapiEnvelope;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const msg = (typeof body === "object" && body?.message) || res.statusText || "request failed";
    throw new PiapiError(res.status, String(msg), body);
  }
  // PiAPI wraps responses in { code, data, message }; code 200 = success.
  if (typeof body === "object" && typeof body.code === "number" && body.code !== 200) {
    throw new PiapiError(body.code, String(body.message || "PiAPI error"), body);
  }
  return typeof body === "object" ? body : { data: {} };
}

export type KlingTryOnInput = {
  model_input: string;
  upper_input?: string;
  lower_input?: string;
};

/** Create a Kling ai_try_on task and return its task id. */
export async function createPiapiKlingTryOnTask(input: KlingTryOnInput): Promise<string> {
  const body = await piapiFetch("/task", {
    method: "POST",
    body: JSON.stringify({ model: "kling", task_type: "ai_try_on", input }),
  });
  const data = (body.data || {}) as Record<string, unknown>;
  const taskId = (data.task_id || data.id) as string | undefined;
  if (!taskId) throw new PiapiError(502, "PiAPI did not return a task id", body);
  return taskId;
}

export async function getPiapiTask(taskId: string): Promise<Record<string, unknown>> {
  const body = await piapiFetch(`/task/${encodeURIComponent(taskId)}`, { method: "GET" });
  return (body.data || {}) as Record<string, unknown>;
}

export type PiapiStatus = "pending" | "processing" | "completed" | "failed";

export function normalizePiapiStatus(task: Record<string, unknown>): PiapiStatus {
  const s = String(task.status || "").toLowerCase();
  if (["completed", "success", "succeed", "succeeded", "finished"].includes(s)) return "completed";
  if (["failed", "error", "cancelled", "canceled"].includes(s)) return "failed";
  if (["processing", "running", "staged", "in_progress"].includes(s)) return "processing";
  return "pending";
}

/** Defensively pull the first http(s) image URL out of a completed task. */
export function extractPiapiImageUrl(task: Record<string, unknown>): string {
  const out = (task.output || {}) as Record<string, unknown>;
  const works = (out.works as Array<Record<string, unknown>> | undefined) || [];
  const firstWorkImage = (works[0]?.image || {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    out.image_url,
    out.image,
    out.url,
    firstWorkImage.resource_without_watermark,
    firstWorkImage.resource,
    works[0]?.url,
    Array.isArray(out.images) ? out.images[0] : undefined,
    Array.isArray(out.image_urls) ? out.image_urls[0] : undefined,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && /^https?:\/\//.test(c)) return c;
  }
  return "";
}

/** Poll until the task completes/fails or the timeout elapses. */
export async function pollPiapiTask(
  taskId: string,
  { intervalMs = 3000, timeoutMs = 52000 }: { intervalMs?: number; timeoutMs?: number } = {}
): Promise<{ url: string; task: Record<string, unknown> }> {
  const start = Date.now();
  let last: Record<string, unknown> = {};
  while (Date.now() - start < timeoutMs) {
    last = await getPiapiTask(taskId);
    const status = normalizePiapiStatus(last);
    if (status === "completed") {
      const url = extractPiapiImageUrl(last);
      if (!url) {
        if (process.env.NODE_ENV !== "production") {
          console.log("[piapi] completed but no image url — output keys:", Object.keys((last.output as object) || {}));
        }
        throw new PiapiError(502, "Try-on completed but no image URL was returned.", last);
      }
      return { url, task: last };
    }
    if (status === "failed") {
      const err = (last.error as { message?: string } | undefined)?.message || "Virtual try-on failed.";
      throw new PiapiError(502, err, last);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new PiapiError(504, "Virtual try-on is taking longer than expected. Please try again.", last);
}
