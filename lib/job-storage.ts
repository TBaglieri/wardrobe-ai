"use client";

/**
 * Safe, size-bounded persistence for generation-job history in localStorage.
 *
 * Why this exists: generation jobs used to be written to localStorage verbatim.
 * Each job embedded full base64 image data — uploaded clothing
 * (`outfitItems[].imageUrl` is a `data:` URL), the source render
 * (`inputImageUrl`/`sourceImageUrl`) and the generated render
 * (`resultImageUrl`). A handful of jobs blew past the ~5MB localStorage quota,
 * `setItem` threw `QuotaExceededError`, and because the write was unguarded the
 * exception bubbled up and crashed the app.
 *
 * The actual render bytes already live durably in IndexedDB (saved looks +
 * job thumbnails). The job log only needs lightweight status/metadata, so this
 * module (1) refuses to persist inline binary URLs, (2) caps how many jobs we
 * keep, and (3) wraps the write so a quota error degrades gracefully — trimming
 * history and retrying — instead of crashing.
 */

/** Keep only the most recent N jobs in localStorage. */
export const MAX_PERSISTED_JOBS = 20;

// Soft warning threshold for a single key (~1.5MB). localStorage is ~5MB total
// across all keys, so we warn well before we get close.
const SIZE_WARN_BYTES = 1.5 * 1024 * 1024;

/** True for values that inline binary data we must never put in localStorage. */
export function isInlineBinaryUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.startsWith("data:") || value.startsWith("blob:"))
  );
}

/**
 * Returns a URL only if it is a small reference (http(s) or relative path) that
 * is safe to persist. Inline binary (`data:`/`blob:`) is dropped.
 */
export function persistableUrl(value?: string): string | undefined {
  if (!value) return undefined;
  return isInlineBinaryUrl(value) ? undefined : value;
}

/** Approximate byte size of a string for quota monitoring. */
export function byteSize(value: string): number {
  if (typeof Blob !== "undefined") {
    try {
      return new Blob([value]).size;
    } catch {
      /* fall through */
    }
  }
  return value.length * 2; // UTF-16 worst case
}

function isQuotaError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      // Legacy/Safari numeric codes
      error.code === 22 ||
      error.code === 1014)
  );
}

/**
 * Persist an array of jobs to localStorage without ever letting a quota error
 * reach the caller. Keeps at most MAX_PERSISTED_JOBS; on quota failure it halves
 * the retained history and retries, and as a last resort removes the key.
 *
 * Returns the slice that was actually persisted (callers may ignore it).
 */
export function safeSetJobs<T>(key: string, jobs: T[]): T[] {
  if (typeof window === "undefined" || !window.localStorage) return jobs;

  let toStore = jobs.slice(0, MAX_PERSISTED_JOBS);

  while (true) {
    const serialized = JSON.stringify(toStore);
    const size = byteSize(serialized);

    if (size > SIZE_WARN_BYTES) {
      console.warn(
        `[job-storage] "${key}" is ${(size / 1024 / 1024).toFixed(2)}MB across ` +
          `${toStore.length} jobs — trimming to stay under the localStorage quota.`
      );
    }

    try {
      window.localStorage.setItem(key, serialized);
      return toStore;
    } catch (error) {
      if (isQuotaError(error) && toStore.length > 1) {
        // Drop the oldest half and try again.
        toStore = toStore.slice(0, Math.floor(toStore.length / 2));
        continue;
      }
      // Either it's not a quota error, or even a single job won't fit. Never
      // crash the app over a history write: clear the key and give up quietly.
      try {
        window.localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
      console.error(
        `[job-storage] could not persist "${key}"; dropping persisted history.`,
        error
      );
      return [];
    }
  }
}

/** Safe read of a JSON job array; returns [] on any parse/storage error. */
export function safeGetJobs<T>(key: string): T[] {
  if (typeof window === "undefined" || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch (error) {
    console.error(`[job-storage] could not read "${key}".`, error);
    return [];
  }
}
