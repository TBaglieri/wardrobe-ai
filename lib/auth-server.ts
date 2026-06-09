/**
 * SERVER-ONLY: validate a Supabase auth token from an incoming request.
 *
 * The client sends its Supabase access token as `Authorization: Bearer <jwt>`.
 * We validate it against Supabase (anon/publishable key) and return the user, or
 * null. Used to enforce "registered users only" on protected routes (e.g. 3D
 * generation) — UI gating alone is not trusted.
 */
import { createClient } from "@supabase/supabase-js";
import { normalizeSupabaseUrl } from "@/lib/supabase-url";

export type AuthedUser = { id: string; email: string | null };

function publicKey(): string {
  return (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "")
    .trim()
    .replace(/^['"]|['"]$/g, "");
}

export async function getUserFromRequest(request: Request): Promise<AuthedUser | null> {
  const header = request.headers.get("authorization") || request.headers.get("Authorization") || "";
  const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  if (!token) return null;

  const url = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = publicKey();
  if (!url || !key) return null;

  try {
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.getUser(token);
    if (error || !data?.user?.id) return null;
    return { id: data.user.id, email: data.user.email ?? null };
  } catch {
    return null;
  }
}
