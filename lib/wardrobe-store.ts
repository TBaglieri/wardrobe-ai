"use client";

/**
 * Durable client-side store for the wardrobe app.
 *
 * Why this exists: uploaded clothing images are stored as base64 data URLs.
 * Putting several of those (plus generated looks) into localStorage blows past
 * its ~5MB quota, the write throws QuotaExceededError, and NOTHING persists —
 * so uploads, the current outfit and counts vanish on refresh.
 *
 * IndexedDB has a much larger quota (typically hundreds of MB) and is the right
 * place for image blobs + item metadata. This module is a tiny promise-based
 * wrapper (no external dependency) that we use as a durable replacement for the
 * heavy localStorage keys. Small flags can still live in localStorage.
 */

import {
  expireFreeTemporaryClosetItems,
  getCategoryUploadCount,
  isPaidUser,
  planLimits,
  type PlanUser,
  type TemporaryClosetItem,
} from "@/lib/plan-limits";

const DB_NAME = "wardrobe-ai";
const DB_VERSION = 1;
const KV_STORE = "kv";

export type StoredWardrobeItem = {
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

function isBrowser() {
  return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(KV_STORE)) {
        db.createObjectStore(KV_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  if (!isBrowser()) return null;
  try {
    const db = await openDB();
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readonly");
      const req = tx.objectStore(KV_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key: string, value: unknown): Promise<void> {
  if (!isBrowser()) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readwrite");
      tx.objectStore(KV_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (error) {
    console.error("[wardrobe-store] idbSet failed", key, error);
  }
}

function userScope(user?: PlanUser | null) {
  return user?.id || user?.email || "guest";
}

// ----- Keyed accessors -------------------------------------------------------

const closetKey = (user?: PlanUser | null) => `closet-items:${userScope(user)}`;
const outfitKey = (user?: PlanUser | null) => `current-outfit:${userScope(user)}`;
const looksKey = (user?: PlanUser | null) => `looks-2d:${userScope(user)}`;

export async function getClosetItems(user?: PlanUser | null): Promise<StoredWardrobeItem[]> {
  return (await idbGet<StoredWardrobeItem[]>(closetKey(user))) || [];
}

export async function saveClosetItems(
  user: PlanUser | null | undefined,
  items: StoredWardrobeItem[]
): Promise<void> {
  await idbSet(closetKey(user), items);
}

export async function getCurrentOutfit(
  user?: PlanUser | null
): Promise<Record<string, StoredWardrobeItem>> {
  return (await idbGet<Record<string, StoredWardrobeItem>>(outfitKey(user))) || {};
}

export async function saveCurrentOutfit(
  user: PlanUser | null | undefined,
  outfit: Record<string, StoredWardrobeItem>
): Promise<void> {
  await idbSet(outfitKey(user), outfit);
}

export async function getSavedLooks<T = unknown>(user?: PlanUser | null): Promise<T[]> {
  return (await idbGet<T[]>(looksKey(user))) || [];
}

export async function saveLooks<T = unknown>(
  user: PlanUser | null | undefined,
  looks: T[]
): Promise<void> {
  await idbSet(looksKey(user), looks);
}

// ----- Job thumbnails (large persistent assets) ------------------------------

/**
 * Generation-job thumbnails (source renders) are base64 images that must never
 * go in localStorage. They live here in IndexedDB, keyed by job id, so the job
 * history can still show a preview after a refresh while localStorage keeps only
 * lightweight metadata. See lib/job-storage.ts for the localStorage side.
 */
const jobAssetKey = (id: string) => `job-asset:${id}`;

export async function saveJobAsset(id: string, dataUrl: string): Promise<void> {
  await idbSet(jobAssetKey(id), dataUrl);
}

export async function getJobAsset(id: string): Promise<string | null> {
  return await idbGet<string>(jobAssetKey(id));
}

export async function deleteJobAsset(id: string): Promise<void> {
  if (!isBrowser()) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KV_STORE, "readwrite");
      tx.objectStore(KV_STORE).delete(jobAssetKey(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (error) {
    console.error("[wardrobe-store] deleteJobAsset failed", id, error);
  }
}

// ----- Derived helpers (source of truth = stored items) ----------------------

/** Per-category counts derived from currently-valid stored items. */
export function computeCategoryUploadCounts(
  items: StoredWardrobeItem[]
): Record<string, number> {
  return items.reduce<Record<string, number>>((counts, item) => {
    const key = item.category.toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

/** Total bytes used by the provided (valid) items. */
export function computeClosetStorageUsage(items: StoredWardrobeItem[]): number {
  return items.reduce((total, item) => total + Number(item.fileSize || 0), 0);
}

/** Items in one category that are still valid (not expired for free users). */
export function getValidCategoryItems(
  user: PlanUser | null | undefined,
  items: StoredWardrobeItem[],
  category: string
): StoredWardrobeItem[] {
  return expireTemporaryClosetItems(user, items).filter(
    (item) => item.category.toLowerCase() === category.toLowerCase()
  );
}

/** Drops temporary free-user items whose expiry has actually passed. */
export function expireTemporaryClosetItems<T extends TemporaryClosetItem>(
  user: PlanUser | null | undefined,
  items: T[],
  now = Date.now()
): T[] {
  if (isPaidUser(user)) return items;
  return items.filter((item) => {
    if (!item.temporary) return true;
    if (!item.expiresAt) return false;
    return new Date(item.expiresAt).getTime() > now;
  });
}

export type CategoryUsage = {
  category: string;
  used: number;
  limit: number;
  remaining: number;
};

/**
 * Builds the per-category usage rows for the closet upgrade card. For free
 * users the count is derived from valid stored items (falling back to the
 * recorded counter, whichever is higher, so the gate and the display agree).
 */
export function getCategoryUsage(
  user: PlanUser | null | undefined,
  items: StoredWardrobeItem[],
  categories: readonly string[]
): CategoryUsage[] {
  const valid = expireTemporaryClosetItems(user, items);
  const derived = computeCategoryUploadCounts(valid);
  const limit = planLimits.freeUploadsPerCategory;

  return categories.map((category) => {
    const key = category.toLowerCase();
    const recorded = getCategoryUploadCount(user, category);
    const used = Math.max(derived[key] || 0, recorded);
    return {
      category,
      used,
      limit,
      remaining: Math.max(0, limit - used),
    };
  });
}

/**
 * One-time migration: pull any legacy localStorage closet array into IndexedDB
 * and clear the oversized localStorage key so it can no longer crash writes.
 */
export async function migrateLegacyLocalStorage(
  user: PlanUser | null | undefined
): Promise<StoredWardrobeItem[] | null> {
  if (!isBrowser()) return null;
  try {
    const legacy = window.localStorage.getItem("wardrobe-ai-closet-items");
    if (!legacy) return null;
    const parsed = JSON.parse(legacy) as StoredWardrobeItem[];
    if (Array.isArray(parsed) && parsed.length) {
      const existing = await getClosetItems(user);
      if (!existing.length) {
        await saveClosetItems(user, parsed);
      }
    }
    window.localStorage.removeItem("wardrobe-ai-closet-items");
    return parsed;
  } catch {
    return null;
  }
}

export { expireFreeTemporaryClosetItems };
