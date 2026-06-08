/**
 * SERVER-ONLY FASHN API client for the 2D "AI Outfit Preview" (Product-to-Model).
 *
 * FASHN_API_KEY is read here and sent as a Bearer token. Never exposed to the
 * browser (not NEXT_PUBLIC_), never logged. Imported only by the Node-runtime
 * /api/2d/generate route.
 *
 * Assumed API (verify against FASHN docs — the model_name + input field names are
 * configurable via env so they can be corrected without a code change):
 *   POST /v1/run            { model_name, inputs:{ prompt, ... } } -> { id }
 *   GET  /v1/status/{id}     -> { status, output: [url] | {...} }
 * Output parsing is defensive and logs the raw shape in dev if no URL is found.
 */
const FASHN_BASE = "https://api.fashn.ai/v1";

export function getFashnKey(): string {
  return process.env.FASHN_API_KEY?.trim() || "";
}

export function hasFashnKey(): boolean {
  const key = getFashnKey();
  return Boolean(key) && !key.includes("your_fashn");
}

export function logFashnConfigPresence(label = "fashn config"): void {
  if (process.env.NODE_ENV === "production") return;
  console.log(`[fashn] ${label}`, {
    FASHN_API_KEY_PRESENT: hasFashnKey(),
    modelName: process.env.FASHN_MODEL_NAME?.trim() || "product-to-model",
  });
}

export class FashnError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(`FASHN ${status}: ${message}`);
    this.name = "FashnError";
    this.status = status;
    this.body = body;
  }
}

async function fashnFetch(path: string, init: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(`${FASHN_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${getFashnKey()}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  const obj = (typeof body === "object" && body ? body : {}) as Record<string, unknown>;
  if (!res.ok) {
    const err = (obj.error as { message?: string } | undefined)?.message || (obj.message as string) || res.statusText;
    throw new FashnError(res.status, String(err || "request failed"), body);
  }
  return obj;
}

export type FashnRunInput = {
  prompt: string;
  productImages: string[]; // up to 2 direct reference image URLs
  mode?: string; // cheap testing default = "performance" (fast)
};

/** Create a FASHN product-to-model run and return its id. */
export async function createFashnRun(input: FashnRunInput): Promise<string> {
  const modelName = process.env.FASHN_MODEL_NAME?.trim() || "product-to-model";
  const inputs: Record<string, unknown> = {
    prompt: input.prompt,
    // Cheap testing knobs (fast + 1K). Field names per FASHN docs; safe extras.
    mode: input.mode || "performance",
    output_format: "png",
    num_samples: 1,
  };
  if (input.productImages[0]) inputs.product_image = input.productImages[0];
  if (input.productImages[1]) inputs.product_image_2 = input.productImages[1];

  const body = await fashnFetch("/run", {
    method: "POST",
    body: JSON.stringify({ model_name: modelName, inputs }),
  });
  const data = (body.data as Record<string, unknown>) || body;
  const id = (data.id || body.id) as string | undefined;
  if (!id) throw new FashnError(502, "FASHN did not return a run id", body);
  return id;
}

export async function getFashnStatus(id: string): Promise<Record<string, unknown>> {
  return fashnFetch(`/status/${encodeURIComponent(id)}`, { method: "GET" });
}

export type FashnStatus = "pending" | "processing" | "completed" | "failed";

export function normalizeFashnStatus(status: Record<string, unknown>): FashnStatus {
  const s = String(status.status || "").toLowerCase();
  if (["completed", "succeeded", "success"].includes(s)) return "completed";
  if (["failed", "error", "canceled", "cancelled"].includes(s)) return "failed";
  if (["processing", "in_progress", "running", "starting", "in_queue", "queued"].includes(s))
    return "processing";
  return "pending";
}

/** Defensively pull the first http(s) image URL from a completed FASHN status. */
export function extractFashnImageUrl(status: Record<string, unknown>): string {
  const out = status.output as unknown;
  if (Array.isArray(out)) {
    const first = out.find((u) => typeof u === "string" && /^https?:\/\//.test(u));
    if (typeof first === "string") return first;
  }
  const outObj = (typeof out === "object" && out ? out : {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    (status.output_url as unknown),
    (status.image_url as unknown),
    outObj.image_url,
    outObj.url,
    Array.isArray(outObj.images) ? outObj.images[0] : undefined,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && /^https?:\/\//.test(c)) return c;
  }
  return "";
}

export async function pollFashnRun(
  id: string,
  { intervalMs = 3000, timeoutMs = 42000 }: { intervalMs?: number; timeoutMs?: number } = {}
): Promise<{ url: string; status: Record<string, unknown> }> {
  const start = Date.now();
  let last: Record<string, unknown> = {};
  while (Date.now() - start < timeoutMs) {
    last = await getFashnStatus(id);
    const status = normalizeFashnStatus(last);
    if (status === "completed") {
      const url = extractFashnImageUrl(last);
      if (!url) {
        if (process.env.NODE_ENV !== "production") {
          console.log("[fashn] completed but no image url — status keys:", Object.keys(last));
        }
        throw new FashnError(502, "Generation completed but no image URL was returned.", last);
      }
      return { url, status: last };
    }
    if (status === "failed") {
      const err = (last.error as { message?: string } | undefined)?.message || "Generation failed.";
      throw new FashnError(502, err, last);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new FashnError(504, "AI outfit preview is taking longer than expected. Please try again.", last);
}
