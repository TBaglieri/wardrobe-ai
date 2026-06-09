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

/**
 * Plan detection. The app's real premium signal is the `isPremium` boolean
 * (derived from profile.is_premium + dev override + forced-premium entitlement),
 * surfaced on the planUser object as `isPaid`/`subscriptionActive`. We accept any
 * of the common fields here so this keeps working if the plan model grows
 * (Stripe `subscriptionStatus`, a `tier`/`plan` string, an `isPro` flag, …).
 */
export type PlanLike = {
  isPremium?: boolean | null;
  isPaid?: boolean | null;
  isPro?: boolean | null;
  subscriptionActive?: boolean | null;
  subscriptionStatus?: string | null;
  tier?: string | null;
  plan?: string | null;
};

export function isPremiumUser(plan?: PlanLike | null): boolean {
  if (!plan) return false;
  if (plan.isPremium || plan.isPaid || plan.isPro || plan.subscriptionActive) return true;
  const status = (plan.subscriptionStatus || "").toLowerCase();
  if (["active", "trialing", "past_due"].includes(status)) return true;
  const tier = (plan.tier || plan.plan || "").toLowerCase();
  return ["premium", "pro", "paid"].includes(tier);
}

/** A "free" user here means NOT on any premium/pro/paid plan. */
export function isFreeUser(plan?: PlanLike | null): boolean {
  return !isPremiumUser(plan);
}

/**
 * Strong first-time premium-upsell welcome: ONLY for a registered FREE user who
 * hasn't seen it yet. Never for guests, premium/pro/paid users, or repeat views.
 */
export function shouldShowPremiumWelcome(user: AppUser, plan?: PlanLike | null): boolean {
  return isRegisteredUser(user) && isFreeUser(plan) && !hasSeenWelcomeOffer(user);
}

/** A small friendly greeting is fine for any registered user (premium = no upsell). */
export function shouldShowReturningWelcome(user: AppUser): boolean {
  return isRegisteredUser(user);
}
