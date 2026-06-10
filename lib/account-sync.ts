"use client";

/**
 * Cross-device account sync for REGISTERED users.
 *
 * Supabase (database + Storage) is the source of truth for a registered
 * account's closet, profile/model presets, current outfit, 2D gallery and 3D
 * job history. IndexedDB/localStorage remain device-local caches only, so the
 * same account sees the same wardrobe on PC and phone.
 *
 * Guests never touch these functions — every caller gates on a real Supabase
 * auth user. All functions fail soft (null/false + console.warn) so a missing
 * table or offline session degrades to the previous device-local behavior
 * instead of breaking uploads or generation.
 *
 * Tables (see supabase/cross_device_sync.sql, RLS: auth.uid() = user_id):
 *  - wardrobe_closet_items  one row per clothing item; images in Storage
 *  - wardrobe_user_state    one row per user: profile / model prefs / outfit
 *  - wardrobe_looks_2d      generated 2D looks, 7-day expiry
 *  - wardrobe_jobs_3d       3D job history, 7-day expiry
 */

import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { isRenderableImageUrl } from "@/lib/image-url";

const CLOSET_TABLE = "wardrobe_closet_items";
const STATE_TABLE = "wardrobe_user_state";
const LOOKS_TABLE = "wardrobe_looks_2d";
const JOBS_TABLE = "wardrobe_jobs_3d";
const CLOTHING_BUCKET = "clothing";

/** Generated 2D/3D results live in the account for 7 days, then expire. */
export const RESULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type SyncedClosetItem = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  createdAt?: string;
  expiresAt?: string;
  fileSize?: number;
  storagePath?: string;
  temporary?: boolean;
};

type ClosetItemRow = {
  id: string;
  user_id: string;
  name: string;
  category: string;
  image_url: string;
  storage_bucket: string | null;
  storage_path: string | null;
  mime_type: string | null;
  file_size: number | null;
  temporary: boolean | null;
  expires_at: string | null;
  created_at: string | null;
};

function warn(scope: string, error: unknown) {
  if (process.env.NODE_ENV !== "production") {
    console.warn(`[account-sync] ${scope} failed`, error);
  }
}

function isExpired(expiresAt?: string | null, now = Date.now()): boolean {
  if (!expiresAt) return false;
  const ts = new Date(expiresAt).getTime();
  return Number.isFinite(ts) && ts <= now;
}

/** Only real https URLs are allowed as permanent account image sources. */
function isCloudImageUrl(url: unknown): url is string {
  return isRenderableImageUrl(url) && String(url).startsWith("https://");
}

// ----- Closet items ----------------------------------------------------------

/**
 * Fetch the account's closet — ALL rows, including ones whose free-tier
 * temporary window has passed. The fetch layer cannot know the user's plan
 * (entitlements may still be resolving), so it must never prune here: premium
 * accounts keep every item, and a plan-blind delete at fetch time was exactly
 * how premium closets lost clothing. Expiry display/cleanup is decided by the
 * caller once the plan is known (free users prune via their expiry effect;
 * premium promotion strips the temporary flags entirely).
 */
export async function fetchCloudClosetItems(
  userId: string
): Promise<SyncedClosetItem[] | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase
      .from(CLOSET_TABLE)
      .select(
        "id,user_id,name,category,image_url,storage_bucket,storage_path,mime_type,file_size,temporary,expires_at,created_at"
      )
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;

    const rows = (data || []) as ClosetItemRow[];
    return rows
      .filter((row) => isCloudImageUrl(row.image_url))
      .map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category,
        imageUrl: row.image_url,
        createdAt: row.created_at || undefined,
        expiresAt: row.expires_at || undefined,
        fileSize: row.file_size || undefined,
        storagePath: row.storage_path || undefined,
        temporary: Boolean(row.temporary),
      }));
  } catch (error) {
    warn("fetchCloudClosetItems", error);
    return null;
  }
}

/**
 * Upsert metadata rows for every cloud-ready item (https image). Items still
 * holding device-local data: URLs are skipped — uploadClosetImageForUser moves
 * those to Storage first.
 */
export async function pushClosetItemsToCloud(
  userId: string,
  items: SyncedClosetItem[]
): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const rows = items
    .filter((item) => isCloudImageUrl(item.imageUrl))
    .map((item) => ({
      id: item.id,
      user_id: userId,
      name: item.name,
      category: item.category,
      image_url: item.imageUrl,
      storage_bucket: item.storagePath ? CLOTHING_BUCKET : null,
      storage_path: item.storagePath || null,
      file_size: item.fileSize || null,
      temporary: Boolean(item.temporary),
      expires_at: item.expiresAt || null,
      created_at: item.createdAt || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }));
  if (!rows.length) return true;
  try {
    const { error } = await supabase
      .from(CLOSET_TABLE)
      .upsert(rows, { onConflict: "user_id,id" });
    if (error) throw error;
    return true;
  } catch (error) {
    warn("pushClosetItemsToCloud", error);
    return false;
  }
}

/**
 * Upload one clothing image to Supabase Storage under the user's folder
 * (`{userId}/clothing/{category}/{itemId}.{ext}`) and return the permanent
 * public URL + storage path. Source may be a File or a data: URL.
 */
export async function uploadClosetImageForUser(
  userId: string,
  item: Pick<SyncedClosetItem, "id" | "category" | "imageUrl">,
  file?: File | Blob
): Promise<{ imageUrl: string; storagePath: string } | null> {
  if (!isSupabaseConfigured) return null;
  try {
    let blob: Blob | undefined = file;
    if (!blob) {
      if (!item.imageUrl.startsWith("data:image/")) return null;
      blob = await (await fetch(item.imageUrl)).blob();
    }
    const mime = blob.type || "image/png";
    const ext = mime.includes("webp") ? "webp" : mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
    const storagePath = `${userId}/clothing/${item.category.toLowerCase()}/${item.id}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from(CLOTHING_BUCKET)
      .upload(storagePath, blob, { contentType: mime, upsert: true });
    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from(CLOTHING_BUCKET).getPublicUrl(storagePath);
    if (!isCloudImageUrl(data.publicUrl)) return null;
    return { imageUrl: data.publicUrl, storagePath };
  } catch (error) {
    warn("uploadClosetImageForUser", error);
    return null;
  }
}

/** Delete closet rows (and their storage files when known). Best-effort. */
export async function deleteCloudClosetItems(
  userId: string,
  items: Array<{ id: string; storagePath?: string }>
): Promise<void> {
  if (!isSupabaseConfigured || !items.length) return;
  try {
    const { error } = await supabase
      .from(CLOSET_TABLE)
      .delete()
      .eq("user_id", userId)
      .in("id", items.map((item) => item.id));
    if (error) throw error;
  } catch (error) {
    warn("deleteCloudClosetItems(rows)", error);
  }
  const paths = items.map((item) => item.storagePath).filter(Boolean) as string[];
  if (!paths.length) return;
  try {
    await supabase.storage.from(CLOTHING_BUCKET).remove(paths);
  } catch (error) {
    warn("deleteCloudClosetItems(storage)", error);
  }
}

// ----- Per-user state (profile, model preferences, current outfit) -----------

export type CloudUserState<TProfile, TPrefs, TOutfit> = {
  profile?: TProfile | null;
  modelPreferences?: TPrefs | null;
  currentOutfit?: TOutfit | null;
};

export async function fetchCloudUserState<TProfile, TPrefs, TOutfit>(
  userId: string
): Promise<CloudUserState<TProfile, TPrefs, TOutfit> | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase
      .from(STATE_TABLE)
      .select("profile,model_preferences,current_outfit")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return {
      profile: (data.profile as TProfile) ?? null,
      modelPreferences: (data.model_preferences as TPrefs) ?? null,
      currentOutfit: (data.current_outfit as TOutfit) ?? null,
    };
  } catch (error) {
    warn("fetchCloudUserState", error);
    return null;
  }
}

/** Upsert only the provided slices of the user's state row. */
export async function pushUserStateToCloud(
  userId: string,
  state: { profile?: unknown; modelPreferences?: unknown; currentOutfit?: unknown }
): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const row: Record<string, unknown> = {
    user_id: userId,
    updated_at: new Date().toISOString(),
  };
  if (state.profile !== undefined) row.profile = state.profile;
  if (state.modelPreferences !== undefined) row.model_preferences = state.modelPreferences;
  if (state.currentOutfit !== undefined) row.current_outfit = state.currentOutfit;
  try {
    const { error } = await supabase
      .from(STATE_TABLE)
      .upsert(row, { onConflict: "user_id" });
    if (error) throw error;
    return true;
  } catch (error) {
    warn("pushUserStateToCloud", error);
    return false;
  }
}

// ----- Generated results (2D looks, 3D jobs) ----------------------------------

/**
 * Strip device-local image data (data:/blob: URLs) from an outfit snapshot so
 * result rows stay small and never carry inline binaries into the database.
 */
function sanitizeOutfitSnapshot(outfit: unknown): unknown {
  if (!outfit || typeof outfit !== "object") return outfit;
  return Object.fromEntries(
    Object.entries(outfit as Record<string, { imageUrl?: string } & Record<string, unknown>>).map(
      ([slot, item]) => [
        slot,
        item && typeof item === "object"
          ? { ...item, imageUrl: isCloudImageUrl(item.imageUrl) ? item.imageUrl : "" }
          : item,
      ]
    )
  );
}

async function fetchResultRows<T>(
  table: string,
  column: "look" | "job",
  userId: string
): Promise<T[] | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase
      .from(table)
      .select(`id,${column},expires_at,created_at`)
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    const rows = (data || []) as Array<{ id: string; expires_at: string | null } & Record<string, unknown>>;
    const expiredIds = rows.filter((row) => isExpired(row.expires_at)).map((row) => row.id);
    if (expiredIds.length) {
      void supabase.from(table).delete().eq("user_id", userId).in("id", expiredIds);
    }
    return rows
      .filter((row) => !isExpired(row.expires_at))
      .map((row) => row[column] as T)
      .filter(Boolean);
  } catch (error) {
    warn(`fetchResultRows(${table})`, error);
    return null;
  }
}

async function pushResultRows(
  table: string,
  column: "look" | "job",
  userId: string,
  results: Array<{ id: string; createdAt: string }>,
  payloads: unknown[]
): Promise<boolean> {
  if (!isSupabaseConfigured || !results.length) return !results.length;
  const rows = results.map((result, index) => {
    const createdMs = new Date(result.createdAt).getTime();
    const created = Number.isFinite(createdMs) ? createdMs : Date.now();
    return {
      id: result.id,
      user_id: userId,
      [column]: payloads[index],
      created_at: new Date(created).toISOString(),
      expires_at: new Date(created + RESULT_TTL_MS).toISOString(),
    };
  });
  try {
    const { error } = await supabase.from(table).upsert(rows, { onConflict: "user_id,id" });
    if (error) throw error;
    return true;
  } catch (error) {
    warn(`pushResultRows(${table})`, error);
    return false;
  }
}

// ----- Saved AI model presets -------------------------------------------------

const AI_MODELS_TABLE = "wardrobe_ai_models";

/** Custom AI model presets saved to the account (newest first). */
export async function fetchCloudAIModels<T>(userId: string): Promise<T[] | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase
      .from(AI_MODELS_TABLE)
      .select("id,model,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return ((data || []) as Array<{ model: T }>).map((row) => row.model).filter(Boolean);
  } catch (error) {
    warn("fetchCloudAIModels", error);
    return null;
  }
}

export async function pushAIModelsToCloud<
  T extends { id: string; createdAt?: string }
>(userId: string, models: T[]): Promise<boolean> {
  if (!isSupabaseConfigured || !models.length) return !models.length;
  const rows = models.map((model) => ({
    id: model.id,
    user_id: userId,
    model,
    created_at: model.createdAt || new Date().toISOString(),
  }));
  try {
    const { error } = await supabase
      .from(AI_MODELS_TABLE)
      .upsert(rows, { onConflict: "user_id,id" });
    if (error) throw error;
    return true;
  } catch (error) {
    warn("pushAIModelsToCloud", error);
    return false;
  }
}

export async function deleteCloudAIModel(userId: string, modelId: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    const { error } = await supabase
      .from(AI_MODELS_TABLE)
      .delete()
      .eq("user_id", userId)
      .eq("id", modelId);
    if (error) throw error;
  } catch (error) {
    warn("deleteCloudAIModel", error);
  }
}

// ----- Saved outfits (premium compositions) -----------------------------------

const SAVED_OUTFITS_TABLE = "wardrobe_saved_outfits";

/**
 * Saved outfits never expire with the generated media — the composition
 * (closet item refs, model details, style notes) is the premium value and
 * outlives the 7-day result expiry. Newest first.
 */
export async function fetchCloudSavedOutfits<T>(userId: string): Promise<T[] | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase
      .from(SAVED_OUTFITS_TABLE)
      .select("id,outfit,created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return ((data || []) as Array<{ outfit: T }>).map((row) => row.outfit).filter(Boolean);
  } catch (error) {
    warn("fetchCloudSavedOutfits", error);
    return null;
  }
}

export async function pushSavedOutfitsToCloud<
  T extends { id: string; createdAt?: string }
>(userId: string, outfits: T[]): Promise<boolean> {
  if (!isSupabaseConfigured || !outfits.length) return !outfits.length;
  const rows = outfits.map((outfit) => ({
    id: outfit.id,
    user_id: userId,
    outfit,
    created_at: outfit.createdAt || new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }));
  try {
    const { error } = await supabase
      .from(SAVED_OUTFITS_TABLE)
      .upsert(rows, { onConflict: "user_id,id" });
    if (error) throw error;
    return true;
  } catch (error) {
    warn("pushSavedOutfitsToCloud", error);
    return false;
  }
}

export async function deleteCloudSavedOutfit(
  userId: string,
  outfitId: string
): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    const { error } = await supabase
      .from(SAVED_OUTFITS_TABLE)
      .delete()
      .eq("user_id", userId)
      .eq("id", outfitId);
    if (error) throw error;
  } catch (error) {
    warn("deleteCloudSavedOutfit", error);
  }
}

/** 2D looks that have not hit their 7-day expiry, newest first. */
export function fetchCloudLooks<T>(userId: string): Promise<T[] | null> {
  return fetchResultRows<T>(LOOKS_TABLE, "look", userId);
}

/** Sync looks whose result image is a real https URL (never data:/blob:). */
export function pushLooksToCloud<
  T extends { id: string; createdAt: string; imageUrl: string; outfit?: unknown }
>(userId: string, looks: T[]): Promise<boolean> {
  const cloudReady = looks.filter((look) => isCloudImageUrl(look.imageUrl));
  return pushResultRows(
    LOOKS_TABLE,
    "look",
    userId,
    cloudReady,
    cloudReady.map((look) => ({ ...look, outfit: sanitizeOutfitSnapshot(look.outfit) }))
  );
}

/** 3D jobs that have not hit their 7-day expiry, newest first. */
export function fetchCloud3DJobs<T>(userId: string): Promise<T[] | null> {
  return fetchResultRows<T>(JOBS_TABLE, "job", userId);
}

/** Sync 3D jobs (callers pass the lightweight persisted shape, no inline data). */
export function push3DJobsToCloud<T extends { id: string; createdAt: string }>(
  userId: string,
  jobs: T[]
): Promise<boolean> {
  return pushResultRows(JOBS_TABLE, "job", userId, jobs, jobs);
}
