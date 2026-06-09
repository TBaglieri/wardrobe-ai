/**
 * Normalize a Supabase project URL before handing it to the SDK.
 *
 * A trailing slash (common when pasting into an env var, e.g. on Vercel) makes the
 * SDK build paths like `https://<proj>.supabase.co//storage/v1/...`. The double
 * slash breaks Supabase's API-gateway routing, so a STORAGE request can land on
 * PostgREST and fail with `PGRST125: Invalid path specified in request URL`.
 *
 * Stripping trailing slashes + surrounding whitespace makes the client robust to
 * that misconfiguration. Dependency-free so it is safe in both browser and server
 * bundles.
 */
export function normalizeSupabaseUrl(url: string | undefined | null): string {
  return (url || "").trim().replace(/\/+$/, "");
}
