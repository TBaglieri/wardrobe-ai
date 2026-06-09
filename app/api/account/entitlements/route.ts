import { NextResponse } from "next/server";
import { isForcedPremiumEmail } from "@/lib/entitlements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Returns whether the given email is force-granted Pro via the server-side
 * DEV_FORCE_PREMIUM_EMAILS allowlist. This keeps the allowlist off the client
 * bundle. It only affects client-side entitlement UI/limits — server data access
 * is still governed by Supabase RLS, so this is a dev convenience, not an auth
 * bypass.
 *
 *   GET /api/account/entitlements?email=you@example.com -> { premium: boolean }
 */
export async function GET(request: Request) {
  const email = new URL(request.url).searchParams.get("email") || "";
  const raw = process.env.DEV_FORCE_PREMIUM_EMAILS?.trim() || "";
  const entryCount = raw ? raw.split(/[,\s]+/).filter(Boolean).length : 0;
  const premium = isForcedPremiumEmail(email);
  return NextResponse.json({
    premium,
    source: premium ? "dev_force_premium_emails" : "none",
    // Diagnostics (no secrets — the emails themselves are never returned):
    allowlistConfigured: Boolean(raw), // is DEV_FORCE_PREMIUM_EMAILS set on THIS deployment?
    allowlistEntryCount: entryCount, // how many emails it contains
    emailProvided: Boolean(email.trim()),
  });
}
