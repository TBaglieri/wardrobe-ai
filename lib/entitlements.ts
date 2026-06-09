/**
 * SERVER-SIDE entitlement helpers. No "use client" — safe to import in route
 * handlers. Kept separate from lib/billing.ts (a client module) so server routes
 * can call it without Next's client/server boundary error.
 */

/**
 * Dev backdoor: emails listed in DEV_FORCE_PREMIUM_EMAILS are treated as Pro even
 * in production. Off entirely unless that env var is set. Because the var is NOT
 * prefixed NEXT_PUBLIC_, Next replaces it with `undefined` in browser bundles — so
 * the allowlist never ships to the client. Comma/space separated, case-insensitive.
 */
export function isForcedPremiumEmail(email: string | undefined | null): boolean {
  const raw = process.env.DEV_FORCE_PREMIUM_EMAILS?.trim();
  const target = (email || "").trim().toLowerCase();
  if (!raw || !target) return false;
  return raw
    .split(/[,\s]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .includes(target);
}
