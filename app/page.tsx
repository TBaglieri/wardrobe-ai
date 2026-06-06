"use client";

import type { CSSProperties } from "react";
import { useEffect, useState } from "react";
import { Bot, LogIn, Sparkles, UploadCloud, WandSparkles } from "lucide-react";
import type { User } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";

type Profile = {
  email: string;
  gender: "Woman" | "Man";
  ethnicity: "Black" | "White" | "Asian" | "Hispanic" | "Middle Eastern";
  height: string;
  weight: string;
};

const ethnicities: Profile["ethnicity"][] = [
  "Black",
  "White",
  "Asian",
  "Hispanic",
  "Middle Eastern",
];

const clothingCategories = ["Top", "Bottom", "Shoes", "Layer", "Accessories"] as const;
const outfitCreatorIsPaywalled = true;
const freeGenerationLimit = 1;

const defaultProfile: Profile = {
  email: "",
  gender: "Woman",
  ethnicity: "Black",
  height: "66",
  weight: "140",
};

const mannequinModels: Record<
  Profile["gender"],
  {
    author: string;
    credit: string;
    name: string;
    sourceUrl: string;
    thumbnailUrl: string;
    uid: string;
  }
> = {
  Woman: {
    author: "SketchPunk",
    credit: "CC Attribution",
    name: "Mannequin Female",
    sourceUrl:
      "https://sketchfab.com/3d-models/mannequin-female-5e9898a1ac2048d89fbcdfdb55f8c6b0",
    thumbnailUrl:
      "https://media.sketchfab.com/models/5e9898a1ac2048d89fbcdfdb55f8c6b0/thumbnails/f726fb1b2ab140ec9ae1a7be4654a2f0/758e50c1eea94322bd65dfae358d5ef3.jpeg",
    uid: "5e9898a1ac2048d89fbcdfdb55f8c6b0",
  },
  Man: {
    author: "POLYTRICITY",
    credit: "CC Attribution",
    name: "Changed Body Rigged",
    sourceUrl:
      "https://sketchfab.com/3d-models/changed-body-rigged-3029241c2c11483ca9b4f6964a04c1f6",
    thumbnailUrl:
      "https://media.sketchfab.com/models/3029241c2c11483ca9b4f6964a04c1f6/thumbnails/6b519081b14e4bad962fefcf6ae2f11d/8a8d4f0adecf40dcabaedcd8e55589c6.jpeg",
    uid: "3029241c2c11483ca9b4f6964a04c1f6",
  },
};

type OutfitItem = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  createdAt?: string;
  storagePath?: string;
};

type ClosetRow = {
  id?: string;
  name: string;
  category: string;
  image_url: string;
  storage_path?: string | null;
  created_at?: string;
  user_email?: string | null;
  user_id?: string | null;
};

type ProfileRow = {
  email?: string | null;
  ethnicity?: Profile["ethnicity"] | null;
  gender: string;
  height: string;
  id: number;
  is_premium?: boolean | null;
  updated_at?: string;
  user_id?: string | null;
  weight: string;
};

type UpgradeReason =
  | "daily_limit"
  | "reuse_clothing"
  | "save_outfit"
  | "wardrobe_history";

function mapSavedGender(gender?: string): Profile["gender"] {
  if (gender === "Boy" || gender === "Man") return "Man";
  return "Woman";
}

function mapClosetRow(row: ClosetRow): OutfitItem {
  return {
    id: row.id || `${row.category}-${row.name}-${row.created_at || Date.now()}`,
    category: row.category,
    createdAt: row.created_at,
    imageUrl: row.image_url,
    name: row.name,
    storagePath: row.storage_path || undefined,
  };
}

function keepOneItemPerCategory(items: OutfitItem[]) {
  const seen = new Set<string>();

  return items.filter((item) => {
    if (seen.has(item.category)) return false;
    seen.add(item.category);
    return true;
  });
}

function getSketchfabEmbedUrl(uid: string) {
  const params = new URLSearchParams({
    autospin: "0.15",
    autostart: "1",
    dnt: "1",
    ui_stop: "0",
    ui_theme: "dark",
  });

  return `https://sketchfab.com/models/${uid}/embed?${params.toString()}`;
}

function fileToDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function getNextGenerationTime(email: string, userId?: string) {
  const today = getLocalDateKey();

  if (isSupabaseConfigured && userId) {
    const { data, error } = await supabase
      .from("generation_events")
      .select("generated_at")
      .eq("user_id", userId)
      .gte("generated_at", `${today}T00:00:00`)
      .lt("generated_at", `${getNextLocalDateKey()}T00:00:00`);

    if (!error && (data?.length || 0) >= freeGenerationLimit) {
      return getTomorrowStart();
    }
  }

  const usage = getLocalGenerationUsage(email);

  return usage.date === today && usage.count >= freeGenerationLimit
    ? getTomorrowStart()
    : null;
}

async function saveGenerationTime(email: string, userId?: string) {
  if (isSupabaseConfigured && userId) {
    const { error } = await supabase.from("generation_events").insert({
      generation_type: "try_on",
      generated_at: new Date().toISOString(),
      user_email: email,
      user_id: userId,
    });

    if (!error) return;
  }

  window.localStorage.setItem(
    `wardrobe-ai-generation-usage-${email || "guest"}`,
    JSON.stringify({
      count: getLocalGenerationUsage(email).date === getLocalDateKey()
        ? getLocalGenerationUsage(email).count + 1
        : 1,
      date: getLocalDateKey(),
    })
  );
}

function getLocalDateKey(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function getNextLocalDateKey() {
  const tomorrow = getTomorrowStart();
  return getLocalDateKey(tomorrow);
}

function getTomorrowStart() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);
  return tomorrow;
}

function getLocalGenerationUsage(email: string) {
  try {
    const key = `wardrobe-ai-generation-usage-${email || "guest"}`;
    const parsed = JSON.parse(window.localStorage.getItem(key) || "{}") as {
      count?: number;
      date?: string;
    };

    return {
      count: Number(parsed.count || 0),
      date: parsed.date || "",
    };
  } catch {
    return { count: 0, date: "" };
  }
}

function ProfileModal({
  authUser,
  onEmailAuth,
  onForgotPassword,
  onGuestEnter,
  onGoogleSignIn,
  onSignOut,
  profile,
  setProfile,
  onClose,
}: {
  authUser: User | null;
  onEmailAuth: (mode: "signin" | "register", email: string, password: string) => Promise<string>;
  onForgotPassword: (email: string) => Promise<string>;
  onGuestEnter: () => void;
  onGoogleSignIn: () => void;
  onSignOut: () => void;
  profile: Profile;
  setProfile: (profile: Profile) => void;
  onClose: () => void;
}) {
  const [authMode, setAuthMode] = useState<"signin" | "register">("signin");
  const [authMessage, setAuthMessage] = useState("");
  const [password, setPassword] = useState("");
  const [isAuthWorking, setIsAuthWorking] = useState(false);
  const showProfileFields = Boolean(authUser || authMode === "register");

  async function handleEnterStudio() {
    setAuthMessage("");

    if (authUser) {
      onClose();
      return;
    }

    setIsAuthWorking(true);
    try {
      const message = await onEmailAuth(authMode, profile.email, password);
      setAuthMessage(message);
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : "Authentication failed.");
    } finally {
      setIsAuthWorking(false);
    }
  }

  async function handleForgotPassword() {
    setAuthMessage("");
    setIsAuthWorking(true);
    try {
      const message = await onForgotPassword(profile.email);
      setAuthMessage(message);
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : "Password reset failed.");
    } finally {
      setIsAuthWorking(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-zinc-950/60 px-4 backdrop-blur-md">
      <div className="w-full max-w-2xl rounded-xl border border-white/20 bg-[#f7f8f3] p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">
              Profile
            </p>
            <h1 className="mt-2 text-3xl font-black tracking-normal">
              Your Wardrobe AI profile
            </h1>
            <p className="mt-2 text-sm font-bold leading-6 text-zinc-500">
              Sign in to keep your profile, premium access, and saved wardrobe connected.
            </p>
          </div>
          <div className="grid h-11 w-11 place-items-center rounded-lg bg-zinc-950 text-white">
            <LogIn className="h-5 w-5" />
          </div>
        </div>

        {!authUser && (
          <div className="mt-5 grid grid-cols-2 rounded-lg border border-zinc-200 bg-white p-1">
            {(["signin", "register"] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setAuthMode(mode)}
                className={`rounded-md px-4 py-3 text-sm font-black active:translate-y-1 active:shadow-inner ${
                  authMode === mode ? "bg-zinc-950 text-white" : "text-zinc-500"
                }`}
              >
                {mode === "signin" ? "Sign in" : "Register"}
              </button>
            ))}
          </div>
        )}

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <label>
            <span className="text-sm font-black text-zinc-700">Email</span>
            <input
              value={profile.email}
              onChange={(event) => setProfile({ ...profile, email: event.target.value })}
              disabled={Boolean(authUser)}
              className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-3 py-3 text-sm font-bold outline-none focus:border-zinc-950 disabled:bg-zinc-100 disabled:text-zinc-500"
              placeholder="you@gmail.com"
            />
          </label>
          {!authUser && (
            <label>
              <span className="text-sm font-black text-zinc-700">Password</span>
              <input
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-3 py-3 text-sm font-bold outline-none focus:border-zinc-950"
                placeholder="8+ characters"
                type="password"
              />
            </label>
          )}
          {showProfileFields && (
            <>
              <label>
                <span className="text-sm font-black text-zinc-700">Model</span>
                <select
                  value={profile.gender}
                  onChange={(event) =>
                    setProfile({ ...profile, gender: event.target.value as Profile["gender"] })
                  }
                  className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-3 py-3 text-sm font-bold outline-none focus:border-zinc-950"
                >
                  <option>Woman</option>
                  <option>Man</option>
                </select>
              </label>
              <label>
                <span className="text-sm font-black text-zinc-700">Ethnicity</span>
                <select
                  value={profile.ethnicity}
                  onChange={(event) =>
                    setProfile({
                      ...profile,
                      ethnicity: event.target.value as Profile["ethnicity"],
                    })
                  }
                  className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-3 py-3 text-sm font-bold outline-none focus:border-zinc-950"
                >
                  {ethnicities.map((ethnicity) => (
                    <option key={ethnicity}>{ethnicity}</option>
                  ))}
                </select>
              </label>
              <label>
                <span className="text-sm font-black text-zinc-700">Height</span>
                <input
                  value={profile.height}
                  onChange={(event) => setProfile({ ...profile, height: event.target.value })}
                  className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-3 py-3 text-sm font-bold outline-none focus:border-zinc-950"
                />
              </label>
              <label>
                <span className="text-sm font-black text-zinc-700">Weight</span>
                <input
                  value={profile.weight}
                  onChange={(event) => setProfile({ ...profile, weight: event.target.value })}
                  className="mt-2 w-full rounded-md border border-zinc-200 bg-white px-3 py-3 text-sm font-bold outline-none focus:border-zinc-950"
                />
              </label>
            </>
          )}
        </div>

        {authMessage && (
          <p className="mt-3 rounded-lg bg-white p-3 text-sm font-bold text-zinc-600">
            {authMessage}
          </p>
        )}

        {!authUser && (
          <button
            onClick={onGoogleSignIn}
            className="mt-4 flex w-full items-center justify-center gap-3 rounded-lg bg-white px-4 py-3 text-sm font-black text-zinc-800 shadow-sm ring-1 ring-zinc-200 active:translate-y-1 active:shadow-inner"
          >
            <span className="grid h-7 w-7 place-items-center rounded-full bg-[#4285f4] text-white">
              G
            </span>
            Continue with Google
          </button>
        )}

        {authUser && (
          <button
            onClick={onSignOut}
            className="mt-3 text-xs font-black text-zinc-500 underline-offset-4 hover:underline"
          >
            Login to a different profile or create a new profile
          </button>
        )}

        {!authUser && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <button
              onClick={handleForgotPassword}
              className="text-xs font-black text-zinc-500 underline-offset-4 hover:underline"
            >
              Forgot password?
            </button>
            <button
              onClick={onGuestEnter}
              className="text-xs font-black text-zinc-400 underline-offset-4 hover:text-zinc-600 hover:underline"
            >
              Continue as guest
            </button>
          </div>
        )}

        <button
          onClick={handleEnterStudio}
          disabled={isAuthWorking}
          className="button-sheen mt-5 w-full rounded-md bg-zinc-950 px-4 py-4 text-sm font-black text-white shadow-lg active:translate-y-1 active:shadow-inner disabled:cursor-wait disabled:opacity-70"
        >
          {isAuthWorking ? "Working..." : "Enter studio"}
        </button>
      </div>
    </div>
  );
}

function getUpgradeCopy(reason: UpgradeReason | null) {
  if (reason === "daily_limit") {
    return {
      headline: "You've used your free outfit generation for today.",
      subtext:
        "Come back tomorrow for another free generation, or upgrade to generate more outfits today.",
    };
  }

  if (reason === "save_outfit") {
    return {
      headline: "Upgrade to save this outfit.",
      subtext: "Save outfits, reuse clothing items, and build your AI wardrobe.",
    };
  }

  if (reason === "wardrobe_history") {
    return {
      headline: "Upgrade to unlock your wardrobe.",
      subtext: "Access saved outfits, clothing history, and reusable wardrobe items.",
    };
  }

  if (reason === "reuse_clothing") {
    return {
      headline: "Upgrade to reuse clothing.",
      subtext: "Build a reusable closet and style saved clothing across future generations.",
    };
  }

  return {
    headline: "Upgrade your AI wardrobe",
    subtext: "Generate more outfits, save your favorite looks, and reuse clothing pieces anytime.",
  };
}

function SubscriptionModal({
  onClose,
  onStartMonthly,
  onStartWeekly,
  reason,
}: {
  onClose: () => void;
  onStartMonthly: () => void;
  onStartWeekly: () => void;
  reason: UpgradeReason | null;
}) {
  const copy = getUpgradeCopy(reason);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-zinc-950/60 px-4 backdrop-blur-md">
      <div className="w-full max-w-3xl rounded-xl border border-white/20 bg-[#f7f8f3] p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">
              Build your AI wardrobe
            </p>
            <h2 className="mt-2 text-3xl font-black tracking-normal">
              {copy.headline}
            </h2>
            <p className="mt-2 max-w-2xl text-sm font-bold leading-6 text-zinc-500">
              {copy.subtext}
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-black text-zinc-600 shadow-sm active:translate-y-1 active:shadow-inner"
          >
            Maybe later
          </button>
        </div>

        <div className="mt-5 grid gap-2 text-sm font-bold text-zinc-600 sm:grid-cols-2">
          <div className="rounded-lg border border-zinc-200 bg-white p-3">
            More daily outfit generations
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-3">
            Save outfits for later
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-3">
            Build a reusable wardrobe
          </div>
          <div className="rounded-lg border border-zinc-200 bg-white p-3">
            Access outfit history and reuse clothing items
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
            <p className="text-sm font-black text-zinc-500">Weekly</p>
            <p className="mt-2 text-3xl font-black">$4.99/week</p>
            <p className="mt-1 text-sm font-bold text-zinc-500">Flexible access</p>
            <button
              onClick={onStartWeekly}
              className="mt-4 w-full rounded-md border border-zinc-200 bg-white px-4 py-3 text-sm font-black text-zinc-800 shadow-sm active:translate-y-1 active:shadow-inner"
            >
              Start Weekly
            </button>
          </div>

          <div className="rounded-xl border-2 border-emerald-500 bg-white p-4 shadow-xl shadow-emerald-500/10">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-black text-zinc-500">Monthly</p>
              <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-black text-emerald-700">
                Best value
              </span>
            </div>
            <p className="mt-2 text-3xl font-black">$17.99/month</p>
            <p className="mt-1 text-sm font-bold text-zinc-500">Best value</p>
            <button
              onClick={onStartMonthly}
              className="button-sheen mt-4 w-full rounded-md bg-emerald-500 px-4 py-3 text-sm font-black text-zinc-950 shadow-lg shadow-emerald-500/20 active:translate-y-1 active:shadow-inner"
            >
              Start Monthly
            </button>
          </div>
        </div>

        <p className="mt-4 text-center text-xs font-black text-zinc-500">
          You can still view today's generated outfit for free.
        </p>
      </div>
    </div>
  );
}

const closetFilterOptions = [
  "All",
  "Tops",
  "Bottoms",
  "Shoes",
  "Layers",
  "Accessories",
] as const;

function matchesClosetFilter(item: OutfitItem, filter: (typeof closetFilterOptions)[number]) {
  if (filter === "All") return true;

  const category = item.category.toLowerCase();
  if (filter === "Tops") return category === "top";
  if (filter === "Bottoms") return category === "bottom";
  if (filter === "Shoes") return category === "shoes";
  if (filter === "Layers") return category === "layer" || category === "outerwear";
  return category === "accessories" || category === "accessory";
}

function ClosetPickerModal({
  activeCategory,
  items,
  onApply,
  onClose,
  onToggleItem,
  searchQuery,
  selectedIds,
  setActiveCategory,
  setSearchQuery,
}: {
  activeCategory: (typeof closetFilterOptions)[number];
  items: OutfitItem[];
  onApply: () => void;
  onClose: () => void;
  onToggleItem: (item: OutfitItem) => void;
  searchQuery: string;
  selectedIds: string[];
  setActiveCategory: (category: (typeof closetFilterOptions)[number]) => void;
  setSearchQuery: (query: string) => void;
}) {
  const filteredItems = items.filter((item) => {
    const searchText = `${item.name} ${item.category}`.toLowerCase();
    return (
      matchesClosetFilter(item, activeCategory) &&
      searchText.includes(searchQuery.trim().toLowerCase())
    );
  });

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-zinc-950/60 px-3 py-3 backdrop-blur-md sm:px-5">
      <div className="flex max-h-[94vh] w-full max-w-5xl flex-col rounded-xl border border-white/20 bg-[#f7f8f3] p-4 shadow-2xl sm:p-5">
        <div className="flex flex-col gap-3 border-b border-zinc-200 pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">
              Closet
            </p>
            <h2 className="mt-1 text-3xl font-black tracking-normal">Your virtual closet</h2>
            <p className="mt-1 text-sm font-bold leading-6 text-zinc-500">
              Choose saved clothing items to put on the model.
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-fit rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-black text-zinc-600 shadow-sm active:translate-y-1 active:shadow-inner"
          >
            Cancel
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {closetFilterOptions.map((option) => (
              <button
                key={option}
                onClick={() => setActiveCategory(option)}
                className={`rounded-md border px-3 py-2 text-xs font-black transition active:translate-y-1 active:shadow-inner ${
                  activeCategory === option
                    ? "border-zinc-950 bg-zinc-950 text-white"
                    : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50"
                }`}
              >
                {option}
              </button>
            ))}
          </div>
          <input
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            className="min-h-10 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-bold outline-none focus:border-zinc-950 lg:w-72"
            placeholder="Search closet..."
          />
        </div>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto pr-1">
          {items.length === 0 ? (
            <div className="grid min-h-72 place-items-center rounded-xl border border-dashed border-zinc-300 bg-white/70 p-6 text-center">
              <p className="max-w-sm text-sm font-bold leading-6 text-zinc-500">
                Your closet is empty. Save clothing items to reuse them later.
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="grid min-h-72 place-items-center rounded-xl border border-dashed border-zinc-300 bg-white/70 p-6 text-center">
              <p className="text-sm font-bold text-zinc-500">No closet items match this filter.</p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filteredItems.map((item) => {
                const selected = selectedIds.includes(item.id);
                return (
                  <button
                    key={item.id}
                    onClick={() => onToggleItem(item)}
                    className={`overflow-hidden rounded-xl border bg-white text-left shadow-sm transition active:translate-y-1 active:shadow-inner ${
                      selected ? "border-emerald-500 ring-2 ring-emerald-200" : "border-zinc-200"
                    }`}
                  >
                    <div className="relative aspect-square bg-zinc-100">
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                      {selected && (
                        <span className="absolute right-2 top-2 rounded-full bg-emerald-500 px-2 py-1 text-xs font-black text-zinc-950">
                          Selected
                        </span>
                      )}
                    </div>
                    <div className="p-3">
                      <p className="truncate text-sm font-black text-zinc-900">{item.name}</p>
                      <p className="mt-1 text-xs font-black uppercase tracking-[0.14em] text-zinc-500">
                        {item.category}
                      </p>
                      <p className="mt-2 text-xs font-bold leading-5 text-zinc-500">
                        Saved closet item ready to reuse in this outfit.
                      </p>
                      <span className="mt-3 block rounded-md bg-zinc-950 px-3 py-2 text-center text-xs font-black text-white">
                        {selected ? "Remove" : "Select"}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2 border-t border-zinc-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs font-bold text-zinc-500">
            {selectedIds.length} selected. Applying replaces matching outfit categories.
          </p>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-md border border-zinc-200 bg-white px-4 py-3 text-sm font-black text-zinc-700 shadow-sm active:translate-y-1 active:shadow-inner"
            >
              Cancel
            </button>
            <button
              onClick={onApply}
              className="button-sheen rounded-md bg-emerald-500 px-4 py-3 text-sm font-black text-zinc-950 shadow-lg shadow-emerald-500/20 active:translate-y-1 active:shadow-inner"
            >
              Apply to model
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function InteractiveMannequin({ gender }: { gender: Profile["gender"] }) {
  const model = mannequinModels[gender];
  const embedUrl = getSketchfabEmbedUrl(model.uid);

  return (
    <div className="relative h-full min-h-0 overflow-hidden">
      <div className="absolute inset-0 studio-grid opacity-60" />
      <div
        className="sketchfab-stage relative z-10 h-full min-h-0"
        style={{ "--model-thumbnail": `url(${model.thumbnailUrl})` } as CSSProperties}
      >
        <iframe
          key={model.uid}
          title={`${model.name} by ${model.author}`}
          src={embedUrl}
          className="h-full min-h-0 w-full border-0"
          allow="autoplay; fullscreen; xr-spatial-tracking"
          allowFullScreen
        />
      </div>
      <div className="pointer-events-none absolute bottom-5 left-1/2 z-20 w-[min(92%,720px)] -translate-x-1/2 rounded-full border border-white/12 bg-zinc-950/70 px-4 py-2 text-center text-xs font-black text-white/75 backdrop-blur">
        Drag inside the viewer to rotate. The stop and viewer controls are hidden for demo safety.
      </div>
    </div>
  );
}

export default function Home() {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile>(defaultProfile);
  const [showProfile, setShowProfile] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("Top");
  const [closetItems, setClosetItems] = useState<OutfitItem[]>([]);
  const [closetMessage, setClosetMessage] = useState("");
  const [clothingNotes, setClothingNotes] = useState("");
  const [generatedImageUrl, setGeneratedImageUrl] = useState("");
  const [generatedModelUrl, setGeneratedModelUrl] = useState("");
  const [generationMessage, setGenerationMessage] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGenerating3D, setIsGenerating3D] = useState(false);
  const [isUploadingClothing, setIsUploadingClothing] = useState(false);
  const [isClosetOpen, setIsClosetOpen] = useState(false);
  const [isPremium, setIsPremium] = useState(false);
  const [outfit, setOutfit] = useState<Record<string, OutfitItem>>({});
  const [upgradeReason, setUpgradeReason] = useState<UpgradeReason | null>(null);
  const [activeClosetCategory, setActiveClosetCategory] =
    useState<(typeof closetFilterOptions)[number]>("All");
  const [closetSearchQuery, setClosetSearchQuery] = useState("");
  const [selectedClosetItemIds, setSelectedClosetItemIds] = useState<string[]>([]);

  const accountEmail = authUser?.email || profile.email || "guest";

  function openUpgradeModal(reason: UpgradeReason) {
    setUpgradeReason(reason);
  }

  function closeUpgradeModal() {
    setUpgradeReason(null);
  }

  function handleStartWeeklySubscription() {
    setGenerationMessage("Payment checkout not connected yet.");
  }

  function handleStartMonthlySubscription() {
    setGenerationMessage("Payment checkout not connected yet.");
  }

  async function getDailyLimitPaywallTime() {
    if (isPremium) return null;
    return getNextGenerationTime(accountEmail, authUser?.id);
  }

  function openClosetPicker() {
    if (!isPremium) {
      openUpgradeModal("wardrobe_history");
      setClosetMessage("Wardrobe history and saved clothing reuse are premium features.");
      return;
    }

    setSelectedClosetItemIds(Object.values(outfit).map((item) => item.id));
    setIsClosetOpen(true);
  }

  function closeClosetPicker() {
    setIsClosetOpen(false);
  }

  function toggleClosetItemSelection(item: OutfitItem) {
    setSelectedClosetItemIds((current) =>
      current.includes(item.id)
        ? current.filter((id) => id !== item.id)
        : [...current, item.id]
    );
  }

  function applySelectedClosetItemsToModel() {
    const selectedItems = closetItems.filter((item) =>
      selectedClosetItemIds.includes(item.id)
    );

    setOutfit((current) => {
      const next = { ...current };
      for (const item of selectedItems) {
        next[item.category] = item;
      }
      return next;
    });
    setGenerationMessage(
      selectedItems.length
        ? `Applied ${selectedItems.length} closet item${selectedItems.length === 1 ? "" : "s"} to the model.`
        : "No closet items selected."
    );
    setIsClosetOpen(false);
  }

  useEffect(() => {
    const savedProfile = window.localStorage.getItem("wardrobe-ai-profile-lite");
    if (savedProfile) {
      setProfile(JSON.parse(savedProfile) as Profile);
    } else {
      setShowProfile(true);
    }
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured) return;

    supabase.auth.getUser().then(({ data }) => {
      if (data.user) {
        setAuthUser(data.user);
        setProfile((current) => ({
          ...current,
          email: data.user.email || current.email,
        }));
        setShowProfile(false);
      }
    });

    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setAuthUser(session?.user || null);
      if (session?.user) {
        setProfile((current) => ({
          ...current,
          email: session.user.email || current.email,
        }));
        setShowProfile(false);
      }
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const savedCloset = window.localStorage.getItem("wardrobe-ai-closet-items");
    if (savedCloset) {
      setClosetItems(JSON.parse(savedCloset) as OutfitItem[]);
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem("wardrobe-ai-closet-items", JSON.stringify(closetItems));
  }, [closetItems]);

  useEffect(() => {
    if (!isSupabaseConfigured || !authUser) return;

    let isActive = true;

    async function loadSupabaseCloset() {
      let usedStoragePathFallback = false;
      let response = await supabase
        .from("clothing_items")
        .select("id,name,category,image_url,storage_path,created_at,user_id,user_email")
        .or(`user_id.eq.${authUser.id},user_email.eq.${authUser.email}`)
        .order("created_at", { ascending: false });

      if (response.error) {
        usedStoragePathFallback = true;
        response = await supabase
          .from("clothing_items")
          .select("id,name,category,image_url,storage_path,created_at")
          .order("created_at", { ascending: false });
      }

      if (!isActive) return;

      if (response.error) {
        setClosetMessage(`Supabase closet is not ready: ${response.error.message}`);
        return;
      }

      if (response.data) {
        const rows = usedStoragePathFallback
          ? response.data.filter((row) =>
              String((row as ClosetRow).storage_path || "").startsWith(`${authUser.id}/`)
            )
          : response.data;
        setClosetItems(
          keepOneItemPerCategory(
            rows.map((row) => mapClosetRow(row as ClosetRow))
          )
        );
        setClosetMessage("Closet loaded from Supabase.");
      }
    }

    loadSupabaseCloset();

    return () => {
      isActive = false;
    };
  }, [authUser]);

  useEffect(() => {
    if (!isSupabaseConfigured || !authUser) return;

    let isActive = true;

    async function loadSupabaseProfile() {
      let response = await supabase
        .from("profile")
        .select("id,user_id,email,gender,ethnicity,height,weight,is_premium,updated_at")
        .eq("user_id", authUser.id)
        .maybeSingle();

      if (response.error) {
        response = await supabase
          .from("profile")
          .select("id,gender,height,weight,updated_at")
          .eq("id", 1)
          .maybeSingle();
      }

      if (!isActive || response.error || !response.data) return;

      const row = response.data as ProfileRow;
      setProfile((current) => ({
        ...current,
        email: row.email || authUser.email || current.email,
        ethnicity: row.ethnicity || current.ethnicity,
        gender: mapSavedGender(row.gender),
        height: row.height || current.height,
        weight: row.weight || current.weight,
      }));
      setIsPremium(Boolean(row.is_premium));
    }

    loadSupabaseProfile();

    return () => {
      isActive = false;
    };
  }, [authUser]);

  async function signInWithGoogle() {
    if (!isSupabaseConfigured) {
      setClosetMessage("Supabase is not configured yet.");
      return;
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: window.location.origin + window.location.pathname,
      },
    });

    if (error) {
      setClosetMessage(`Google sign-in failed: ${error.message}`);
    }
  }

  async function signInOrRegisterWithEmail(
    mode: "signin" | "register",
    email: string,
    password: string
  ) {
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) throw new Error("Enter your email first.");
    if (password.length < 8) throw new Error("Password must be at least 8 characters.");

    if (mode === "register") {
      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          data: {
            app_name: "Wardrobe AI",
          },
          emailRedirectTo: window.location.origin + window.location.pathname,
        },
      });

      if (error) throw new Error(error.message);

      setProfile((current) => ({ ...current, email: normalizedEmail }));

      if (data.user && !data.session) {
        return "Account created. Check your email for the welcome/confirmation message, then sign in.";
      }

      return "Welcome to Wardrobe AI. Your account is ready.";
    }

    const { error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });

    if (error) throw new Error(error.message);

    setProfile((current) => ({ ...current, email: normalizedEmail }));
    return "Signed in. Review your profile, then enter the studio.";
  }

  async function sendPasswordReset(email: string) {
    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) throw new Error("Enter your email first.");

    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: window.location.origin + window.location.pathname,
    });

    if (error) throw new Error(error.message);

    return "Password reset sent. Check your email for the reset link.";
  }

  async function signOut() {
    await supabase.auth.signOut();
    setAuthUser(null);
    setClosetItems([]);
    setOutfit({});
    setShowProfile(true);
  }

  function enterAsGuest() {
    setShowProfile(false);
    setClosetMessage("Guest mode is temporary. Profiles and closet items will not be saved.");
  }

  async function saveProfile() {
    window.localStorage.setItem("wardrobe-ai-profile-lite", JSON.stringify(profile));

    if (isSupabaseConfigured && authUser) {
      let response = await supabase.from("profile").upsert({
        user_id: authUser.id,
        email: authUser.email || profile.email,
        ethnicity: profile.ethnicity,
        gender: profile.gender,
        height: profile.height,
        is_premium: isPremium,
        updated_at: new Date().toISOString(),
        weight: profile.weight,
      }, { onConflict: "user_id" });

      if (response.error) {
        response = await supabase.from("profile").upsert({
          id: 1,
          gender: profile.gender,
          height: profile.height,
          updated_at: new Date().toISOString(),
          weight: profile.weight,
        });
      }

      if (response.error) {
        setClosetMessage(
          `Profile saved locally, but Supabase profile failed: ${response.error.message}`
        );
      } else {
        setClosetMessage("Profile saved to Supabase.");
      }
    }

    setShowProfile(false);
  }

  async function uploadClosetImage(file: File) {
    if (!isSupabaseConfigured || !authUser || !isPremium) {
      return {
        imageUrl: await fileToDataUrl(file),
        storagePath: undefined,
      };
    }

    const extension = file.name.split(".").pop() || "png";
    const safeId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.round(Math.random() * 100000)}`;
    const storagePath = `${authUser.id}/${selectedCategory.toLowerCase()}-${safeId}.${extension}`;
    const { error: uploadError } = await supabase.storage
      .from("clothing")
      .upload(storagePath, file, {
        contentType: file.type || "image/png",
        upsert: false,
      });

    if (uploadError) {
      throw new Error(uploadError.message);
    }

    const { data } = supabase.storage.from("clothing").getPublicUrl(storagePath);

    return {
      imageUrl: data.publicUrl,
      storagePath,
    };
  }

  async function handleClothingUpload(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;

    setIsUploadingClothing(true);

    try {
      const imageUrl = await fileToDataUrl(file);
      const item: OutfitItem = {
        id: outfit[selectedCategory]?.id || `${selectedCategory}-${Date.now()}`,
        category: selectedCategory,
        imageUrl,
        name: file.name.replace(/\.[^.]+$/, ""),
        createdAt: new Date().toISOString(),
      };

      setOutfit((current) => ({ ...current, [selectedCategory]: item }));
      setGenerationMessage(`Added ${selectedCategory.toLowerCase()} reference: ${file.name}`);
    } catch (error) {
      setGenerationMessage(
        error instanceof Error
          ? `Upload failed: ${error.message}`
          : "Upload failed. Try another image."
      );
    } finally {
      setIsUploadingClothing(false);
    }
  }

  async function handleSaveToCloset() {
    const currentItem = outfit[selectedCategory];

    if (!currentItem) {
      setGenerationMessage(`Add a ${selectedCategory.toLowerCase()} item before saving.`);
      return;
    }

    if (!authUser || !isPremium) {
      openUpgradeModal("save_outfit");
      setClosetMessage("Saving clothing for future reuse requires premium.");
      return;
    }

    setClosetMessage("Saving clothing to your closet...");

    try {
      let item = currentItem;

      if (isSupabaseConfigured) {
        const fileResponse = await fetch(currentItem.imageUrl);
        const blob = await fileResponse.blob();
        const file = new File([blob], `${currentItem.name}.png`, {
          type: blob.type || "image/png",
        });
        const uploadedImage = await uploadClosetImage(file);
        item = {
          ...currentItem,
          imageUrl: uploadedImage.imageUrl,
          storagePath: uploadedImage.storagePath,
        };

        const existingForCategory = closetItems.find(
          (closetItem) => closetItem.category === selectedCategory
        );
        const row = {
          category: item.category,
          image_url: item.imageUrl,
          name: item.name,
          storage_path: item.storagePath || null,
          user_email: authUser.email,
          user_id: authUser.id,
        };
        let request = existingForCategory?.id
          ? supabase.from("clothing_items").update(row).eq("id", existingForCategory.id)
          : supabase.from("clothing_items").insert(row);
        let { error } = await request;

        if (error) {
          const fallbackRow = {
            category: item.category,
            image_url: item.imageUrl,
            name: item.name,
            storage_path: item.storagePath || null,
          };
          request = existingForCategory?.id
            ? supabase.from("clothing_items").update(fallbackRow).eq("id", existingForCategory.id)
            : supabase.from("clothing_items").insert(fallbackRow);
          const fallbackResponse = await request;
          error = fallbackResponse.error;
        }

        if (error) throw new Error(error.message);
      }

      setClosetItems((current) => [
        item,
        ...current.filter((closetItem) => closetItem.category !== selectedCategory),
      ]);
      setClosetMessage("Saved to closet.");
      setGenerationMessage(`Saved ${selectedCategory.toLowerCase()} to your closet.`);
    } catch (error) {
      setClosetMessage(
        error instanceof Error
          ? `Save failed: ${error.message}`
          : "Save failed. Check Supabase Storage setup."
      );
    }
  }

  async function generateTryOn() {
    const nextGenerationTime = await getDailyLimitPaywallTime();
    if (nextGenerationTime) {
      openUpgradeModal("daily_limit");
      setGenerationMessage(
        `You've used your free outfit generation for today. Try again after ${nextGenerationTime.toLocaleString()}, or upgrade to generate more today.`
      );
      return;
    }

    setIsGenerating(true);
    setGeneratedImageUrl("");
    setGenerationMessage("Generating a full-body wardrobe preview with OpenAI...");

    try {
      const model = mannequinModels[profile.gender];
      const response = await fetch("/api/try-on", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelImageUrl: model.thumbnailUrl,
          outfit,
          bodyProfile: {
            clothingNotes,
            ethnicity: profile.ethnicity,
            gender: profile.gender,
            height: profile.height,
            modelSource: `default Sketchfab model: ${model.name}`,
            weight: profile.weight,
          },
        }),
      });

      const payload = (await response.json()) as {
        generatedImageUrl?: string;
        message?: string;
        success?: boolean;
      };

      if (!response.ok || !payload.success || !payload.generatedImageUrl) {
        throw new Error(payload.message || "OpenAI did not return a generated image.");
      }

      setGeneratedImageUrl(payload.generatedImageUrl);
      await saveGenerationTime(accountEmail, authUser?.id);
      setGenerationMessage(payload.message || "Virtual try-on preview generated.");
    } catch (error) {
      setGenerationMessage(error instanceof Error ? error.message : "Generation failed.");
    } finally {
      setIsGenerating(false);
    }
  }

  async function generate3DModel() {
    const nextGenerationTime = await getDailyLimitPaywallTime();
    if (nextGenerationTime) {
      openUpgradeModal("daily_limit");
      setGenerationMessage(
        `You've used your free outfit generation for today. Try again after ${nextGenerationTime.toLocaleString()}, or upgrade to generate more today.`
      );
      return;
    }

    setIsGenerating3D(true);
    setGeneratedModelUrl("");
    setGenerationMessage("Generating a rotatable full-body 3D outfit model with Tripo...");

    try {
      const response = await fetch("/api/generate-3d", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outfit,
          bodyProfile: {
            clothingNotes,
            ethnicity: profile.ethnicity,
            gender: profile.gender,
            height: profile.height,
            weight: profile.weight,
          },
        }),
      });

      const payload = (await response.json()) as {
        generatedModelUrl?: string;
        message?: string;
        success?: boolean;
      };

      if (!response.ok || !payload.success) {
        throw new Error(payload.message || "3D generation did not start.");
      }

      if (payload.generatedModelUrl) {
        setGeneratedModelUrl(payload.generatedModelUrl);
        await saveGenerationTime(accountEmail, authUser?.id);
      }

      setGenerationMessage(payload.message || "3D model generated.");
    } catch (error) {
      setGenerationMessage(error instanceof Error ? error.message : "3D generation failed.");
    } finally {
      setIsGenerating3D(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#eef2ee] text-zinc-950">
      {showProfile && (
        <ProfileModal
          authUser={authUser}
          onEmailAuth={signInOrRegisterWithEmail}
          onForgotPassword={sendPasswordReset}
          onGuestEnter={enterAsGuest}
          onGoogleSignIn={signInWithGoogle}
          onSignOut={signOut}
          profile={profile}
          setProfile={setProfile}
          onClose={saveProfile}
        />
      )}
      {upgradeReason && (
        <SubscriptionModal
          onClose={closeUpgradeModal}
          onStartMonthly={handleStartMonthlySubscription}
          onStartWeekly={handleStartWeeklySubscription}
          reason={upgradeReason}
        />
      )}
      {isClosetOpen && (
        <ClosetPickerModal
          activeCategory={activeClosetCategory}
          items={closetItems}
          onApply={applySelectedClosetItemsToModel}
          onClose={closeClosetPicker}
          onToggleItem={toggleClosetItemSelection}
          searchQuery={closetSearchQuery}
          selectedIds={selectedClosetItemIds}
          setActiveCategory={setActiveClosetCategory}
          setSearchQuery={setClosetSearchQuery}
        />
      )}

      <div className="mx-auto flex h-screen max-w-[1560px] flex-col overflow-hidden px-3 py-3 sm:px-4 max-md:h-auto max-md:min-h-screen max-md:overflow-auto">
        <header className="flex shrink-0 flex-col gap-2 border-b border-zinc-200 pb-3 md:min-h-[72px] lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-lg bg-zinc-950 text-white shadow-xl shadow-zinc-950/15">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-black uppercase tracking-[0.24em] text-zinc-500">
                Wardrobe AI
              </p>
              <h1 className="text-2xl font-black tracking-normal">Try-on studio</h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowProfile(true)}
              className="rounded-md border border-zinc-200 bg-white px-3 py-2 text-xs font-black text-zinc-700 shadow-sm active:translate-y-1 active:shadow-inner"
            >
              {profile.email || "Connect Gmail"}
            </button>
            {authUser && (
              <button
                onClick={signOut}
                className="rounded-md border border-zinc-200 bg-white px-3 py-2 text-xs font-black text-zinc-700 shadow-sm active:translate-y-1 active:shadow-inner"
              >
                Sign out
              </button>
            )}
            <button
              onClick={openClosetPicker}
              className="rounded-md border border-zinc-200 bg-white px-3 py-2 text-xs font-black text-zinc-700 shadow-sm active:translate-y-1 active:shadow-inner"
            >
              Closet
            </button>
            <div className="rounded-md border border-zinc-200 bg-white px-3 py-2 text-xs font-black text-zinc-700 shadow-sm">
              {profile.gender} · {profile.ethnicity}
            </div>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 gap-4 py-3 xl:grid-cols-[minmax(0,1fr)_380px] max-xl:overflow-auto max-xl:pb-6">
          <section className="relative min-h-0 overflow-hidden rounded-xl bg-zinc-950 shadow-2xl shadow-zinc-950/20 max-xl:min-h-[620px] max-md:min-h-[520px]">
            <div className="absolute inset-0 runway-surface" />
            <div className="relative flex h-full min-h-0 flex-col">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-3 text-white">
                <div />
                <div className="flex gap-2">
                  {(["Woman", "Man"] as const).map((gender) => (
                    <button
                      key={gender}
                      onClick={() => setProfile({ ...profile, gender })}
                      className={`rounded-md border px-3 py-2 text-xs font-black transition active:translate-y-1 active:shadow-inner ${
                        profile.gender === gender
                          ? "border-emerald-300 bg-emerald-300 text-zinc-950"
                          : "border-white/10 bg-zinc-950/55 text-white hover:bg-zinc-950/70"
                      }`}
                    >
                      {gender}
                    </button>
                  ))}
                </div>
              </div>

              <InteractiveMannequin gender={profile.gender} />
            </div>
          </section>

          <aside className="min-h-0 overflow-y-auto rounded-xl border border-zinc-200 bg-white p-3 shadow-sm max-xl:overflow-visible">
            <section>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-zinc-500">
                Try-on setup
              </p>
              <h2 className="text-lg font-black">Build the reference</h2>

              <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
                {clothingCategories.map((category) => (
                  <button
                    key={category}
                    onClick={() => setSelectedCategory(category)}
                    className={`min-h-10 shrink-0 rounded-full border px-4 py-2 text-center text-xs font-black transition active:translate-y-1 active:shadow-inner ${
                      selectedCategory === category
                        ? "border-zinc-950 bg-zinc-950 text-white"
                        : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-white"
                    }`}
                  >
                    {category}
                  </button>
                ))}
              </div>

              <div className="mt-4 rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <label className="flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-white px-4 py-4 text-center transition hover:border-zinc-950 hover:bg-zinc-50 active:translate-y-1 active:shadow-inner">
                  <span className="grid h-10 w-10 place-items-center rounded-lg bg-zinc-950 text-white">
                    <UploadCloud className="h-5 w-5" />
                  </span>
                  <span className="mt-3 block text-sm font-black">
                    {isUploadingClothing ? "Adding image..." : "Upload clothing image"}
                  </span>
                  <span className="mt-1 block text-xs font-bold leading-5 text-zinc-500">
                    Drag and drop or click to upload. Use this item for the current try-on.
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={isUploadingClothing}
                    onChange={(event) => handleClothingUpload(event.currentTarget.files)}
                  />
                </label>
                <button
                  onClick={openClosetPicker}
                  className="mt-3 flex h-11 w-full items-center justify-center rounded-md border border-zinc-200 bg-white px-3 text-sm font-black text-zinc-800 shadow-sm hover:bg-zinc-50 active:translate-y-1 active:shadow-inner"
                >
                  Choose from closet
                </button>
              </div>

              {Object.values(outfit).length > 0 && (
                <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-2 text-xs font-bold leading-5 text-zinc-600">
                  {Object.values(outfit)
                    .map((item) => `${item.category}: ${item.name}`)
                    .join(" · ")}
                </div>
              )}

              <div className="mt-4">
                <label className="text-xs font-black uppercase tracking-[0.16em] text-zinc-500">
                  Clothing notes
                </label>
              <textarea
                value={clothingNotes}
                onChange={(event) => setClothingNotes(event.target.value)}
                  className="mt-2 min-h-20 w-full resize-none rounded-md border border-zinc-200 bg-zinc-50 px-3 py-3 text-sm font-semibold outline-none transition focus:border-zinc-950 focus:bg-white"
                  placeholder="Describe the item, fit, color, or outfit idea..."
              />
              </div>

              <button
                onClick={generateTryOn}
                disabled={isGenerating}
                className="button-sheen mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-md bg-zinc-950 px-3 text-sm font-black text-white shadow-lg shadow-zinc-950/15 hover:bg-zinc-800 active:translate-y-1 active:shadow-inner disabled:cursor-wait disabled:opacity-70"
              >
                <WandSparkles className="h-4 w-4" />
                {isGenerating ? "Generating..." : "Generate virtual try-on preview"}
              </button>

              <button
                onClick={generate3DModel}
                disabled={isGenerating3D}
                className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-md border border-zinc-200 bg-white px-3 text-sm font-black text-zinc-900 shadow-sm hover:bg-zinc-50 active:translate-y-1 active:shadow-inner disabled:cursor-wait disabled:opacity-70"
              >
                <WandSparkles className="h-4 w-4" />
                {isGenerating3D ? "Building 3D..." : "Generate full-body 3D outfit model"}
              </button>
              <p className="mt-2 text-xs font-bold leading-5 text-zinc-500">
                Virtual try-on creates a rendered wardrobe preview. The 3D outfit model creates a rotatable full-body result.
              </p>

              <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
                <button
                  onClick={handleSaveToCloset}
                  className="flex h-11 w-full items-center justify-center rounded-md border border-zinc-200 bg-white px-3 text-sm font-black text-zinc-900 shadow-sm hover:bg-zinc-50 active:translate-y-1 active:shadow-inner"
                >
                  Save to closet
                </button>
                <p className="mt-2 text-xs font-bold leading-5 text-zinc-500">
                  Saving clothing for future reuse requires premium.
                </p>
              </div>

              {generationMessage && (
                <p className="mt-2 rounded-lg bg-zinc-50 p-2 text-xs font-bold leading-5 text-zinc-600">
                  {generationMessage}
                </p>
              )}

              {generatedImageUrl && (
                <img
                  src={generatedImageUrl}
                  alt="Generated virtual try-on wardrobe preview"
                  className="mt-2 max-h-[34vh] w-full rounded-lg border border-zinc-200 object-contain"
                />
              )}

              {generatedModelUrl && (
                <div className="mt-2 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-950">
                  <model-viewer
                    src={generatedModelUrl}
                    camera-controls
                    auto-rotate
                    interaction-prompt="none"
                    shadow-intensity="1"
                    exposure="0.9"
                    className="h-80 max-h-[34vh] w-full bg-zinc-950"
                  />
                </div>
              )}
            </section>
            <section className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs font-bold leading-5 text-zinc-500">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-zinc-500">
                Model source
              </p>
              <a
                href={mannequinModels[profile.gender].sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 block text-sm font-black text-zinc-950 underline-offset-4 hover:underline"
              >
                {mannequinModels[profile.gender].name}
              </a>
              <p>
                By {mannequinModels[profile.gender].author} on Sketchfab.{" "}
                {mannequinModels[profile.gender].credit}.
              </p>
            </section>

            <section className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-zinc-500">
                Stylist
              </p>
              <h2 className="text-xl font-black">Closet chat</h2>
              <div className="mt-2 rounded-lg border border-zinc-200 bg-white p-2 text-xs font-semibold leading-5 text-zinc-600">
                <Bot className="mb-2 h-5 w-5 text-zinc-500" />
                {isPremium
                  ? "Upload closet pieces, then ask for a summer outfit, date look, or casual day fit."
                  : "Premium feature. Upgrade to have AI create outfits from your closet."}
              </div>
              <textarea
                disabled={!isPremium}
                className="mt-2 min-h-16 w-full resize-none rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm font-semibold outline-none focus:border-zinc-950"
                placeholder="I want a summer outfit..."
              />
              {outfitCreatorIsPaywalled && !isPremium && (
                <button
                  onClick={() => openUpgradeModal("reuse_clothing")}
                  className="mt-2 w-full rounded-md bg-zinc-950 px-3 py-2 text-sm font-black text-white active:translate-y-1 active:shadow-inner"
                >
                  Upgrade to unlock
                </button>
              )}
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
