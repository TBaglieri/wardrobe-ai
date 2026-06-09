/**
 * Account / entitlement helpers shared by the UI. Pure functions, safe to import
 * anywhere. "Registered" = a real Supabase auth user (has an id). "Guest" = no
 * auth user — guests may browse + preview but cannot permanently save or use 3D.
 */
import type { User } from "@supabase/supabase-js";

export type AppUser = Pick<User, "id" | "email" | "user_metadata"> | null | undefined;

export function isRegisteredUser(user: AppUser): boolean {
  return Boolean(user && user.id);
}

export function isGuestUser(user: AppUser): boolean {
  return !isRegisteredUser(user);
}

/** Only registered users get durable closet/gallery storage. */
export function canSaveClosetItems(user: AppUser): boolean {
  return isRegisteredUser(user);
}

export function canSave2DResults(user: AppUser): boolean {
  return isRegisteredUser(user);
}

/** Guests can never generate 3D, regardless of plan/usage. */
export function canGuestGenerate3D(): boolean {
  return false;
}

const BAD_NAMES = new Set(["", "undefined", "null", "nan"]);

/**
 * First name for a welcome message, or "" when none is known. Never returns
 * "undefined"/"null"/blank. Source priority: explicit profile name → auth
 * user_metadata.name → user_metadata.full_name.
 */
export function getWelcomeName(profileName?: string | null, user?: AppUser): string {
  const meta = (user?.user_metadata || {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    profileName,
    meta.name,
    meta.full_name,
    meta.firstName,
    meta.displayName,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (trimmed && !BAD_NAMES.has(trimmed.toLowerCase())) {
      return trimmed.split(/\s+/)[0]; // first name only
    }
  }
  return "";
}

/** "Welcome, Tristen" or "Welcome back". */
export function welcomeGreeting(name: string): string {
  return name ? `Welcome, ${name}` : "Welcome back";
}

// First-time premium welcome is shown once per registered account. Tracked in
// localStorage keyed by user id (durable enough; a Stripe/profile flag can
// replace this later without changing callers).
const WELCOME_OFFER_PREFIX = "wardrobe-ai-welcome-offer-seen";

function welcomeOfferKey(user: AppUser): string {
  return `${WELCOME_OFFER_PREFIX}:${user?.id || user?.email || "unknown"}`;
}

export function hasSeenWelcomeOffer(user: AppUser): boolean {
  if (!isRegisteredUser(user) || typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(welcomeOfferKey(user)) === "true";
  } catch {
    return false;
  }
}

export function markWelcomeOfferSeen(user: AppUser): void {
  if (!isRegisteredUser(user) || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(welcomeOfferKey(user), "true");
  } catch {
    /* ignore */
  }
}

/** Strong first-time premium welcome shows only when registered + not seen yet. */
export function shouldShowFirstTimePremiumWelcome(user: AppUser): boolean {
  return isRegisteredUser(user) && !hasSeenWelcomeOffer(user);
}
