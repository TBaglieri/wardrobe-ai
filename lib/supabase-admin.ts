/**
 * SERVER-ONLY Supabase admin client for durable 3D model storage.
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY, which must NEVER reach the browser. This module
 * is only imported by API route handlers (Node runtime). The service-role key is
 * a non-`NEXT_PUBLIC_` env var, so Next never bundles it into client code; if this
 * module were ever imported client-side the key would simply be undefined and
 * `isDurableStorageConfigured()` would return false (no leak).
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { normalizeSupabaseUrl } from "@/lib/supabase-url";

export const SUPABASE_3D_BUCKET = "wardrobe-3d-models";

// Bucket for 2D try-on inputs + composited product boards. Defaults to
// "wardrobe-clothing" (overridable via env); if it doesn't exist it is created
// (private) on first use, falling back to a known-good bucket. See resolveTryonBucket.
export const SUPABASE_TRYON_BUCKET = process.env.SUPABASE_TRYON_BUCKET?.trim() || "wardrobe-clothing";

export function isDurableStorageConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

let cached: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isDurableStorageConfigured()) return null;
  if (cached) return cached;
  cached = createClient(
    normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL),
    (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim().replace(/^['"]|['"]$/g, ""),
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  return cached;
}

/** Reduce any identifier to safe path characters. */
export function safePathSegment(value: string | undefined | null, fallback: string): string {
  const cleaned = (value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return cleaned || fallback;
}

/**
 * Stable storage path for a job's model:
 *   logged-in: `${userId}/${jobId}/model.glb`
 *   guest:     `guest/${guestId}/${jobId}/model.glb`
 */
export function buildModelStoragePath(input: {
  userId?: string | null;
  guestId?: string | null;
  jobId: string;
  ext?: string;
}): string {
  const ext = ["glb", "gltf", "obj"].includes((input.ext || "").toLowerCase())
    ? (input.ext as string).toLowerCase()
    : "glb";
  const job = safePathSegment(input.jobId, "job");
  if (input.userId) {
    return `${safePathSegment(input.userId, "user")}/${job}/model.${ext}`;
  }
  return `guest/${safePathSegment(input.guestId, "anon")}/${job}/model.${ext}`;
}

/** A durable model path must look like `owner/.../model.ext` (no traversal). */
export function isValidModelPath(path: string): boolean {
  if (!path || path.includes("..") || path.startsWith("/")) return false;
  return /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)+\/model\.(glb|gltf|obj)$/.test(path);
}

/** Guarantee a safe image extension (no dot, no unsafe chars). */
function safeExtension(ext: string | undefined | null): string {
  const e = (ext || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return ["png", "webp", "jpg", "jpeg"].includes(e) ? e : "png";
}

/**
 * Build a safe, valid Supabase Storage OBJECT path (the key WITHIN a bucket).
 * Never includes the bucket name, never has a leading slash, double slashes,
 * empty/undefined segments, full URLs, or unsafe characters. Every segment is
 * sanitized; a missing id falls back to a random UUID.
 *
 *   buildSupabaseStoragePath({ userId, type:"product-boards", extension:"png" })
 *     -> "users/<id>/product-boards/<uuid>.png"
 *   buildSupabaseStoragePath({ guestId, type:"clothing", category:"Top", id, extension:"webp" })
 *     -> "guest/<id>/clothing/top/<id>.webp"
 */
export function buildSupabaseStoragePath(input: {
  userId?: string | null;
  guestId?: string | null;
  type: string;
  category?: string | null;
  id?: string | null;
  extension: string;
}): string {
  const segments: string[] = [];
  if (input.userId && input.userId.trim()) {
    segments.push("users", safePathSegment(input.userId, "user"));
  } else {
    segments.push("guest", safePathSegment(input.guestId, "") || randomUUID());
  }
  segments.push(safePathSegment(input.type, "misc"));
  if (input.category && input.category.trim()) {
    segments.push(safePathSegment(input.category, "item"));
  }
  const id = safePathSegment(input.id, "") || randomUUID();
  segments.push(`${id}.${safeExtension(input.extension)}`);

  const path = segments
    .map((s) => (s || "").trim())
    .filter((s) => s.length > 0)
    .join("/");

  // Final guard: a valid object key has no leading slash, no double slash, no
  // traversal, and is never a full URL.
  if (!path || path.startsWith("/") || path.includes("//") || path.includes("..") || /^[a-z]+:\/\//i.test(path)) {
    // Should be unreachable given the sanitization above, but never return junk.
    return `guest/${randomUUID()}/${safePathSegment(input.type, "misc")}/${randomUUID()}.${safeExtension(input.extension)}`;
  }
  return path;
}

/**
 * A URL is safe to hand to an external image API (FASHN) only if it is a real
 * https URL the service can fetch — not blob:, localhost, 127.0.0.1, or empty.
 */
export function isHostedHttpsUrl(url: string | undefined | null): boolean {
  const u = (url || "").trim();
  if (!u) return false;
  if (!u.startsWith("https://")) return false; // also excludes blob:, http:, data:, file:
  if (/(^https:\/\/)?(localhost|127\.0\.0\.1)(:|\/|$)/i.test(u)) return false;
  return true;
}

// Cache the resolved (existing-or-created) try-on bucket per server instance.
let ensuredTryonBucket: Promise<string> | null = null;

async function ensureTryonBucket(): Promise<string> {
  const admin = getSupabaseAdmin();
  if (!admin) {
    throw new Error("Supabase Storage is not configured (SUPABASE_SERVICE_ROLE_KEY).");
  }
  const preferred = SUPABASE_TRYON_BUCKET;
  try {
    const { data: list, error: listErr } = await admin.storage.listBuckets();
    if (listErr) throw listErr;
    const names = new Set((list || []).map((b) => b.name));
    if (names.has(preferred)) return preferred;

    // Create the preferred bucket (private) if it doesn't exist yet.
    const { error: createErr } = await admin.storage.createBucket(preferred, { public: false });
    if (!createErr || /exist/i.test(createErr.message || "")) return preferred;
    if (process.env.NODE_ENV !== "production") {
      console.log("[tryon] could not create bucket, falling back", { preferred, message: createErr.message });
    }
    if (names.has(SUPABASE_3D_BUCKET)) return SUPABASE_3D_BUCKET;
    if (names.has("clothing")) return "clothing";
    return SUPABASE_3D_BUCKET; // last resort (known-good in this project)
  } catch (error) {
    // listBuckets/createBucket failed — fall back to a known-good bucket rather
    // than hard-failing the whole generation.
    if (process.env.NODE_ENV !== "production") {
      console.log("[tryon] bucket resolution error, using fallback", {
        preferred,
        fallback: SUPABASE_3D_BUCKET,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return SUPABASE_3D_BUCKET;
  }
}

/** Resolve the usable try-on/product-board bucket (creating it if needed). */
export function resolveTryonBucket(): Promise<string> {
  if (!ensuredTryonBucket) {
    ensuredTryonBucket = ensureTryonBucket().catch((error) => {
      ensuredTryonBucket = null; // allow a retry on the next request
      throw error;
    });
  }
  return ensuredTryonBucket;
}
