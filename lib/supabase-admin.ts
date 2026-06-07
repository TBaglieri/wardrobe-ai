/**
 * SERVER-ONLY Supabase admin client for durable 3D model storage.
 *
 * Uses SUPABASE_SERVICE_ROLE_KEY, which must NEVER reach the browser. This module
 * is only imported by API route handlers (Node runtime). The service-role key is
 * a non-`NEXT_PUBLIC_` env var, so Next never bundles it into client code; if this
 * module were ever imported client-side the key would simply be undefined and
 * `isDurableStorageConfigured()` would return false (no leak).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const SUPABASE_3D_BUCKET = "wardrobe-3d-models";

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
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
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
