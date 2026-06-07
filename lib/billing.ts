"use client";

/**
 * Premium-ready billing scaffolding — intentionally WITHOUT live payments.
 *
 * Live Stripe setup is a human step (create products/prices, add real keys,
 * configure webhooks, legal/business settings). Until then this module keeps the
 * plan structure, pricing, and upgrade UI in place but NEVER fakes a successful
 * payment or grants Pro. When you're ready to connect Stripe, follow the TODOs.
 */

export type SubscriptionStatus =
  | "free"
  | "pro"
  | "canceled"
  | "past_due"
  | "trialing";

export type BillingInterval = "weekly" | "monthly";

export const pricing: Record<
  BillingInterval,
  { label: string; price: string; cadence: string; priceEnv: string; bestValue?: boolean }
> = {
  weekly: {
    label: "Weekly",
    price: "$4.99",
    cadence: "/week",
    priceEnv: "STRIPE_WEEKLY_PRICE_ID",
  },
  monthly: {
    label: "Monthly",
    price: "$17.99",
    cadence: "/month",
    priceEnv: "STRIPE_MONTHLY_PRICE_ID",
    bestValue: true,
  },
};

/**
 * Whether live payments are wired. Stays false until you set the public flag
 * after connecting Stripe + deploying the /api/checkout route.
 */
export function isStripeConnected(): boolean {
  return process.env.NEXT_PUBLIC_STRIPE_ENABLED === "true";
}

/**
 * Placeholder checkout. Returns a clear "not connected" result instead of faking
 * a purchase.
 *
 * TODO(stripe): when connected, POST to a server route (e.g. /api/checkout) that
 * creates a Stripe Checkout Session with STRIPE_SECRET_KEY and the price id for
 * `interval` (pricing[interval].priceEnv), then redirect to session.url. The
 * webhook (STRIPE_WEBHOOK_SECRET) flips the user's subscription to "pro".
 */
export function startCheckoutPlaceholder(
  _interval: BillingInterval
): { ok: false; message: string } {
  return { ok: false, message: "Payments are not connected yet." };
}

/**
 * Dev-only Pro override. Available ONLY when NOT a production build AND the opt-in
 * env flag is set — so it can never accidentally grant Pro in production (Vercel
 * production builds run with NODE_ENV=production).
 */
export function isDevProToggleAvailable(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_ENABLE_DEV_PRO_TOGGLE === "true"
  );
}

const DEV_PRO_KEY = "wardrobe-ai-dev-pro";

/** Read the persisted dev Pro override (dev only). */
export function readDevProOverride(): boolean {
  if (!isDevProToggleAvailable() || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(DEV_PRO_KEY) === "true";
  } catch {
    return false;
  }
}

/** Persist the dev Pro override (dev only). */
export function writeDevProOverride(value: boolean): void {
  if (!isDevProToggleAvailable() || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEV_PRO_KEY, value ? "true" : "false");
  } catch {
    /* ignore */
  }
}
