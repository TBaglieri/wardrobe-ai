/**
 * Normalize a Supabase project URL before handing it to the SDK.
 *
 * A Supabase project URL must be just the ORIGIN (`https://<ref>.supabase.co`).
 * If an env var (e.g. on Vercel) has a trailing slash OR a stray path like
 * `…supabase.co/rest/v1/`, the SDK builds requests like
 * `…supabase.co/rest/v1/storage/v1/...`, which the API gateway routes to
 * PostgREST instead of Storage → `PGRST125: Invalid path specified in request URL`.
 *
 * For managed Supabase hosts we reduce the URL to its origin (drops any path,
 * trailing slash, or query). For self-hosted/custom hosts (where a base path
 * could be intentional) we only strip trailing slashes. Dependency-free so it is
 * safe in both browser and server bundles.
 */
export function normalizeSupabaseUrl(url: string | undefined | null): string {
  const raw = (url || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (/\.supabase\.(co|in|net)$/i.test(u.hostname)) {
      return u.origin; // managed host → origin only
    }
    return raw.replace(/\/+$/, ""); // self-hosted → just drop trailing slashes
  } catch {
    return raw.replace(/\/+$/, "");
  }
}
