"use client";

import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  ArrowUpRight,
  Bookmark,
  Box,
  Camera,
  Ghost,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Share2,
  Sparkles,
  Settings,
  Shirt,
  Trash2,
  UploadCloud,
  Users,
  WandSparkles,
  X,
} from "lucide-react";
import {
  AnimatedPage,
  FitRotator,
  ModalShell,
  Reveal,
  StatusChip,
} from "@/app/components/motion";
import {
  InspectorSection,
  ModeRail,
  PremiumEmptyState,
  StepBar,
  UsageBadge,
  WorkspaceShell,
  type ModeDef,
} from "@/app/components/atelier";
import { ThemeSegmentedControl, ThemeToggle } from "@/app/components/theme";
import { CenterToast, EMPTY_TOAST, type ToastState, type ToastType } from "@/app/components/CenterToast";
import { ImagePreviewModal } from "@/app/components/ImagePreviewModal";
import {
  type BillingInterval,
  isDevProToggleAvailable,
  readDevProOverride,
  startCheckoutPlaceholder,
  writeDevProOverride,
} from "@/lib/billing";
import {
  getWelcomeName,
  isPremiumUser,
  isRegisteredUser,
  markWelcomeOfferSeen,
  shouldShowPremiumWelcome,
  welcomeGreeting,
} from "@/lib/account";
import { getSource2DImageFor3DJob, isRenderableImageUrl } from "@/lib/image-url";
import {
  deleteCloudAIModel,
  deleteCloudClosetItems,
  deleteCloudSavedOutfit,
  fetchCloudAIModels,
  fetchCloudSavedOutfits,
  fetchCloud3DJobs,
  fetchCloudClosetItems,
  fetchCloudLooks,
  fetchCloudUserState,
  push3DJobsToCloud,
  pushAIModelsToCloud,
  pushClosetItemsToCloud,
  pushLooksToCloud,
  pushSavedOutfitsToCloud,
  pushUserStateToCloud,
  uploadClosetImageForUser,
} from "@/lib/account-sync";
import type { User } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import {
  canGenerate2D,
  canGenerate3D,
  canUploadClothing,
  expireFreeTemporaryClosetItems,
  getCategoryUploadCount,
  getClosetStorageUsed,
  getNextFreeResetTime,
  getPlanUsageSnapshot,
  isPaidUser,
  planLimits,
  record2DGeneration,
  record3DGeneration,
  recordClothingUpload,
} from "@/lib/plan-limits";
import {
  deleteJobAsset,
  getClosetItems,
  getCurrentOutfit,
  getJobAsset,
  getSavedLooks,
  migrateLegacyLocalStorage,
  saveClosetItems,
  saveCurrentOutfit,
  saveJobAsset,
  saveLooks,
} from "@/lib/wardrobe-store";
import {
  MAX_PERSISTED_JOBS,
  isInlineBinaryUrl,
  persistableUrl,
  safeGetJobs,
  safeSetJobs,
} from "@/lib/job-storage";
import { buildSharePath, type ShareKind } from "@/lib/share-link";
import {
  buildGhostPrompt,
  GHOST_ADVANCED_OPTIONS,
  GHOST_DEFAULT_ADVANCED,
  GHOST_GARMENT_TYPES,
  GHOST_NEGATIVE_PROMPT,
  GHOST_OUTPUT_STYLES,
  GHOST_SOURCE_KINDS,
} from "@/lib/ghost-prompt";
import { PlanUsageCard } from "@/app/components/PlanCards";
import ModelViewer3D, { type ModelViewerStatus } from "@/app/components/ModelViewer3D";

type Profile = {
  name: string;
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
type ClothingCategory = (typeof clothingCategories)[number];
const outfitCreatorIsPaywalled = true;
const freeGenerationLimit = planLimits.free2DGenerationsPerDay;
const freeUploadLimitPerCategory = planLimits.freeUploadsPerCategory;
const userInputCharLimit = 400;
const maxClothingUploadBytes = planLimits.maxUploadBytes;
const closetStorageLimitBytes = planLimits.closetStorageBytes;
const quick2DProvider = "fashn";
const threeDProvider = "tripo";

// Async 3D polling: statuses still "in progress", and when to give up on a job
// that never reported completion (stale guard, ~25 min).
const ACTIVE_3D_STATUSES = new Set(["queued", "generating", "texturing"]);
const THREE_D_STALE_MS = 25 * 60 * 1000;

// Gallery collapse: the 2D gallery and the 3D job list each start at this many
// cards and expand in batches, with independent counts, so neither becomes a
// giant endless list. "Show less" only hides cards — results are never deleted.
const GALLERY_INITIAL_VISIBLE = 6;
const GALLERY_SHOW_MORE_BATCH = 4;

type AppPage =
  | "tryon"
  | "product"
  | "ghost"
  | "models"
  | "studio3d"
  | "closet"
  | "settings";
type ClosetPageFilter = "All" | ClothingCategory;

// The two studios that share the FASHN outfit-builder workflow. "tryon" frames
// it model-first, "product" frames it product-first — same generation engine.
const FASHN_STUDIO_PAGES: AppPage[] = ["tryon", "product"];
const CLOSET_STRIP_PAGES: AppPage[] = ["tryon", "product", "ghost"];

// Midnight Atelier mode metadata: rail entries + per-mode masthead copy.
const STUDIO_MODES: Array<ModeDef<AppPage>> = [
  { id: "tryon", label: "Try-On", icon: Shirt },
  { id: "product", label: "Product", icon: Camera },
  { id: "ghost", label: "Ghost", icon: Ghost },
  { id: "models", label: "Models", icon: Users },
  { id: "studio3d", label: "3D", icon: Box },
  { id: "closet", label: "Closet", icon: Archive },
];

const MODE_META: Record<AppPage, { eyebrow: string; title: string }> = {
  tryon: { eyebrow: "The Fitting Room", title: "Build the look." },
  product: { eyebrow: "Product Shots", title: "Product, on model." },
  ghost: { eyebrow: "The Invisible Model", title: "Ghost mannequin shots." },
  models: { eyebrow: "The Casting", title: "Choose your model." },
  studio3d: { eyebrow: "The Form Studio", title: "Looks, in three dimensions." },
  closet: { eyebrow: "The Archive", title: "Your digital wardrobe." },
  settings: { eyebrow: "Preferences", title: "Account & studio." },
};

type ModelPreferences = {
  age: string;
  bodyType: string;
  hairColor: string;
  hairStyle: string;
  skinTone: string;
  styleAesthetic: string;
};

const defaultModelPreferences: ModelPreferences = {
  age: "",
  bodyType: "",
  hairColor: "",
  hairStyle: "",
  skinTone: "",
  styleAesthetic: "",
};

/**
 * A reusable 2D fashion-model identity preset ("My AI Models"). Not a 3D asset
 * — these are saved prompt identities usable in the Try-On and Product-to-Model
 * studios. Built-in defaults ship with the app; custom ones are saved per
 * account (Supabase for registered users).
 */
type AIModelPreset = {
  id: string;
  name: string;
  /** Short style category shown on the card (e.g. "Streetwear / urban"). */
  tag: string;
  builtIn?: boolean;
  createdAt?: string;
  /** Card accent (CSS gradient classes) — used when no preview image exists. */
  accent: string;
  /** Placeholder art variant so each default card reads visually distinct. */
  motif?: "grid" | "diag" | "beam" | "dots" | "arc";
  /** One-line casting description. */
  description?: string;
  /** Generated/real preview portrait — swaps in over the placeholder art. */
  previewImageUrl?: string;
  /** Rotating outfit previews (tap the card to cycle). Style-matched per model. */
  outfits?: string[];
  /** 2D look images aligned 1:1 with `outfits` — same person, outfit changes.
      Static assets under /public/models, regenerable via
      scripts/generate-default-models.mjs. */
  outfitImages?: string[];
  details: ModelPreferences & { gender?: Profile["gender"] };
};

const defaultAIModels: AIModelPreset[] = [
  {
    id: "default-classic",
    name: "Amara",
    tag: "The Classic",
    description:
      "Elegant, timeless and quietly luxurious — the cleanest canvas for refined try-ons and ecommerce looks.",
    builtIn: true,
    accent: "from-stone-900 via-stone-600 to-stone-300",
    motif: "grid",
    outfits: [
      "Camel wool coat · white top · tailored trousers",
      "Navy blazer · fine knitwear · straight-leg pants",
      "Black turtleneck · long ivory coat · leather loafers",
    ],
    outfitImages: [
      "/models/default-classic-look1.webp",
      "/models/default-classic-look2.webp",
      "/models/default-classic-look3.webp",
    ],
    details: {
      ...defaultModelPreferences,
      gender: "Woman",
      age: "28",
      bodyType: "balanced, elegant",
      skinTone: "deep, rich brown",
      hairColor: "black",
      hairStyle: "natural coily hair in a sleek low bun",
      styleAesthetic: "classic refined luxury studio portrait, timeless minimal tailoring",
    },
  },
  {
    id: "default-streetwear",
    name: "Mei",
    tag: "Streetwear Muse",
    description:
      "Youthful, layered and street-led — made for oversized fits, denim and trend-forward pieces.",
    builtIn: true,
    accent: "from-indigo-950 via-violet-800 to-fuchsia-500",
    motif: "diag",
    outfits: [
      "Oversized hoodie · cargo pants · chunky sneakers",
      "Denim jacket · graphic tee · baggy jeans",
      "Bomber jacket · washed pants · retro sneakers",
    ],
    outfitImages: [
      "/models/default-streetwear-look1.webp",
      "/models/default-streetwear-look2.webp",
      "/models/default-streetwear-look3.webp",
    ],
    details: {
      ...defaultModelPreferences,
      gender: "Woman",
      age: "22",
      bodyType: "relaxed, youthful",
      skinTone: "light golden",
      hairColor: "black",
      hairStyle: "choppy collarbone-length bob with wispy bangs",
      styleAesthetic: "urban streetwear editorial, candid city daylight, relaxed confident pose",
    },
  },
  {
    id: "default-runway",
    name: "Arjun",
    tag: "Runway Edge",
    description:
      "Sharp lines and fashion-week attitude — for bold tailoring, statement and avant-garde pieces.",
    builtIn: true,
    accent: "from-zinc-950 via-neutral-800 to-rose-900",
    motif: "beam",
    outfits: [
      "Structured black blazer · tailored dark trousers",
      "Statement charcoal trench · monochrome base",
      "Avant-garde layered look · asymmetric draping",
    ],
    outfitImages: [
      "/models/default-runway-look1.webp",
      "/models/default-runway-look2.webp",
      "/models/default-runway-look3.webp",
    ],
    details: {
      ...defaultModelPreferences,
      gender: "Man",
      age: "26",
      bodyType: "tall, sculptural",
      skinTone: "warm brown",
      hairColor: "jet black",
      hairStyle: "thick hair swept back",
      styleAesthetic: "high-fashion runway editorial, dramatic studio lighting, sharp silhouette",
    },
  },
  {
    id: "default-everyday",
    name: "Mateo",
    tag: "Everyday Fit",
    description:
      "Friendly, natural and true to life — the most realistic preview for daily closet pieces.",
    builtIn: true,
    accent: "from-amber-950 via-orange-800 to-amber-400",
    motif: "dots",
    outfits: [
      "Medium-wash jeans · basic tee · white sneakers",
      "Crewneck · casual chinos · light jacket",
      "Hoodie · relaxed denim · everyday shoes",
    ],
    outfitImages: [
      "/models/default-everyday-look1.webp",
      "/models/default-everyday-look2.webp",
      "/models/default-everyday-look3.webp",
    ],
    details: {
      ...defaultModelPreferences,
      gender: "Man",
      age: "31",
      bodyType: "average, natural",
      skinTone: "warm tan",
      hairColor: "dark brown",
      hairStyle: "short curly hair with a neat fade",
      styleAesthetic: "natural daylight lifestyle photo, realistic approachable everyday styling",
    },
  },
  {
    id: "default-athletic",
    name: "Layla",
    tag: "Athletic Form",
    description:
      "Energetic, strong and performance-ready — built for gymwear and active pieces.",
    builtIn: true,
    accent: "from-cyan-950 via-teal-700 to-emerald-400",
    motif: "arc",
    outfits: [
      "Performance top · tapered joggers · trainers",
      "Training jacket · athletic shorts · runners",
      "Quarter-zip · athletic pants · performance trainers",
    ],
    outfitImages: [
      "/models/default-athletic-look1.webp",
      "/models/default-athletic-look2.webp",
      "/models/default-athletic-look3.webp",
    ],
    details: {
      ...defaultModelPreferences,
      gender: "Woman",
      age: "25",
      bodyType: "fit, athletic",
      skinTone: "olive",
      hairColor: "dark brown",
      hairStyle: "long curly hair in a high ponytail",
      styleAesthetic: "clean modern activewear campaign, bright performance lighting, athletic stance",
    },
  },
];

// Inspirational default fits that rotate across the AI Model Creation page.
// Pure UI presets — never presented as generated user outputs.
/** Distinct placeholder art per featured model (until a real preview exists). */
function motifStyle(motif?: AIModelPreset["motif"]): CSSProperties {
  switch (motif) {
    case "grid":
      return {
        backgroundImage:
          "linear-gradient(rgba(242,238,227,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(242,238,227,0.08) 1px, transparent 1px)",
        backgroundSize: "26px 26px",
      };
    case "diag":
      return {
        backgroundImage:
          "repeating-linear-gradient(135deg, rgba(242,238,227,0.08) 0 2px, transparent 2px 18px)",
      };
    case "beam":
      return {
        backgroundImage:
          "conic-gradient(from 210deg at 72% -10%, rgba(242,238,227,0.18), transparent 26%)",
      };
    case "dots":
      return {
        backgroundImage:
          "radial-gradient(rgba(242,238,227,0.11) 1.5px, transparent 1.5px)",
        backgroundSize: "20px 20px",
      };
    case "arc":
      return {
        backgroundImage:
          "radial-gradient(circle at 50% 125%, transparent 40%, rgba(242,238,227,0.1) 41%, transparent 43%, transparent 50%, rgba(242,238,227,0.08) 51%, transparent 53%)",
      };
    default:
      return {};
  }
}

const defaultFitRotation = [
  "Streetwear fit — oversized hoodie, cargo pants, retro sneakers",
  "Luxury casual fit — silk shirt, tailored trousers, loafers",
  "Minimal studio fit — white tee, straight-leg denim, clean sneakers",
  "Athletic fit — performance jacket, training shorts, runners",
  "Summer resort fit — linen shirt, light shorts, sandals",
  "Monochrome editorial fit — black turtleneck, wide-leg suit",
];

const defaultProfile: Profile = {
  name: "",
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

// Ethnicity-derived skin tone, used when the user has not filled the (collapsible)
// Model Preferences → skin tone field, so the model still matches their profile.
const skinToneByEthnicity: Record<Profile["ethnicity"], string> = {
  White: "fair, light skin tone",
  Black: "deep, rich dark-brown skin tone",
  Asian: "light-to-medium skin tone",
  Hispanic: "warm, medium tan skin tone",
  "Middle Eastern": "warm, olive/medium skin tone",
};

// Profile height is stored as inches (e.g. "71"). Convert to 5'11" so the image
// model reads it as a height, not an age/number.
function formatHeightForPrompt(raw?: string): string {
  const value = (raw || "").trim();
  if (!value) return "";
  if (/['"]|cm|ft|feet|inch/i.test(value)) return value;
  const inches = Number(value);
  if (Number.isFinite(inches) && inches >= 48 && inches <= 90) {
    const feet = Math.floor(inches / 12);
    const remainder = inches % 12;
    return `${feet}'${remainder}" tall`;
  }
  return value;
}

function formatWeightForPrompt(raw?: string): string {
  const value = (raw || "").trim();
  if (!value) return "";
  if (/kg|lb|pound|stone/i.test(value)) return value;
  const pounds = Number(value);
  if (Number.isFinite(pounds)) return `${pounds} lb`;
  return value;
}

/**
 * Single authoritative "match this exact person" identity string from the saved
 * profile + model preferences. This is what makes 2D generation honor gender /
 * height / skin tone / hair instead of inventing a generic model. Skin tone
 * falls back to an ethnicity-derived description when not explicitly set.
 */
/**
 * Merge model detail layers into one clean object. Earlier layers win per
 * field; blank/whitespace/undefined values never override and never leak into
 * prompts. Layer order used by generation:
 *   studio optional details > selected AI model > profile defaults > app defaults
 */
function mergeModelDetails(
  ...layers: Array<Partial<ModelPreferences & { gender?: Profile["gender"] }> | null | undefined>
): ModelPreferences & { gender?: Profile["gender"] } {
  const merged: Record<string, string> = {};
  const fields = [
    "age",
    "bodyType",
    "hairColor",
    "hairStyle",
    "skinTone",
    "styleAesthetic",
    "gender",
  ] as const;
  for (const field of fields) {
    for (const layer of layers) {
      const value = (layer?.[field] || "").toString().trim();
      if (value) {
        merged[field] = value;
        break;
      }
    }
  }
  return { ...defaultModelPreferences, ...merged } as ModelPreferences & {
    gender?: Profile["gender"];
  };
}

function buildModelIdentitySummary(profile: Profile, prefs: ModelPreferences): string {
  const skinTone = prefs.skinTone.trim() || skinToneByEthnicity[profile.ethnicity];
  const weight = formatWeightForPrompt(profile.weight);
  const parts = [
    profile.gender === "Man" ? "adult man" : "adult woman",
    prefs.age.trim() && `around ${prefs.age.trim()} years old`,
    `${profile.ethnicity} appearance`,
    skinTone,
    formatHeightForPrompt(profile.height),
    weight && `about ${weight}`,
    prefs.bodyType.trim() && `${prefs.bodyType.trim()} build`,
    prefs.hairColor.trim() && `${prefs.hairColor.trim()} hair`,
    prefs.hairStyle.trim() && `${prefs.hairStyle.trim()} hairstyle`,
  ].filter(Boolean);
  return parts.join(", ");
}

type OutfitItem = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  createdAt?: string;
  expiresAt?: string;
  fileSize?: number;
  storagePath?: string;
  temporary?: boolean;
};

type Generated2DLook = {
  createdAt: string;
  id: string;
  imageUrl: string;
  mode?: string;
  notes: string;
  outfit: Record<string, OutfitItem>;
  provider?: string;
  // Snapshot of the identity + exact prompt used for this look, so a 3D job
  // generated from it preserves the real source metadata (not current defaults).
  identity?: string;
  prompt?: string;
  // PiAPI Kling try-on metadata: task id + honest per-category support
  // (Top/Bottom = applied; Shoes/Layer/Accessories = best-effort, metadata-only).
  tryOnTaskId?: string;
  categorySupport?: Record<string, string>;
  // Enriched best-effort guidance from supporting items (shoes/layer/accessories).
  styleGuidance?: string;
  // Which AI model preset (default or custom) was active for this look, so a
  // saved outfit can restore it. Empty/undefined = profile defaults.
  modelId?: string;
  modelName?: string;
  // Ghost Mannequin results: the (hosted) source garment photo for before/after.
  ghostSourceUrl?: string;
};

type ThreeDJob = {
  createdAt: string;
  completedAt?: string;
  error?: string;
  inputImageUrl?: string;
  id: string;
  message: string;
  modelUrl?: string;
  resultModelFormat?: string;
  resultThumbnailUrl?: string;
  // Durable Supabase Storage copy (so completed models survive Tripo's ~24h
  // signed-URL expiry). The Tripo modelUrl above is temporary/debug only.
  durableModelBucket?: string;
  durableModelPath?: string;
  durableModelStatus?: "not_started" | "copying" | "stored" | "failed";
  durableModelError?: string;
  durableModelStoredAt?: string;
  tripoTaskId?: string;
  prompt?: string;
  provider: "meshy" | "tripo" | "openai" | "kling-piapi" | "fashn" | "other";
  sourceImageUrl?: string;
  // Preserved source-of-truth metadata from the originating 2D look so the 3D
  // job can never be confused with a different/older look or default outfit.
  sourceMeta?: {
    lookId?: string;
    outfitCategories?: string[];
    outfitItemIds?: string[];
    styleNotes?: string;
    modelIdentity?: string;
    twoDPrompt?: string;
  };
  status: "queued" | "generating" | "texturing" | "completed" | "failed";
};

type GenerationJob = {
  completedAt?: string;
  createdAt: string;
  error?: string;
  id: string;
  inputImageUrl?: string;
  outfitItems: Record<string, OutfitItem>;
  prompt: string;
  provider: "meshy" | "tripo" | "openai" | "kling-piapi" | "fashn" | "other";
  resultImageUrl?: string;
  resultModelUrl?: string;
  status: "queued" | "generating" | "texturing" | "completed" | "failed";
  type: "2d" | "3d";
};

/**
 * Strip inline base64 image data from outfit items before persisting a job.
 * Keeps small metadata (id/name/category/…) and real (http) URLs; drops the
 * heavy `data:` image so the job log stays tiny. The full images live in
 * IndexedDB (closet items + saved looks), not in the job history.
 */
function stripOutfitImages(
  outfit: Record<string, OutfitItem>
): Record<string, OutfitItem> {
  return Object.fromEntries(
    Object.entries(outfit || {}).map(([slot, item]) => [
      slot,
      { ...item, imageUrl: persistableUrl(item.imageUrl) ?? "" },
    ])
  );
}

/** Lightweight, quota-safe shape of a generation job for localStorage. */
function toPersistedGenerationJob(job: GenerationJob): GenerationJob {
  return {
    completedAt: job.completedAt,
    createdAt: job.createdAt,
    error: job.error,
    id: job.id,
    inputImageUrl: persistableUrl(job.inputImageUrl),
    outfitItems: stripOutfitImages(job.outfitItems),
    prompt: job.prompt,
    provider: job.provider,
    resultImageUrl: persistableUrl(job.resultImageUrl),
    resultModelUrl: persistableUrl(job.resultModelUrl),
    status: job.status,
    type: job.type,
  };
}

/**
 * Lightweight shape of a 3D job for localStorage. Inline image thumbnails are
 * dropped here (persisted separately in IndexedDB) so only metadata + real
 * asset URLs (the provider model URL) remain.
 */
function toPersistedThreeDJob(job: ThreeDJob): ThreeDJob {
  return {
    completedAt: job.completedAt,
    createdAt: job.createdAt,
    error: job.error,
    id: job.id,
    inputImageUrl: persistableUrl(job.inputImageUrl),
    message: job.message,
    modelUrl: persistableUrl(job.modelUrl),
    resultModelFormat: job.resultModelFormat,
    resultThumbnailUrl: persistableUrl(job.resultThumbnailUrl),
    durableModelBucket: job.durableModelBucket,
    durableModelPath: job.durableModelPath,
    durableModelStatus: job.durableModelStatus,
    durableModelError: job.durableModelError,
    durableModelStoredAt: job.durableModelStoredAt,
    tripoTaskId: job.tripoTaskId,
    prompt: job.prompt,
    provider: job.provider,
    sourceImageUrl: persistableUrl(job.sourceImageUrl),
    sourceMeta: job.sourceMeta,
    status: job.status,
  };
}

/**
 * One-time cleanup of legacy Meshy jobs persisted before the Tripo-only switch.
 * Rewrites the provider to "tripo" and strips any "Add MESHY_API_KEY" message so
 * old cards never show the removed Meshy setup instructions. Incomplete legacy
 * jobs (no finished asset) are marked failed with a friendly re-generate hint.
 */
function migrateLegacyThreeDJob(job: ThreeDJob): ThreeDJob {
  const isLegacyMeshy =
    job.provider === "meshy" ||
    /meshy/i.test(job.message || "") ||
    /meshy/i.test(job.error || "");
  if (!isLegacyMeshy) return job;
  const completed = job.status === "completed" && Boolean(job.modelUrl);
  return {
    ...job,
    provider: "tripo",
    message: completed
      ? job.message
      : "This older 3D job used the previous engine. Generate again from a 2D look to use Tripo.",
    error: completed ? job.error : undefined,
    status: completed ? job.status : "failed",
  };
}

function migrateLegacyGenerationJob(job: GenerationJob): GenerationJob {
  const isLegacyMeshy = job.provider === "meshy" || /meshy/i.test(job.error || "");
  if (!isLegacyMeshy) return job;
  const completed = job.status === "completed";
  return {
    ...job,
    provider: "tripo",
    error: completed ? job.error : undefined,
    status: completed ? job.status : "failed",
  };
}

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
  | "2d_daily_limit"
  | "3d_daily_limit"
  | "3d_pro_required"
  | "3d_weekly_limit"
  | "category_upload_limit"
  | "closet_storage"
  | "daily_limit"
  | "reuse_clothing"
  | "save_outfit"
  | "saved_outfits"
  | "upload_limit"
  | "wardrobe_history";

/**
 * A premium "Saved Outfit": the full composition behind a generated look —
 * which closet items were worn, the model identity used, and the style notes —
 * plus the 2D preview. Unlike generated results, saved outfits never expire;
 * only their preview media can (the composition stays reusable).
 */
type SavedOutfit = {
  id: string;
  name: string;
  createdAt: string;
  previewImageUrl: string;
  source2DResultId?: string;
  styleNotes?: string;
  finalPrompt?: string;
  provider?: string;
  modelId?: string;
  modelName?: string;
  modelIdentity?: string;
  items: Array<{ id: string; category: string; name: string }>;
};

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

/**
 * Best preview image for a 3D job card/share: the actual rendered 3D thumbnail
 * from Tripo when available, else the source 2D image as a labeled fallback.
 * Returns null when neither is a valid https/data image (callers keep their
 * text-only card — never a broken <img>).
 */
function get3DJobPreview(job: ThreeDJob): {
  url: string;
  source: "3d-render" | "2d-source";
} | null {
  if (isRenderableImageUrl(job.resultThumbnailUrl)) {
    return { url: job.resultThumbnailUrl, source: "3d-render" };
  }
  const sourceUrl = getSource2DImageFor3DJob(job);
  if (sourceUrl) return { url: sourceUrl, source: "2d-source" };
  return null;
}

const byCreatedAtDesc = (a: { createdAt?: string }, b: { createdAt?: string }) =>
  new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();

/**
 * Merge the account's cloud closet with whatever this device has locally.
 * Cloud rows win on id (their https URLs are the permanent source); local
 * data:-URL duplicates of an already-synced garment (same category+name from
 * the pre-sync era) are dropped so an item never shows twice.
 */
function mergeClosetWithCloud(local: OutfitItem[], cloud: OutfitItem[]): OutfitItem[] {
  const cloudIds = new Set(cloud.map((item) => item.id));
  const contentKey = (item: OutfitItem) =>
    `${(item.category || "").toLowerCase()}|${(item.name || "").toLowerCase()}`;
  const cloudContent = new Set(cloud.map(contentKey));
  const localOnly = local.filter(
    (item) =>
      !cloudIds.has(item.id) &&
      !(item.imageUrl.startsWith("data:") && cloudContent.has(contentKey(item)))
  );
  return [...cloud, ...localOnly].sort(byCreatedAtDesc);
}

/**
 * Merge cloud results (2D looks / 3D jobs) into the local list. The local
 * entry wins on id — it may carry fresher polling status — and cloud-only
 * entries from other devices are appended, newest first.
 */
function mergeResultsWithCloud<T extends { id: string; createdAt: string }>(
  local: T[],
  cloud: T[]
): T[] {
  const localIds = new Set(local.map((entry) => entry.id));
  return [...local, ...cloud.filter((entry) => !localIds.has(entry.id))].sort(byCreatedAtDesc);
}

/**
 * Rebuild the current outfit saved from another device. Outfit snapshots are
 * stored with inline image data stripped, so slots re-link to the synced
 * closet item by id; slots with no usable image are dropped (never rendered
 * broken).
 */
function restoreOutfitFromCloud(
  cloudOutfit: Record<string, OutfitItem>,
  closetPool: OutfitItem[]
): Record<string, OutfitItem> {
  const restored: Record<string, OutfitItem> = {};
  for (const [slot, item] of Object.entries(cloudOutfit || {})) {
    if (!item) continue;
    if (isRenderableImageUrl(item.imageUrl)) {
      restored[slot] = item;
      continue;
    }
    const match = closetPool.find(
      (candidate) => candidate.id === item.id && isRenderableImageUrl(candidate.imageUrl)
    );
    if (match) restored[slot] = match;
  }
  return restored;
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

function getFreeUploadUsage(email: string) {
  try {
    const key = `wardrobe-ai-free-upload-${email || "guest"}`;
    const parsed = JSON.parse(window.localStorage.getItem(key) || "{}") as {
      categories?: Record<string, boolean | number>;
      date?: string;
    };

    if (parsed.date !== getLocalDateKey()) {
      return { categories: {}, date: getLocalDateKey() };
    }

    return {
      categories: Object.fromEntries(
        Object.entries(parsed.categories || {}).map(([key, value]) => [
          key,
          value === true ? 1 : Number(value || 0),
        ])
      ),
      date: parsed.date || getLocalDateKey(),
    };
  } catch {
    return { categories: {}, date: getLocalDateKey() };
  }
}

function getCategoryUploadKey(category: ClothingCategory) {
  return category.toLowerCase();
}

function hasFreeUploadBeenUsedForCategory(email: string, category: ClothingCategory) {
  const usage = getFreeUploadUsage(email);
  return Number(usage.categories[getCategoryUploadKey(category)] || 0) >= freeUploadLimitPerCategory;
}

function recordFreeUploadUsed(email: string, category: ClothingCategory) {
  const usage = getFreeUploadUsage(email);
  const categoryKey = getCategoryUploadKey(category);
  const currentCount = Number(usage.categories[categoryKey] || 0);

  window.localStorage.setItem(
    `wardrobe-ai-free-upload-${email || "guest"}`,
    JSON.stringify({
      categories: { ...usage.categories, [categoryKey]: currentCount + 1 },
      date: getLocalDateKey(),
      usedAt: new Date().toISOString(),
    })
  );
}

function formatBytes(bytes = 0) {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function isTemporaryClosetItemVisible(item: OutfitItem) {
  if (!item.temporary) return true;
  if (!item.expiresAt) return false;
  return new Date(item.expiresAt).getTime() > Date.now();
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
  initialMode,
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
  initialMode?: "signin" | "register";
}) {
  const [authMode, setAuthMode] = useState<"signin" | "register">(initialMode ?? "signin");
  const [authMessage, setAuthMessage] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isAuthWorking, setIsAuthWorking] = useState(false);
  const showProfileFields = Boolean(authUser || authMode === "register");

  async function handleEnterStudio() {
    setAuthMessage("");

    if (authUser) {
      onClose();
      return;
    }

    if (authMode === "register" && password !== confirmPassword) {
      setAuthMessage("Passwords must match.");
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
    <ModalShell
      ariaLabel="Your Wardrobe AI profile"
      panelClassName="paper-panel max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl p-6 sm:p-8"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-hud text-[10px] text-[#16141a]/55">
            Wardrobe—AI · Studio Entry
          </p>
          <h1 className="font-display mt-3 text-4xl italic leading-[0.95] tracking-tight sm:text-5xl">
            Step into
            <br />
            the studio.
          </h1>
          <p className="mt-3 max-w-sm text-sm font-medium leading-6 text-[#16141a]/60">
            Save your preferences, clothing, and generated looks across devices.
          </p>
        </div>
        <div className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[#16141a] text-paper">
          <LogIn className="h-5 w-5" />
        </div>
      </div>

      {!authUser && (
        <div className="mt-6 grid grid-cols-2 rounded-xl border border-[#16141a]/15 bg-white/55 p-1">
          {(["signin", "register"] as const).map((mode) => (
            <button
              key={mode}
              onClick={() => setAuthMode(mode)}
              className={`relative rounded-lg px-4 py-3 text-sm font-bold transition ${
                authMode === mode ? "text-paper" : "text-[#16141a]/55 hover:text-[#16141a]"
              }`}
            >
              {authMode === mode && (
                <motion.span
                  layoutId="auth-mode-pill"
                  className="absolute inset-0 rounded-lg bg-[#16141a]"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              )}
              <span className="relative z-10">
                {mode === "signin" ? "Sign in" : "Register"}
              </span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {authMode === "register" && (
          <label>
            <span className="font-hud text-[10px] text-[#16141a]/55">Name</span>
            <input
              value={profile.name}
              onChange={(event) => setProfile({ ...profile, name: event.target.value })}
              className="field-paper mt-2 w-full px-3 py-3 text-sm font-semibold"
              placeholder="Your name"
            />
          </label>
        )}
        <label>
          <span className="font-hud text-[10px] text-[#16141a]/55">Email</span>
          <input
            value={profile.email}
            onChange={(event) => setProfile({ ...profile, email: event.target.value })}
            disabled={Boolean(authUser)}
            className="field-paper mt-2 w-full px-3 py-3 text-sm font-semibold"
            placeholder="you@gmail.com"
          />
        </label>
        {!authUser && (
          <label>
            <span className="font-hud text-[10px] text-[#16141a]/55">Password</span>
            <div className="relative mt-2">
              <input
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="field-paper w-full px-3 py-3 pr-11 text-sm font-semibold"
                placeholder="8+ characters"
                type={showPassword ? "text" : "password"}
                autoComplete={authMode === "register" ? "new-password" : "current-password"}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 grid w-11 place-items-center text-[#16141a]/40 transition hover:text-[#16141a]"
              >
                <motion.span
                  key={showPassword ? "hide" : "show"}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.15 }}
                  className="grid place-items-center"
                >
                  {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </motion.span>
              </button>
            </div>
          </label>
        )}
        {!authUser && authMode === "register" && (
          <label>
            <span className="font-hud text-[10px] text-[#16141a]/55">Confirm password</span>
            <div className="relative mt-2">
              <input
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="field-paper w-full px-3 py-3 pr-11 text-sm font-semibold"
                placeholder="Confirm password"
                type={showConfirmPassword ? "text" : "password"}
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((value) => !value)}
                aria-label={showConfirmPassword ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 grid w-11 place-items-center text-[#16141a]/40 transition hover:text-[#16141a]"
              >
                <motion.span
                  key={showConfirmPassword ? "hide" : "show"}
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.15 }}
                  className="grid place-items-center"
                >
                  {showConfirmPassword ? (
                    <EyeOff className="h-5 w-5" />
                  ) : (
                    <Eye className="h-5 w-5" />
                  )}
                </motion.span>
              </button>
            </div>
          </label>
        )}
        {showProfileFields && (
          <>
            <label>
              <span className="font-hud text-[10px] text-[#16141a]/55">Model</span>
              <select
                value={profile.gender}
                onChange={(event) =>
                  setProfile({ ...profile, gender: event.target.value as Profile["gender"] })
                }
                className="field-paper mt-2 w-full px-3 py-3 text-sm font-semibold"
              >
                <option>Woman</option>
                <option>Man</option>
              </select>
            </label>
            <label>
              <span className="font-hud text-[10px] text-[#16141a]/55">Ethnicity</span>
              <select
                value={profile.ethnicity}
                onChange={(event) =>
                  setProfile({
                    ...profile,
                    ethnicity: event.target.value as Profile["ethnicity"],
                  })
                }
                className="field-paper mt-2 w-full px-3 py-3 text-sm font-semibold"
              >
                {ethnicities.map((ethnicity) => (
                  <option key={ethnicity}>{ethnicity}</option>
                ))}
              </select>
            </label>
            <label>
              <span className="font-hud text-[10px] text-[#16141a]/55">Height</span>
              <input
                value={profile.height}
                onChange={(event) => setProfile({ ...profile, height: event.target.value })}
                className="field-paper mt-2 w-full px-3 py-3 text-sm font-semibold"
              />
            </label>
            <label>
              <span className="font-hud text-[10px] text-[#16141a]/55">Weight</span>
              <input
                value={profile.weight}
                onChange={(event) => setProfile({ ...profile, weight: event.target.value })}
                className="field-paper mt-2 w-full px-3 py-3 text-sm font-semibold"
              />
            </label>
          </>
        )}
      </div>

      {authMessage && (
        <p className="mt-4 rounded-xl border border-[#16141a]/12 bg-white/70 p-3 text-sm font-semibold text-[#16141a]/75">
          {authMessage}
        </p>
      )}

      {!authUser && (
        <button
          onClick={onGoogleSignIn}
          className="mt-5 flex w-full items-center justify-center gap-3 rounded-xl border border-[#16141a]/15 bg-white/75 px-4 py-3 text-sm font-bold text-[#16141a] transition hover:bg-white active:translate-y-px"
        >
          <span className="grid h-7 w-7 place-items-center rounded-full bg-[#4285f4] text-xs font-bold text-white">
            G
          </span>
          Continue with Google
        </button>
      )}

      {authUser && (
        <button
          onClick={onSignOut}
          className="mt-4 text-xs font-bold text-[#16141a]/55 underline-offset-4 hover:underline"
        >
          Login to a different profile or create a new profile
        </button>
      )}

      {!authUser && (
        <div className="mt-4 flex items-center justify-between gap-3">
          <button
            onClick={handleForgotPassword}
            className="text-xs font-bold text-[#16141a]/55 underline-offset-4 hover:underline"
          >
            Forgot password?
          </button>
          <button
            onClick={onGuestEnter}
            className="text-xs font-bold text-[#16141a]/45 underline-offset-4 hover:text-[#16141a] hover:underline"
          >
            Continue as guest
          </button>
        </div>
      )}

      {!authUser && (
        <p className="mt-4 text-center text-xs font-medium text-[#16141a]/50">
          Guest sessions are temporary. Create an account to save outfits and generate 3D models.
        </p>
      )}

      <button
        onClick={handleEnterStudio}
        disabled={isAuthWorking}
        className="btn-ink button-sheen mt-6 w-full rounded-xl px-4 py-4 text-sm font-bold disabled:cursor-wait disabled:opacity-70"
      >
        {isAuthWorking ? "Working..." : "Enter studio"}
      </button>
    </ModalShell>
  );
}

function getUpgradeCopy(reason: UpgradeReason | null) {
  if (reason === "daily_limit" || reason === "2d_daily_limit") {
    return {
      headline: "You've used today's free 2D looks",
      subtext:
        "Free users get 3 2D model generations per day. Upgrade to keep creating looks today.",
    };
  }

  if (reason === "3d_weekly_limit" || reason === "3d_pro_required") {
    return {
      headline: "Upgrade for more 3D models",
      subtext:
        "Free users get 1 3D model generation per week. Upgrade to generate more 3D outfits.",
    };
  }

  if (reason === "3d_daily_limit") {
    return {
      headline: "3D limit reached",
      subtext: "You've used your 3 paid 3D generations today. Try again tomorrow.",
    };
  }

  if (reason === "closet_storage") {
    return {
      headline: "Closet storage is full",
      subtext:
        "Wardrobe AI supports up to 300 MB of closet storage per user. Delete old items before uploading more.",
    };
  }

  if (reason === "save_outfit") {
    return {
      headline: "Upgrade to save this item",
      subtext: "Saving clothing for future reuse is a Pro feature.",
    };
  }

  if (reason === "saved_outfits") {
    return {
      headline: "Save your favorite outfits",
      subtext:
        "Upgrade to Premium to save generated looks with the exact closet items, model settings, and style notes used to create them.",
    };
  }

  if (reason === "upload_limit" || reason === "category_upload_limit") {
    return {
      headline: "Upgrade to add more clothing",
      subtext:
        "Free users can upload three items per category. Upgrade to add more pieces and replace items freely.",
    };
  }

  if (reason === "wardrobe_history") {
    return {
      headline: "Unlock your virtual closet",
      subtext: "Save clothing, reuse items, and build outfits from your AI wardrobe.",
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
    subtext: "Generate more looks, save your closet, and unlock 3D outfit models.",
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
    <ModalShell
      ariaLabel={copy.headline}
      panelClassName="paper-panel max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-2xl p-6 sm:p-8"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-hud text-[10px] text-[#16141a]/55">
            Wardrobe—AI · Premium
          </p>
          <h2 className="font-display mt-3 max-w-md text-3xl italic leading-[1.02] tracking-tight sm:text-4xl">
            {copy.headline}
          </h2>
          <p className="mt-3 max-w-2xl text-sm font-medium leading-6 text-[#16141a]/60">
            {copy.subtext}
          </p>
        </div>
        <button
          onClick={onClose}
          className="flex-none rounded-xl border border-[#16141a]/15 bg-white/70 px-3 py-2 text-sm font-bold text-[#16141a]/70 transition hover:bg-white active:translate-y-px"
        >
          Maybe later
        </button>
      </div>

      <div className="mt-6 grid gap-2 text-sm font-semibold text-[#16141a]/75 sm:grid-cols-2">
        {[
          "More daily outfit generations",
          "Save outfits for later",
          "Build a reusable wardrobe",
          "Access outfit history and reuse clothing items",
        ].map((perk, i) => (
          <div
            key={perk}
            className="flex items-center gap-3 rounded-xl border border-[#16141a]/12 bg-white/65 p-3"
          >
            <span className="font-hud text-[10px] text-[#16141a]/40">
              0{i + 1}
            </span>
            {perk}
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-[#16141a]/14 bg-white/70 p-5">
          <p className="font-hud text-[10px] text-[#16141a]/50">Weekly</p>
          <p className="font-display mt-2 text-4xl tracking-tight">
            $4.99<span className="text-base italic text-[#16141a]/50">/week</span>
          </p>
          <p className="mt-1 text-sm font-medium text-[#16141a]/55">Flexible access</p>
          <button
            onClick={onStartWeekly}
            className="mt-4 w-full rounded-xl border border-[#16141a]/18 bg-white px-4 py-3 text-sm font-bold text-[#16141a] transition hover:border-[#16141a]/40 active:translate-y-px"
          >
            Start Weekly
          </button>
        </div>

        <div className="relative overflow-hidden rounded-2xl border-2 border-[#16141a] bg-[#16141a] p-5 text-paper">
          <div className="flex items-center justify-between gap-3">
            <p className="font-hud text-[10px] text-paper/55">Monthly</p>
            <span className="font-hud rounded-full bg-gold px-3 py-1 text-[10px] text-ink">
              Best value
            </span>
          </div>
          <p className="font-display mt-2 text-4xl tracking-tight">
            $17.99<span className="text-base italic text-paper/50">/month</span>
          </p>
          <p className="mt-1 text-sm font-medium text-paper/55">
            Everything unlocked
          </p>
          <button
            onClick={onStartMonthly}
            className="btn-gold button-sheen mt-4 w-full rounded-xl px-4 py-3 text-sm font-bold"
          >
            Start Monthly
          </button>
        </div>
      </div>

      <p className="mt-5 text-center text-xs font-medium text-[#16141a]/50">
        You can still view today&apos;s generated outfit for free.
      </p>
    </ModalShell>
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

function CurrentOutfitReferences({ items }: { items: OutfitItem[] }) {
  if (items.length === 0) return null;

  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs font-black uppercase tracking-[0.16em] text-zinc-500">
        Current clothing reference
      </p>
      <div className="space-y-2">
        {items.map((item) => (
          <div
            key={`${item.category}-${item.id}`}
            className="flex items-center gap-3 rounded-lg border border-zinc-200 bg-white p-2 shadow-sm"
          >
            <img
              src={item.imageUrl}
              alt={item.name}
              className="h-16 w-16 shrink-0 rounded-md border border-zinc-200 bg-zinc-100 object-cover"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="truncate text-sm font-black text-zinc-900">{item.name}</p>
                <span className="rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-emerald-700">
                  Current item
                </span>
              </div>
              <p className="mt-1 text-xs font-bold text-zinc-500">
                {item.category} · Added to current try-on
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Tripo serves models from signed, no-CORS CloudFront URLs the browser can't
// fetch directly — route them through our same-origin proxy so the viewer loads.
function proxiedModelUrl(url?: string): string {
  if (!url) return "";
  if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("/")) return url;
  return `/api/3d/model?u=${encodeURIComponent(url)}`;
}

// Honest one-line summary of which try-on categories were applied vs best-effort.
function formatCategorySupport(support?: Record<string, string>): string {
  if (!support) return "";
  const applied = Object.entries(support)
    .filter(([, s]) => s === "applied")
    .map(([c]) => c);
  const limited = Object.entries(support)
    .filter(([, s]) => s === "best_effort")
    .map(([c]) => c);
  const parts: string[] = [];
  if (applied.length) parts.push(`Direct: ${applied.join(", ")}`);
  if (limited.length) parts.push(`Style guidance: ${limited.join(", ")}`);
  return parts.join(" · ");
}

// Best-effort style guidance from supporting items (shoes/layer/accessories) that
// Kling try-on cannot apply directly. Stored as metadata + reusable by a future
// second-stage editor / provider; the current Kling endpoint has no text field.
function buildSupportingItemNotes(outfit: Record<string, OutfitItem>): string {
  const parts: string[] = [];
  const shoes = outfit["Shoes"]?.name;
  const layer = outfit["Layer"]?.name;
  const accessories = outfit["Accessories"]?.name;
  if (shoes) parts.push(`include shoes similar to ${shoes}`);
  if (layer) parts.push(`include a layer similar to ${layer} if compatible with the outfit`);
  if (accessories) parts.push(`include accessories similar to ${accessories} if possible`);
  return parts.join("; ");
}

// Resolve up to 2 direct FASHN references: the user's explicit picks (override),
// else an auto-pick by practical priority (Top, Bottom, Layer, Shoes, Accessories).
function resolveDirectRefIds(
  outfit: Record<string, OutfitItem>,
  override: string[]
): string[] {
  const selectedIds = new Set(
    Object.values(outfit)
      .filter((i) => i && (i.imageUrl || i.name))
      .map((i) => i.id)
  );
  const valid = override.filter((id) => selectedIds.has(id)).slice(0, 2);
  if (valid.length) return valid;
  return ["Top", "Bottom", "Layer", "Shoes", "Accessories"]
    .map((c) => outfit[c]?.id)
    .filter((id): id is string => Boolean(id))
    .slice(0, 2);
}

// Stable per-browser guest id for durable storage paths (guests have no user id).
function getOrCreateGuestId(): string {
  if (typeof window === "undefined") return "anon";
  try {
    let id = window.localStorage.getItem("wardrobe-ai-guest-id");
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `g-${Date.now()}`;
      window.localStorage.setItem("wardrobe-ai-guest-id", id);
    }
    return id;
  } catch {
    return "anon";
  }
}

function InteractiveMannequin({
  generatedModelUrl,
  gender,
}: {
  generatedModelUrl: string;
  gender: Profile["gender"];
}) {
  const model = mannequinModels[gender];
  const embedUrl = getSketchfabEmbedUrl(model.uid);
  const hasGeneratedModel = Boolean(generatedModelUrl);
  const [status, setStatus] = useState<ModelViewerStatus>("idle");

  // The caption now reflects the REAL load state, never a false "loaded".
  const caption = !hasGeneratedModel
    ? "Drag inside the viewer to rotate. The default mannequin is shown until you generate a model."
    : status === "loaded"
      ? "Generated model loaded. Drag inside the viewer to rotate and inspect it."
      : status === "error"
        ? "3D model could not be loaded. Check the model URL or file format."
        : status === "unsupported"
          ? "3D model format is not supported by the viewer."
          : "Loading generated 3D model…";

  const isViewerLoading = hasGeneratedModel && status !== "loaded" && status !== "error" && status !== "unsupported";

  return (
    <div className="relative h-full min-h-0 overflow-hidden">
      <div className="absolute inset-0 studio-grid opacity-60" />
      <div className="relative z-10 h-full min-h-0">
        {hasGeneratedModel ? (
          <ModelViewer3D
            key={generatedModelUrl}
            src={proxiedModelUrl(generatedModelUrl)}
            interactive
            onStatusChange={setStatus}
            className="h-full min-h-0 w-full"
          />
        ) : (
          <div
            className="sketchfab-stage h-full min-h-0"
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
        )}
      </div>
      {/* Loading veil: shimmer + gold scan while the GLB streams in, with a HUD
          readout. Never blocks interaction once loaded. */}
      {isViewerLoading && (
        <div className="pointer-events-none absolute inset-0 z-10">
          <div className="shimmer absolute inset-0 opacity-80" />
          <div className="scanline" />
          <div className="absolute inset-0 grid place-items-center px-6 text-center">
            <div>
              <p className="font-hud text-[10px] text-gold">3D Studio · Loading</p>
              <p className="font-display mt-2 text-xl italic text-bone">
                Preparing model preview
              </p>
            </div>
          </div>
        </div>
      )}
      <div className="font-hud pointer-events-none absolute bottom-5 left-1/2 z-20 w-[min(92%,720px)] -translate-x-1/2 rounded-full border border-[var(--line)] bg-ink/75 px-4 py-2 text-center text-[10px] normal-case tracking-normal text-bone/70 backdrop-blur">
        {caption}
      </div>
    </div>
  );
}

/**
 * Centered Show more / Show less controls under a gallery. Renders nothing
 * while the list still fits in the initial view. Expanding reveals cards in
 * batches; collapsing returns to the initial count without deleting anything.
 */
function GalleryExpandControls({
  label,
  total,
  visibleCount,
  onShowMore,
  onShowLess,
}: {
  label: string;
  total: number;
  visibleCount: number;
  onShowMore: () => void;
  onShowLess: () => void;
}) {
  const canShowMore = visibleCount < total;
  const canShowLess = visibleCount > GALLERY_INITIAL_VISIBLE;
  if (!canShowMore && !canShowLess) return null;

  return (
    <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
      {canShowMore && (
        <button
          aria-label={`Show more ${label}`}
          className="btn-ghost inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2 text-sm font-bold"
          onClick={onShowMore}
          type="button"
        >
          <ChevronDown size={15} />
          Show more
          <span className="font-hud text-[10px] text-bone/45">
            +{total - visibleCount}
          </span>
        </button>
      )}
      {canShowLess && (
        <button
          aria-label={`Show fewer ${label}`}
          className="btn-ghost inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 py-2 text-sm font-bold"
          onClick={onShowLess}
          type="button"
        >
          <ChevronUp size={15} />
          Show less
        </button>
      )}
    </div>
  );
}

export default function Home() {
  const [activePage, setActivePage] = useState<AppPage>("tryon");
  const [authUser, setAuthUser] = useState<User | null>(null);
  // Welcome message + guest 3D gate modals.
  const [showWelcomeOffer, setShowWelcomeOffer] = useState(false);
  const [showGuest3DGate, setShowGuest3DGate] = useState(false);
  // Which tab the profile/auth modal opens on (gate buttons pick register vs sign in).
  const [authInitialMode, setAuthInitialMode] = useState<"signin" | "register">("signin");
  // True once we've determined the signed-in user's plan (free vs premium), so the
  // welcome decision never fires before isPremium settles (which would briefly show
  // the free upsell to a premium user). Both the profile load AND the forced-premium
  // entitlement check must finish before the welcome decides.
  const [planResolved, setPlanResolved] = useState(false);
  const [entitlementsResolved, setEntitlementsResolved] = useState(false);
  const welcomeShownRef = useRef(false);
  const [activeClosetPageFilter, setActiveClosetPageFilter] =
    useState<ClosetPageFilter>("All");
  const [profile, setProfile] = useState<Profile>(defaultProfile);
  const [showProfile, setShowProfile] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<ClothingCategory>("Top");
  // Desktop drag-and-drop highlight for the per-category upload tiles (UI only).
  const [dragOverCategory, setDragOverCategory] = useState<ClothingCategory | null>(null);
  // Mobile guided fitting flow (Model -> Garments -> Style -> Fitting). UI only;
  // desktop shows all panes at once and ignores this.
  const [fittingStep, setFittingStep] = useState(0);
  // Featured model cards: per-card rotating outfit index (tap to cycle).
  const [modelOutfitIndex, setModelOutfitIndex] = useState<Record<string, number>>({});
  // Default-model look images that failed to load — those cards fall back to
  // their motif placeholder art instead of ever showing a broken image.
  const [failedModelImages, setFailedModelImages] = useState<Set<string>>(new Set());
  // Custom model preview generation (Tripo generate_image) status + notice.
  const [isGeneratingModel, setIsGeneratingModel] = useState(false);
  const [modelGenNotice, setModelGenNotice] = useState("");
  // Ghost Mannequin studio: multi-view source images (front required), source
  // type, garment type, advanced toggles, generation state and current result.
  const [ghostImages, setGhostImages] = useState<
    Partial<Record<"front" | "back" | "collar" | "detail", string>>
  >({});
  const [ghostSourceKind, setGhostSourceKind] = useState<string>(GHOST_SOURCE_KINDS[0]);
  const [ghostGarment, setGhostGarment] = useState<string>(GHOST_GARMENT_TYPES[0]);
  const [ghostAdvanced, setGhostAdvanced] = useState<Record<string, boolean>>(
    GHOST_DEFAULT_ADVANCED
  );
  const [isGhosting, setIsGhosting] = useState(false);
  const [ghostNotice, setGhostNotice] = useState("");
  const [ghostResult, setGhostResult] = useState<{
    id: string;
    createdAt: string;
    sourceImageUrl: string;
    resultImageUrl: string;
    prompt: string;
    garmentType: string;
    outputStyle: string;
  } | null>(null);
  // Before/after comparison position (0..100) + mobile wizard step.
  const [ghostCompare, setGhostCompare] = useState(50);
  const [ghostStep, setGhostStep] = useState(0);
  // Up to 2 user-chosen direct FASHN references (item ids). Empty = auto-pick.
  const [directRefOverride, setDirectRefOverride] = useState<string[]>([]);
  const [closetItems, setClosetItems] = useState<OutfitItem[]>([]);
  const [closetMessage, setClosetMessage] = useState("");
  const [clothingNotes, setClothingNotes] = useState("");
  const [modelPreferences, setModelPreferences] = useState<ModelPreferences>(
    defaultModelPreferences
  );
  // "My AI Models": custom saved model presets + which model (default or
  // custom) is active in the Try-On / Product-to-Model studios. "" = use
  // profile defaults. Custom models sync to Supabase for registered users.
  const [aiModels, setAIModels] = useState<AIModelPreset[]>([]);
  const [activeAIModelId, setActiveAIModelId] = useState("");
  // Draft for the AI Model Creation form (also used when editing a saved model).
  const [modelDraft, setModelDraft] = useState<AIModelPreset | null>(null);
  // Inspirational rotating default fits on the AI Models page (UI preset only).
  const [fitRotationIndex, setFitRotationIndex] = useState(0);
  // Ghost Mannequin studio: the single selected product + output style. The
  // generation backend for ghost mannequin is not wired yet (UI is live, the
  // generate action is an honest "coming soon").
  const [ghostItem, setGhostItem] = useState<OutfitItem | null>(null);
  const [ghostStyle, setGhostStyle] = useState<string>(GHOST_OUTPUT_STYLES[0]);
  // Category filter for the compact in-studio closet strips.
  const [closetStripFilter, setClosetStripFilter] = useState<ClosetPageFilter>("All");
  // Premium Saved Outfits: full compositions saved from generated looks.
  // Cached in localStorage (metadata only, no images) and synced to Supabase.
  const [savedOutfits, setSavedOutfits] = useState<SavedOutfit[]>([]);
  const [visibleSavedOutfitCount, setVisibleSavedOutfitCount] = useState(
    GALLERY_INITIAL_VISIBLE
  );
  // Saved-outfit previews whose image failed to load (e.g. expired media) —
  // the card stays, with a clear "preview expired" state instead of a broken img.
  const [brokenSavedPreviewIds, setBrokenSavedPreviewIds] = useState<Set<string>>(
    new Set()
  );
  const [generatedImageUrl, setGeneratedImageUrl] = useState("");
  // Look ids whose image failed to load at runtime (expired/404/blocked) — used to
  // drop the card instead of showing a blank gray box with a broken-image glyph.
  const [brokenLookIds, setBrokenLookIds] = useState<Set<string>>(new Set());
  // Independent Show more / Show less counts: expanding the 2D gallery must
  // never expand the 3D job list (and vice versa).
  const [visible2DCount, setVisible2DCount] = useState(GALLERY_INITIAL_VISIBLE);
  const [visible3DCount, setVisible3DCount] = useState(GALLERY_INITIAL_VISIBLE);
  // In-app 2D lightbox (ImagePreviewModal). `look` is set when opened from a 2D
  // result so the modal can offer Generate 3D; previews opened from a 3D job's
  // source image stay view/download/share only.
  const [imagePreview, setImagePreview] = useState<{
    imageUrl: string;
    eyebrow: string;
    title: string;
    subtitle?: string;
    shareId?: string;
    look?: Generated2DLook;
  } | null>(null);
  const [generatedModelUrl, setGeneratedModelUrl] = useState("");
  // Resolved URL the main viewer actually loads (durable Supabase, else Tripo).
  const [activeViewerUrl, setActiveViewerUrl] = useState("");
  const [generationMessage, setGenerationMessage] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGenerating3D, setIsGenerating3D] = useState(false);
  const [isUploadingClothing, setIsUploadingClothing] = useState(false);
  const [isClosetOpen, setIsClosetOpen] = useState(false);
  const [isPremium, setIsPremium] = useState(false);
  const [outfit, setOutfit] = useState<Record<string, OutfitItem>>({});
  const [generatedLooks, setGeneratedLooks] = useState<Generated2DLook[]>([]);
  const [generationJobs, setGenerationJobs] = useState<GenerationJob[]>([]);
  const [notifications, setNotifications] = useState<{ id: string; text: string }[]>([]);
  // Global centered toast (share/copy + future notifications). See CenterToast.
  const [toast, setToast] = useState<ToastState>(EMPTY_TOAST);
  const showToast = useCallback(
    (message: string, options?: { subtext?: string; type?: ToastType }) =>
      setToast({
        visible: true,
        message,
        subtext: options?.subtext,
        type: options?.type ?? "success",
      }),
    []
  );
  const hideToast = useCallback(() => setToast((current) => ({ ...current, visible: false })), []);
  // Restore the dev-only Pro override across refreshes (never runs in production).
  useEffect(() => {
    if (readDevProOverride()) setIsPremium(true);
  }, []);
  // Server-side dev backdoor: emails in DEV_FORCE_PREMIUM_EMAILS are granted Pro
  // (even in production), checked via /api/account/entitlements so the allowlist
  // never ships to the browser. The ref lets the profile load below avoid
  // downgrading a force-granted account.
  const forcedPremiumRef = useRef(false);
  useEffect(() => {
    const email = authUser?.email;
    if (!email) {
      setEntitlementsResolved(true);
      return;
    }
    let active = true;
    setEntitlementsResolved(false);
    (async () => {
      try {
        const res = await fetch(`/api/account/entitlements?email=${encodeURIComponent(email)}`);
        if (res.ok) {
          const data = (await res.json()) as { premium?: boolean };
          if (active && data?.premium) {
            forcedPremiumRef.current = true;
            setIsPremium(true);
          }
        }
      } catch {
        /* ignore — entitlement check is best-effort */
      } finally {
        if (active) setEntitlementsResolved(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [authUser?.email]);
  // Friendly welcome for registered users on login/return. The FIRST time per
  // account shows the stronger premium-upsell modal (once); afterwards a small
  // toast. Resets for guests so a later login greets again.
  useEffect(() => {
    if (!isRegisteredUser(authUser)) {
      welcomeShownRef.current = false;
      return;
    }
    // Wait until the plan (free vs premium) is known — BOTH the profile load and
    // the forced-premium entitlement check — so a premium user never briefly sees
    // the free upsell before isPremium resolves.
    if (!planResolved || !entitlementsResolved) return;
    if (welcomeShownRef.current) return;
    welcomeShownRef.current = true;
    // First-time premium-upsell modal: registered FREE users only, shown once.
    if (shouldShowPremiumWelcome(authUser, { isPremium })) {
      setShowWelcomeOffer(true);
      return;
    }
    // Otherwise a small friendly greeting. Premium/pro users get NO upsell line.
    const name = getWelcomeName(profile.name, authUser);
    showToast(`${welcomeGreeting(name)}${name ? ". Ready to create a new outfit?" : "."}`, {
      subtext: isPremiumUser({ isPremium }) ? undefined : "Premium unlocks more generations and 3D tools.",
      type: "success",
    });
  }, [authUser, planResolved, entitlementsResolved, isPremium, profile.name, showToast]);
  const [threeDJobs, setThreeDJobs] = useState<ThreeDJob[]>([]);
  const [selected3DJobId, setSelected3DJobId] = useState("");
  // Default open so the identity fields (skin tone, hair color/style, build, age)
  // are visible — these drive how faithfully the model matches the user, and
  // hiding them was why details like "blonde hair" were never entered/sent.
  const [showModelPreferences, setShowModelPreferences] = useState(true);
  const [unread3DCount, setUnread3DCount] = useState(0);
  const [upgradeReason, setUpgradeReason] = useState<UpgradeReason | null>(null);
  const [activeClosetCategory, setActiveClosetCategory] =
    useState<(typeof closetFilterOptions)[number]>("All");
  const [closetSearchQuery, setClosetSearchQuery] = useState("");
  const [selectedClosetItemIds, setSelectedClosetItemIds] = useState<string[]>([]);

  const hydratedRef = useRef(false);
  // Cross-device sync guards: pushes to Supabase only start after the account's
  // cloud state has been fetched and merged (so a fresh device never overwrites
  // the account with its empty local state). Migration runs once per login.
  const cloudSyncedRef = useRef(false);
  const cloudMigratedUserRef = useRef<string | null>(null);
  const cloudPushTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  // Debounced cloud writes: rapid state changes (typing preferences, multi
  // uploads) collapse into one Supabase upsert per key.
  const queueCloudPush = useCallback((key: string, push: () => void) => {
    const timers = cloudPushTimersRef.current;
    if (timers[key]) clearTimeout(timers[key]);
    timers[key] = setTimeout(push, 1200);
  }, []);
  // Refs so the single 3D polling loop always reads current jobs + page without
  // resetting the interval on every state change.
  const threeDJobsRef = useRef<ThreeDJob[]>([]);
  const activePageRef = useRef<AppPage>("tryon");
  const accountEmail = authUser?.email || profile.email || "guest";
  const planUser = {
    email: accountEmail,
    id: authUser?.id,
    isPaid: isPremium,
    subscriptionActive: isPremium,
  };
  const userIsPaid = isPaidUser(planUser);
  // Guest vs registered: guests browse + preview but cannot permanently save or
  // generate 3D. Registered = a real Supabase auth user.
  const isRegistered = isRegisteredUser(authUser);
  const isGuest = !isRegistered;
  const welcomeName = getWelcomeName(profile.name, authUser);
  // Only render looks with a real, loadable image — drops blank/broken cards
  // (invalid/expired URLs or images that failed to load at runtime).
  const renderableLooks = generatedLooks.filter(
    (look) => isRenderableImageUrl(look.imageUrl) && !brokenLookIds.has(look.id)
  );
  // Collapsed gallery views. Slicing only hides cards visually — the full lists
  // (and the selected 3D job, looked up against the full list) are untouched.
  const visibleLooks = renderableLooks.slice(0, visible2DCount);
  const visibleThreeDJobs = threeDJobs.slice(0, visible3DCount);
  const visibleClosetItems = expireFreeTemporaryClosetItems(planUser, closetItems).filter(
    (item) => userIsPaid || isTemporaryClosetItemVisible(item)
  );
  const usedClosetBytes = getClosetStorageUsed(planUser, visibleClosetItems);
  const filteredClosetItems =
    activeClosetPageFilter === "All"
      ? visibleClosetItems
      : visibleClosetItems.filter((item) => item.category === activeClosetPageFilter);
  const planUsage = getPlanUsageSnapshot(planUser);
  const selected3DJob =
    threeDJobs.find((job) => job.id === selected3DJobId) ||
    threeDJobs.find((job) => job.status === "completed") ||
    threeDJobs[0];
  const nextFreeResetTime = getNextFreeResetTime(planUser);

  // ----- Plan usage derived for the upgrade cards ---------------------------
  const planTier: "free" | "pro" = userIsPaid ? "pro" : "free";
  const used2D = planUsage.twoDGenerationCountForDate;
  const limit2D = planLimits.free2DGenerationsPerDay;
  const remaining2D = Math.max(0, limit2D - used2D);
  const used3DWeekly = planUsage.free3DGenerationCountForWeek;
  const limit3DWeekly = planLimits.free3DGenerationsPerWeek;
  const used3DDaily = planUsage.paid3DGenerationCountForDate;
  const limit3DDaily = planLimits.paid3DGenerationsPerDay;
  const gen3dCheck = canGenerate3D(planUser);
  const storageMbUsed = Math.round((usedClosetBytes / (1024 * 1024)) * 10) / 10;
  const storageMbLimit = Math.round(planLimits.closetStorageBytes / (1024 * 1024));
  const closetCategoryRows = clothingCategories.map((category) => {
    const used = expireFreeTemporaryClosetItems(planUser, closetItems).filter(
      (item) => item.category.toLowerCase() === category.toLowerCase()
    ).length;
    return { label: category, used, limit: planLimits.freeUploadsPerCategory };
  });

  function openSettings() {
    setActivePage("settings");
  }

  function openUpgradeModal(reason: UpgradeReason) {
    setUpgradeReason(reason);
  }

  function closeUpgradeModal() {
    setUpgradeReason(null);
  }

  // Placeholder checkout — never fakes a purchase or grants Pro. See lib/billing.
  function startSubscription(interval: BillingInterval) {
    const result = startCheckoutPlaceholder(interval);
    showToast(result.message, {
      subtext: "We'll enable subscriptions soon. Thanks for your interest!",
      type: "info",
    });
  }

  function handleStartWeeklySubscription() {
    startSubscription("weekly");
  }

  function handleStartMonthlySubscription() {
    startSubscription("monthly");
  }

  const devProAvailable = isDevProToggleAvailable();
  function toggleDevPro() {
    setIsPremium((current) => {
      const next = !current;
      writeDevProOverride(next);
      showToast(next ? "Dev: Pro enabled" : "Dev: Pro disabled", {
        subtext: "Local development override only — never active in production.",
        type: "info",
      });
      return next;
    });
  }

  async function getDailyLimitPaywallTime() {
    if (isPremium) return null;
    return getNextGenerationTime(accountEmail, authUser?.id);
  }

  function get3DUsage() {
    try {
      const parsed = JSON.parse(
        window.localStorage.getItem(`wardrobe-ai-3d-usage-${accountEmail}`) || "{}"
      ) as { count?: number; period?: string };
      return { count: Number(parsed.count || 0), period: parsed.period || "" };
    } catch {
      return { count: 0, period: "" };
    }
  }

  function getWeekKey(date = new Date()) {
    const start = new Date(date);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - start.getDay());
    return getLocalDateKey(start);
  }

  function getNext3DGenerationTime() {
    const usage = get3DUsage();
    const period = isPremium ? getLocalDateKey() : getWeekKey();
    const limit = isPremium ? 3 : 1;

    if (usage.period === period && usage.count >= limit) {
      const next = new Date();
      next.setHours(0, 0, 0, 0);
      if (isPremium) {
        next.setDate(next.getDate() + 1);
      } else {
        next.setDate(next.getDate() + (7 - next.getDay()));
      }
      return next;
    }

    return null;
  }

  function record3DGenerationUsed() {
    const usage = get3DUsage();
    const period = isPremium ? getLocalDateKey() : getWeekKey();
    window.localStorage.setItem(
      `wardrobe-ai-3d-usage-${accountEmail}`,
      JSON.stringify({
        count: usage.period === period ? usage.count + 1 : 1,
        period,
      })
    );
  }

  function canUploadClothingForCurrentTryOn(category: ClothingCategory) {
    if (isPremium) return true;
    return !hasFreeUploadBeenUsedForCategory(accountEmail, category);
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
          name:
            current.name ||
            (data.user.user_metadata?.name as string) ||
            (data.user.user_metadata?.full_name as string) ||
            "",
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
          name:
            current.name ||
            (session.user.user_metadata?.name as string) ||
            (session.user.user_metadata?.full_name as string) ||
            "",
        }));
        setShowProfile(false);
      }
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    // Heavy collections (closet items + generated looks contain base64 images)
    // live in IndexedDB so they survive refresh and never blow the localStorage
    // quota. Small flags stay in localStorage.
    let active = true;

    async function hydrate() {
      // Only REGISTERED users get durable closet/gallery. Read the signed-in user
      // from the local session (fast, no network) and load THEIR id-scoped data.
      // Guests load nothing — their uploads/looks are session-only, never persisted.
      let scopeUser: { id: string; email: string } | null = null;
      if (isSupabaseConfigured) {
        try {
          const { data } = await supabase.auth.getSession();
          if (data.session?.user) {
            scopeUser = { id: data.session.user.id, email: data.session.user.email || "" };
          }
        } catch {
          /* treat as guest */
        }
      }

      let storedCloset: OutfitItem[] = [];
      let storedOutfit: Record<string, OutfitItem> = {};
      let storedLooks: Generated2DLook[] = [];
      if (scopeUser) {
        await migrateLegacyLocalStorage(scopeUser);
        const [c, o, l] = await Promise.all([
          getClosetItems(scopeUser),
          getCurrentOutfit(scopeUser),
          getSavedLooks<Generated2DLook>(scopeUser),
        ]);
        storedCloset = c as OutfitItem[];
        storedOutfit = (o as Record<string, OutfitItem>) || {};
        storedLooks = l;
      }

      if (!active) return;

      if (storedCloset.length) setClosetItems(storedCloset);
      if (storedOutfit && Object.keys(storedOutfit).length) {
        setOutfit(storedOutfit);
      }
      // Drop any previously-saved looks with a missing/invalid image so old
      // broken records never reappear as blank cards.
      const validStoredLooks = storedLooks.filter((look) => isRenderableImageUrl(look.imageUrl));
      if (validStoredLooks.length) setGeneratedLooks(validStoredLooks);

      // Job history is lightweight metadata in localStorage. Heavy source
      // thumbnails (base64) are rehydrated from IndexedDB, keyed by job id.
      const savedThreeDJobs = safeGetJobs<ThreeDJob>("wardrobe-ai-3d-jobs").map(
        migrateLegacyThreeDJob
      );
      if (savedThreeDJobs.length) {
        const withThumbs = await Promise.all(
          savedThreeDJobs.map(async (job) => {
            if (job.sourceImageUrl) return job;
            const thumb = await getJobAsset(job.id);
            return thumb
              ? { ...job, sourceImageUrl: thumb, inputImageUrl: job.inputImageUrl || thumb }
              : job;
          })
        );
        if (active) setThreeDJobs(withThumbs);
      }

      const savedGenerationJobs = safeGetJobs<GenerationJob>(
        "wardrobe-ai-generation-jobs"
      ).map(migrateLegacyGenerationJob);
      if (active && savedGenerationJobs.length) setGenerationJobs(savedGenerationJobs);

      // Saved Outfits (device cache — metadata only; cloud copy merges in for
      // registered users via the account-sync effect).
      try {
        const cachedOutfits = window.localStorage.getItem("wardrobe-ai-saved-outfits");
        if (active && cachedOutfits) {
          const parsed = JSON.parse(cachedOutfits) as SavedOutfit[];
          if (Array.isArray(parsed) && parsed.length) setSavedOutfits(parsed);
        }
      } catch {
        /* ignore corrupt saved outfits cache */
      }

      // Saved AI model presets (device cache; cloud copy merges in for
      // registered users via the account-sync effect).
      try {
        const savedModels = window.localStorage.getItem("wardrobe-ai-models");
        if (active && savedModels) {
          const parsed = JSON.parse(savedModels) as AIModelPreset[];
          if (Array.isArray(parsed) && parsed.length) setAIModels(parsed);
        }
        const savedActiveModel = window.localStorage.getItem("wardrobe-ai-active-model");
        if (active && savedActiveModel) setActiveAIModelId(savedActiveModel);
      } catch {
        /* ignore corrupt model presets */
      }

      const savedPreferences = window.localStorage.getItem("wardrobe-ai-model-preferences");
      if (active && savedPreferences) {
        try {
          setModelPreferences({
            ...defaultModelPreferences,
            ...(JSON.parse(savedPreferences) as Partial<ModelPreferences>),
          });
        } catch {
          /* ignore corrupt preferences */
        }
      }

      if (process.env.NODE_ENV !== "production") {
        console.log("[wardrobe] hydrate restored ←", {
          storage: "IndexedDB",
          closetItems: storedCloset.length,
          closetByCategory: (storedCloset as OutfitItem[]).reduce<Record<string, number>>(
            (m, i) => {
              const k = (i.category || "?").toLowerCase();
              m[k] = (m[k] || 0) + 1;
              return m;
            },
            {}
          ),
          currentOutfitCategories: Object.keys(storedOutfit || {}),
          looks: storedLooks.length,
          threeDJobs: savedThreeDJobs.length,
        });
      }

      // Mark hydrated only after state has been seeded, so the persistence
      // effects below cannot overwrite storage with the empty initial state.
      hydratedRef.current = true;
    }

    hydrate();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    // Persist closet ONLY for registered users, scoped to their id. Guests are
    // session-only — never written to IndexedDB.
    if (!hydratedRef.current || !authUser) return;
    saveClosetItems({ id: authUser.id, email: authUser.email || "" }, closetItems);
  }, [closetItems, authUser]);

  useEffect(() => {
    if (!hydratedRef.current || !authUser) return;
    saveCurrentOutfit({ id: authUser.id, email: authUser.email || "" }, outfit);
  }, [outfit, authUser]);

  useEffect(() => {
    if (userIsPaid) return;
    // CRITICAL: never prune a registered user's closet before the plan has
    // actually resolved — a premium account briefly reads as "free" while
    // entitlements load, and pruning then (especially the cloud rows) is how
    // premium closets lost clothing.
    if (isRegistered && (!planResolved || !entitlementsResolved)) return;
    const activeItems = expireFreeTemporaryClosetItems(planUser, closetItems);
    if (activeItems.length !== closetItems.length) {
      setClosetItems(activeItems);
      setClosetMessage("Temporary free closet items expired after the daily reset.");
      // Drop now-expired items from the current outfit + selection too, and —
      // for a confirmed-free registered user — from the account copy, so they
      // don't reappear from the cloud on the next login.
      const activeIds = new Set(activeItems.map((item) => item.id));
      const droppedItems = closetItems.filter((item) => !activeIds.has(item.id));
      if (authUser && droppedItems.length) {
        void deleteCloudClosetItems(
          authUser.id,
          droppedItems.map((item) => ({ id: item.id, storagePath: item.storagePath }))
        );
      }
      setOutfit((current) => {
        const next: Record<string, OutfitItem> = {};
        let changed = false;
        for (const [category, item] of Object.entries(current)) {
          if (activeIds.has(item.id)) next[category] = item;
          else changed = true;
        }
        return changed ? next : current;
      });
      setSelectedClosetItemIds((current) => current.filter((id) => activeIds.has(id)));
    }
  }, [accountEmail, closetItems, userIsPaid, isRegistered, planResolved, entitlementsResolved, authUser]);

  // Premium closets are permanent: once the plan resolves to paid, clear any
  // temporary/expiry flags left over from uploads made before entitlements
  // resolved (or before an upgrade). The closet push then clears expires_at on
  // the account rows so no device ever drops these items again.
  useEffect(() => {
    if (!userIsPaid || !planResolved || !entitlementsResolved) return;
    if (!closetItems.some((item) => item.temporary || item.expiresAt)) return;
    const timer = setTimeout(() => {
      setClosetItems((current) =>
        current.map((item) =>
          item.temporary || item.expiresAt
            ? { ...item, temporary: false, expiresAt: undefined }
            : item
        )
      );
    }, 0);
    return () => clearTimeout(timer);
  }, [userIsPaid, planResolved, entitlementsResolved, closetItems]);

  useEffect(() => {
    // Persist the 2D gallery ONLY for registered users. Guest previews stay in
    // session memory and vanish on refresh.
    if (!hydratedRef.current || !authUser) return;
    saveLooks({ id: authUser.id, email: authUser.email || "" }, generatedLooks);
  }, [generatedLooks, authUser]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    const retained = threeDJobs.slice(0, MAX_PERSISTED_JOBS);
    // Move large base64 thumbnails into IndexedDB; prune assets for jobs we no
    // longer keep so they don't accumulate.
    retained.forEach((job) => {
      if (isInlineBinaryUrl(job.sourceImageUrl)) {
        void saveJobAsset(job.id, job.sourceImageUrl as string);
      }
    });
    threeDJobs
      .slice(MAX_PERSISTED_JOBS)
      .forEach((job) => void deleteJobAsset(job.id));
    safeSetJobs("wardrobe-ai-3d-jobs", retained.map(toPersistedThreeDJob));
  }, [threeDJobs]);

  // ----- Cloud pushes (registered users; after the account fetch settles) ----
  // IndexedDB/localStorage writes above are the device cache; these debounced
  // effects mirror the same state to Supabase so other devices see it. Guests
  // (no authUser) never push.
  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const items = closetItems;
    queueCloudPush("closet", () => void pushClosetItemsToCloud(userId, items));
  }, [closetItems, authUser, queueCloudPush]);

  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const snapshot = stripOutfitImages(outfit);
    queueCloudPush("state-outfit", () =>
      void pushUserStateToCloud(userId, { currentOutfit: snapshot })
    );
  }, [outfit, authUser, queueCloudPush]);

  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const prefs = modelPreferences;
    queueCloudPush("state-prefs", () =>
      void pushUserStateToCloud(userId, { modelPreferences: prefs })
    );
  }, [modelPreferences, authUser, queueCloudPush]);

  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const snapshot = profile;
    queueCloudPush("state-profile", () =>
      void pushUserStateToCloud(userId, { profile: snapshot })
    );
  }, [profile, authUser, queueCloudPush]);

  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const looks = generatedLooks;
    queueCloudPush("looks-2d", () => void pushLooksToCloud(userId, looks));
  }, [generatedLooks, authUser, queueCloudPush]);

  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const models = aiModels;
    queueCloudPush("ai-models", () => void pushAIModelsToCloud(userId, models));
  }, [aiModels, authUser, queueCloudPush]);

  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const outfits = savedOutfits;
    queueCloudPush("saved-outfits", () => void pushSavedOutfitsToCloud(userId, outfits));
  }, [savedOutfits, authUser, queueCloudPush]);

  useEffect(() => {
    if (!hydratedRef.current || !cloudSyncedRef.current || !authUser) return;
    const userId = authUser.id;
    const jobs = threeDJobs.slice(0, MAX_PERSISTED_JOBS).map(toPersistedThreeDJob);
    queueCloudPush("jobs-3d", () => void push3DJobsToCloud(userId, jobs));
  }, [threeDJobs, authUser, queueCloudPush]);

  // Keep refs in sync for the polling loop (so it never resets the interval).
  useEffect(() => {
    threeDJobsRef.current = threeDJobs;
  }, [threeDJobs]);

  useEffect(() => {
    activePageRef.current = activePage;
  }, [activePage]);

  // Single async 3D polling loop: every 6s, check each in-progress job's Tripo
  // status via the lightweight status endpoint. Runs once (empty deps), reads
  // current jobs through a ref, never overlaps ticks, and cleans up on unmount.
  // Resumes automatically after a refresh for any job restored as still-running.
  useEffect(() => {
    let inFlight = false;
    const tick = async () => {
      if (inFlight) return;
      const active = threeDJobsRef.current.filter(
        (job) => ACTIVE_3D_STATUSES.has(job.status) && job.tripoTaskId
      );
      if (!active.length) return;
      inFlight = true;
      try {
        await Promise.all(active.map((job) => pollThreeDJob(job)));
      } finally {
        inFlight = false;
      }
    };
    const interval = window.setInterval(() => {
      void tick();
    }, 6000);
    void tick();
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resolve the URL the main viewer loads for the selected completed job: prefer
  // the durable Supabase copy (fresh signed URL), fall back to the temporary
  // Tripo URL. Re-runs when the selected job or its durable status changes.
  useEffect(() => {
    const job = selected3DJob;
    if (!job || job.status !== "completed") {
      setActiveViewerUrl("");
      return;
    }
    let cancelled = false;
    (async () => {
      const params = new URLSearchParams();
      if (job.durableModelStatus === "stored" && job.durableModelPath) {
        params.set("path", job.durableModelPath);
      }
      if (job.tripoTaskId) params.set("taskId", job.tripoTaskId);
      if (!Array.from(params).length) {
        if (!cancelled) setActiveViewerUrl(job.modelUrl || "");
        return;
      }
      try {
        const res = await fetch(`/api/3d/jobs/model-url?${params.toString()}`);
        const payload = (await res.json()) as {
          success?: boolean;
          modelUrl?: string;
          source?: string;
        };
        if (!cancelled && payload.success && payload.modelUrl) {
          if (process.env.NODE_ENV !== "production") {
            console.log("[wardrobe] viewer url resolved ←", { jobId: job.id, source: payload.source });
          }
          setActiveViewerUrl(payload.modelUrl);
          return;
        }
      } catch {
        /* fall through to the temporary Tripo URL */
      }
      if (!cancelled) setActiveViewerUrl(job.modelUrl || "");
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selected3DJob?.id,
    selected3DJob?.status,
    selected3DJob?.durableModelStatus,
    selected3DJob?.durableModelPath,
    selected3DJob?.tripoTaskId,
    selected3DJob?.modelUrl,
  ]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    safeSetJobs("wardrobe-ai-generation-jobs", generationJobs.map(toPersistedGenerationJob));
  }, [generationJobs]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      window.localStorage.setItem(
        "wardrobe-ai-model-preferences",
        JSON.stringify(modelPreferences)
      );
    } catch (error) {
      console.error("[wardrobe] failed to persist model preferences", error);
    }
  }, [modelPreferences]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      window.localStorage.setItem("wardrobe-ai-models", JSON.stringify(aiModels));
    } catch (error) {
      console.error("[wardrobe] failed to persist AI models", error);
    }
  }, [aiModels]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      window.localStorage.setItem(
        "wardrobe-ai-saved-outfits",
        JSON.stringify(savedOutfits)
      );
    } catch (error) {
      console.error("[wardrobe] failed to persist saved outfits", error);
    }
  }, [savedOutfits]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      window.localStorage.setItem("wardrobe-ai-active-model", activeAIModelId);
    } catch {
      /* non-fatal */
    }
  }, [activeAIModelId]);

  // Rotate the inspirational default fits on the AI Models page.
  useEffect(() => {
    if (activePage !== "models") return;
    const interval = window.setInterval(
      () => setFitRotationIndex((current) => (current + 1) % defaultFitRotation.length),
      4500
    );
    return () => window.clearInterval(interval);
  }, [activePage]);

  // Each time the Models tab is opened, start every featured card on a random
  // look (one of its 3). Clicking a card then advances its looks in order.
  useEffect(() => {
    if (activePage !== "models") return;
    setModelOutfitIndex((current) => {
      const next = { ...current };
      for (const model of defaultAIModels) {
        const total = model.outfitImages?.length || model.outfits?.length || 1;
        if (total > 1) next[model.id] = Math.floor(Math.random() * total);
      }
      return next;
    });
  }, [activePage]);

  useEffect(() => {
    if (!isSupabaseConfigured || !authUser) return;

    const currentAuthUser = authUser;
    let isActive = true;

    async function loadSupabaseCloset() {
      let usedStoragePathFallback = false;
      let response: any = await supabase
        .from("clothing_items")
        .select("id,name,category,image_url,storage_path,created_at,user_id,user_email")
        .or(`user_id.eq.${currentAuthUser.id},user_email.eq.${currentAuthUser.email}`)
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
          ? (response.data as ClosetRow[]).filter((row: ClosetRow) =>
              String((row as ClosetRow).storage_path || "").startsWith(`${currentAuthUser.id}/`)
            )
          : response.data;
        const supItems = (rows as ClosetRow[]).map((row: ClosetRow) => mapClosetRow(row));
        // MERGE, never replace. Uploaded clothing lives in IndexedDB (data URLs)
        // and was already restored on load; Supabase rows are the cross-device
        // saved subset. Blindly calling setClosetItems(supItems) wiped local
        // uploads on every refresh (empty/partial Supabase => lost closet).
        // Keep all local items, then add Supabase-only items, deduped by id and
        // by category+name so a saved item never appears twice.
        setClosetItems((local) => {
          const seen = new Set<string>();
          const contentKey = (i: OutfitItem) =>
            `${(i.category || "").toLowerCase()}|${(i.name || "").toLowerCase()}`;
          const merged: OutfitItem[] = [];
          for (const item of [...local, ...supItems]) {
            if (seen.has(item.id) || seen.has(contentKey(item))) continue;
            seen.add(item.id);
            seen.add(contentKey(item));
            merged.push(item);
          }
          if (process.env.NODE_ENV !== "production") {
            console.log("[wardrobe] closet merge ←", {
              localCount: local.length,
              supabaseCount: supItems.length,
              mergedCount: merged.length,
            });
          }
          return merged;
        });
        if (supItems.length) setClosetMessage("Closet synced from Supabase.");
      }
    }

    loadSupabaseCloset();

    return () => {
      isActive = false;
    };
  }, [authUser]);

  useEffect(() => {
    if (!isSupabaseConfigured || !authUser) return;

    const currentAuthUser = authUser;
    let isActive = true;
    // Re-resolve the plan for this user; the welcome waits on this.
    setPlanResolved(false);

    async function loadSupabaseProfile() {
      let response: any = await supabase
        .from("profile")
        .select("id,user_id,email,gender,ethnicity,height,weight,is_premium,updated_at")
        .eq("user_id", currentAuthUser.id)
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
        email: row.email || currentAuthUser.email || current.email,
        ethnicity: row.ethnicity || current.ethnicity,
        gender: mapSavedGender(row.gender),
        height: row.height || current.height,
        weight: row.weight || current.weight,
      }));
      setIsPremium(Boolean(row.is_premium) || forcedPremiumRef.current);
    }

    // Mark the plan resolved once the load attempt completes (any outcome), so the
    // welcome can decide free-vs-premium with the correct value.
    loadSupabaseProfile().finally(() => {
      if (isActive) setPlanResolved(true);
    });

    return () => {
      isActive = false;
    };
  }, [authUser]);

  // ----- Cross-device account sync (registered users only) -------------------
  // On login, Supabase is the source of truth: fetch the account's closet,
  // profile/model presets, current outfit, 2D gallery and 3D history, merge
  // them over this device's local cache, then enable cloud pushes. Also runs a
  // one-time migration that copies device-local (data: URL) closet images into
  // Supabase Storage so old uploads start syncing. Guests skip all of this.
  useEffect(() => {
    cloudSyncedRef.current = false;
    if (!isSupabaseConfigured || !authUser) return;
    const user = authUser;
    let active = true;

    (async () => {
      // Wait for the IndexedDB hydrate to seed local state first — it REPLACES
      // closet/jobs state, so merging before it would be clobbered.
      const start = Date.now();
      while (!hydratedRef.current && active && Date.now() - start < 8000) {
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      if (!active) return;

      const [cloudCloset, cloudState, cloudLooks, cloudJobs, cloudModels, cloudOutfits] =
        await Promise.all([
          fetchCloudClosetItems(user.id),
          fetchCloudUserState<Profile, ModelPreferences, Record<string, OutfitItem>>(user.id),
          fetchCloudLooks<Generated2DLook>(user.id),
          fetchCloud3DJobs<ThreeDJob>(user.id),
          fetchCloudAIModels<AIModelPreset>(user.id),
          fetchCloudSavedOutfits<SavedOutfit>(user.id),
        ]);
      if (!active) return;

      if (cloudModels?.length) {
        setAIModels((local) => {
          const cloudIds = new Set(cloudModels.map((model) => model.id));
          return [...cloudModels, ...local.filter((model) => !cloudIds.has(model.id))];
        });
      }
      if (cloudOutfits?.length) {
        setSavedOutfits((local) => {
          const cloudIds = new Set(cloudOutfits.map((outfit) => outfit.id));
          return [...cloudOutfits, ...local.filter((outfit) => !cloudIds.has(outfit.id))].sort(
            byCreatedAtDesc
          );
        });
      }

      if (cloudCloset?.length) {
        setClosetItems((local) => mergeClosetWithCloud(local, cloudCloset));
      }
      if (cloudState?.profile) {
        const cloudProfile = cloudState.profile;
        setProfile((current) => ({
          ...current,
          ...cloudProfile,
          name: cloudProfile.name || current.name,
          email: user.email || cloudProfile.email || current.email,
        }));
      }
      if (cloudState?.modelPreferences) {
        setModelPreferences({ ...defaultModelPreferences, ...cloudState.modelPreferences });
      }
      if (cloudState?.currentOutfit) {
        const cloudOutfit = cloudState.currentOutfit;
        setOutfit((current) =>
          Object.keys(current).length
            ? current
            : restoreOutfitFromCloud(cloudOutfit, cloudCloset || [])
        );
      }
      if (cloudLooks?.length) {
        const renderable = cloudLooks.filter((look) => isRenderableImageUrl(look.imageUrl));
        if (renderable.length) {
          setGeneratedLooks((local) => mergeResultsWithCloud(local, renderable));
        }
      }
      if (cloudJobs?.length) {
        const restored = cloudJobs.map(migrateLegacyThreeDJob);
        setThreeDJobs((local) => mergeResultsWithCloud(local, restored));
      }

      if (process.env.NODE_ENV !== "production") {
        console.log("[wardrobe] account sync ←", {
          closet: cloudCloset?.length ?? "n/a",
          state: Boolean(cloudState),
          looks: cloudLooks?.length ?? "n/a",
          jobs: cloudJobs?.length ?? "n/a",
        });
      }
      cloudSyncedRef.current = true;

      // One-time per login: device-local images (data: URLs) move to account
      // Storage so this device's older uploads appear everywhere. Upserts are
      // keyed by (user_id, id), so re-running can never duplicate items.
      if (cloudMigratedUserRef.current !== user.id) {
        cloudMigratedUserRef.current = user.id;
        const localItems = (await getClosetItems({
          id: user.id,
          email: user.email || "",
        })) as OutfitItem[];
        const alreadySynced = new Set((cloudCloset || []).map((item) => item.id));
        const localOnly = localItems.filter(
          (item) => item.imageUrl.startsWith("data:image/") && !alreadySynced.has(item.id)
        );
        for (const item of localOnly) {
          const uploaded = await uploadClosetImageForUser(user.id, item);
          if (!active) return;
          if (!uploaded) continue;
          const syncedItem = {
            ...item,
            imageUrl: uploaded.imageUrl,
            storagePath: uploaded.storagePath,
          };
          setClosetItems((current) =>
            current.map((existing) => (existing.id === item.id ? syncedItem : existing))
          );
          setOutfit((current) => {
            const entries = Object.entries(current).map(([slot, slotItem]) =>
              slotItem?.id === item.id ? [slot, syncedItem] : [slot, slotItem]
            );
            return Object.fromEntries(entries) as Record<string, OutfitItem>;
          });
        }
      }
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
            full_name: profile.name,
            name: profile.name,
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
    setGeneratedLooks([]);
    welcomeShownRef.current = false;
    setShowWelcomeOffer(false);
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

  async function handleClothingUpload(
    files: FileList | null,
    category: ClothingCategory = selectedCategory
  ): Promise<OutfitItem | undefined> {
    const file = files?.[0];
    if (!file) return undefined;

    // Only accept real web image types (jpg/png/webp). `accept="image/*"` on the
    // input is a hint a user can bypass, so enforce it here too.
    const allowedTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (file.type && !allowedTypes.includes(file.type.toLowerCase())) {
      setGenerationMessage("Unsupported image type. Upload a JPG, PNG, or WEBP file.");
      return;
    }

    const uploadCheck = canUploadClothing(planUser, category, file, visibleClosetItems);
    if (!uploadCheck.allowed) {
      if (uploadCheck.reason === "category_upload_limit") {
        openUpgradeModal("category_upload_limit");
      } else if (uploadCheck.reason === "closet_storage") {
        openUpgradeModal("closet_storage");
      } else if (!userIsPaid) {
        openUpgradeModal("upload_limit");
      }

      setGenerationMessage(uploadCheck.message || "This clothing upload is not allowed.");
      return;
    }

    setIsUploadingClothing(true);

    try {
      const imageUrl = await fileToDataUrl(file);
      const item: OutfitItem = {
        id:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${category}-${Date.now()}`,
        category,
        imageUrl,
        name: file.name.replace(/\.[^.]+$/, ""),
        createdAt: new Date().toISOString(),
        expiresAt: !isPremium
          ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
          : undefined,
        fileSize: file.size,
        temporary: !isPremium,
      };

      setSelectedCategory(category);
      setOutfit((current) => ({ ...current, [category]: item }));
      setClosetItems((current) => [item, ...current]);
      recordClothingUpload(planUser, category, {
        id: item.id,
        name: item.name,
        size: file.size,
        uploadedAt: item.createdAt,
      });
      setGenerationMessage("");

      // Registered users: copy the image to account Storage in the background
      // so this item appears on every device. The data: URL above keeps the UI
      // instant; once the permanent https URL exists it replaces the inline
      // copy and the closet push effect upserts the metadata row. Guests stay
      // device-local and never reach this.
      if (authUser && isSupabaseConfigured) {
        const owner = authUser;
        void (async () => {
          const uploaded = await uploadClosetImageForUser(owner.id, item, file);
          if (!uploaded) return;
          const syncedItem: OutfitItem = {
            ...item,
            imageUrl: uploaded.imageUrl,
            storagePath: uploaded.storagePath,
          };
          setClosetItems((current) =>
            current.map((existing) => (existing.id === item.id ? syncedItem : existing))
          );
          setOutfit((current) =>
            current[category]?.id === item.id ? { ...current, [category]: syncedItem } : current
          );
        })();
      }
      return item;
    } catch (error) {
      setGenerationMessage(
        error instanceof Error
          ? `Upload failed: ${error.message}`
          : "Upload failed. Try another image."
      );
      return undefined;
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
    const generationCheck = canGenerate2D(planUser);
    if (!generationCheck.allowed) {
      openUpgradeModal("2d_daily_limit");
      setGenerationMessage(
        `${generationCheck.message || "You've used today's free 2D generations."} Try again after ${generationCheck.nextResetAt?.toLocaleString() || "tomorrow"}, or upgrade to create more looks today.`
      );
      return;
    }

    setIsGenerating(true);
    setGeneratedImageUrl("");
    // Single 2D path: PiAPI Kling virtual try-on (base model + top/bottom images).
    const modeLabel = "AI Outfit Preview";
    const provider = quick2DProvider;
    setGenerationMessage("Generating your AI outfit preview...");
    const jobId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `2d-${Date.now()}`;
    const jobPrompt = clothingNotes || "Generate a full-body AI wardrobe preview.";
    setGenerationJobs((current) => [
      {
        createdAt: new Date().toISOString(),
        id: jobId,
        outfitItems: outfit,
        prompt: jobPrompt,
        provider,
        status: "generating",
        type: "2d",
      },
      ...current,
    ]);

    try {
      // Layered model identity: optional studio details override the selected
      // AI model preset, which overrides saved profile defaults; app defaults
      // fill anything left blank. Blank fields never reach the prompt.
      const activeAIModel = [...defaultAIModels, ...aiModels].find(
        (model) => model.id === activeAIModelId
      );
      const mergedDetails = mergeModelDetails(modelPreferences, activeAIModel?.details);
      // Selecting an AI model adopts its gender; otherwise the profile decides.
      const effectiveProfile: Profile = {
        ...profile,
        gender: (mergedDetails.gender as Profile["gender"]) || profile.gender,
      };
      const identitySummary = buildModelIdentitySummary(effectiveProfile, mergedDetails);
      const derivedSkinTone =
        mergedDetails.skinTone.trim() || skinToneByEthnicity[effectiveProfile.ethnicity];
      const directRefIds = resolveDirectRefIds(outfit, directRefOverride);
      const directRefSet = new Set(directRefIds);
      // Keep the POST body small + avoid "could not host" from huge bodies: only
      // the (up to 2) direct references carry their image — the server composites
      // two into one product board for FASHN. All other items are sent as
      // name/category and described in the prompt.
      const slimOutfit = Object.fromEntries(
        Object.entries(outfit).map(([category, item]) => [
          category,
          directRefSet.has(item.id) ? item : { ...item, imageUrl: undefined },
        ])
      );

      if (process.env.NODE_ENV !== "production") {
        console.log("[wardrobe] 2D generate →", {
          selectedCategories: Object.entries(outfit).map(([category, item]) => ({
            category,
            itemId: item.id,
            name: item.name,
            imageKind: item.imageUrl?.startsWith("data:")
              ? "data-url ✓"
              : item.imageUrl?.startsWith("http")
                ? "http ✓"
                : item.imageUrl?.startsWith("blob:")
                  ? "blob ✗ (server will skip)"
                  : "none ✗",
          })),
          identitySummary,
          styleNotes: clothingNotes || "(none)",
        });
      }

      const response = await fetch("/api/2d/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outfit: slimOutfit,
          directRefIds,
          styleNotes: clothingNotes,
          bodyProfile: {
            age: mergedDetails.age,
            bodyType: mergedDetails.bodyType,
            clothingNotes,
            ethnicity: effectiveProfile.ethnicity,
            gender: effectiveProfile.gender,
            hairColor: mergedDetails.hairColor,
            hairStyle: mergedDetails.hairStyle,
            height: formatHeightForPrompt(effectiveProfile.height),
            skinTone: derivedSkinTone,
            styleAesthetic: mergedDetails.styleAesthetic,
            weight: formatWeightForPrompt(effectiveProfile.weight),
            identitySummary,
          },
        }),
      });

      const payload = (await response.json()) as {
        generatedImageUrl?: string;
        prompt?: string;
        message?: string;
        success?: boolean;
        taskId?: string;
        meta?: { categorySupport?: Record<string, string> };
      };

      if (!response.ok || !payload.success || !payload.generatedImageUrl) {
        throw new Error(payload.message || "The 2D image provider did not return a generated image.");
      }
      // Only accept a real, renderable https image — never create a look (or a
      // blank card) from an empty/invalid/non-https URL.
      if (!isRenderableImageUrl(payload.generatedImageUrl)) {
        throw new Error(
          "Generation completed but no usable image was returned. Please try again."
        );
      }

      setGeneratedImageUrl(payload.generatedImageUrl);
      const look: Generated2DLook = {
        createdAt: new Date().toISOString(),
        id:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `look-${Date.now()}`,
        imageUrl: payload.generatedImageUrl,
        mode: modeLabel,
        notes: clothingNotes,
        outfit,
        provider,
        identity: identitySummary,
        prompt: payload.prompt,
        tryOnTaskId: payload.taskId,
        categorySupport: payload.meta?.categorySupport,
        styleGuidance: buildSupportingItemNotes(outfit) || undefined,
        modelId: activeAIModel?.id,
        modelName: activeAIModel?.name,
      };
      setGeneratedLooks((current) => [look, ...current]);
      record2DGeneration(planUser);
      await saveGenerationTime(accountEmail, authUser?.id);
      setGenerationJobs((current) =>
        current.map((job) =>
          job.id === jobId
            ? {
                ...job,
                completedAt: new Date().toISOString(),
                resultImageUrl: payload.generatedImageUrl,
                status: "completed",
              }
            : job
        )
      );
      setGenerationMessage(payload.message || "AI outfit preview generated.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Generation failed.";
      setGenerationJobs((current) =>
        current.map((job) =>
          job.id === jobId ? { ...job, error: message, status: "failed" } : job
        )
      );
      setGenerationMessage(message);
    } finally {
      setIsGenerating(false);
    }
  }

  async function generate3DModel(sourceLook?: Generated2DLook) {
    // 3D is reconstructed from a finished 2D look (Tripo image-to-3D). Default to
    // the most recent look when none is passed; never fall back to generic 3D.
    // Guests cannot generate 3D — block BEFORE any work or API call and prompt
    // them to create an account. (The server route also enforces this.)
    if (isGuest) {
      setShowGuest3DGate(true);
      return;
    }

    const look = sourceLook ?? renderableLooks[0];
    if (!look?.imageUrl) {
      setActivePage("tryon");
      setGenerationMessage(
        "Generate a 2D outfit preview first, then tap “Generate 3D model” on that look."
      );
      return;
    }
    // Never send an invalid/expired/non-https image to Tripo.
    if (!isRenderableImageUrl(look.imageUrl)) {
      setGenerationMessage(
        "This 2D result is missing a valid image and cannot be used for 3D. Generate a new 2D preview and try again."
      );
      return;
    }

    const generationCheck = canGenerate3D(planUser);
    if (!generationCheck.allowed) {
      if (userIsPaid) {
        setGenerationMessage(
          generationCheck.message || "You've used your 3 3D generations today. Try again tomorrow."
        );
      } else {
        openUpgradeModal("3d_weekly_limit");
        setGenerationMessage(
          `${generationCheck.message || "Free users get 1 3D generation per week."} Upgrade for more 3D models or try again after ${generationCheck.nextResetAt?.toLocaleString() || "next week"}.`
        );
      }
      return;
    }

    setIsGenerating3D(true);
    setActivePage("studio3d");
    const jobId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `3d-${Date.now()}`;
    const sourceOutfit = look.outfit || outfit;
    const sourceNotes = look.notes || clothingNotes;
    const jobPrompt = sourceNotes || "Full-body 3D outfit model from the selected 2D look.";

    if (process.env.NODE_ENV !== "production") {
      console.log("[wardrobe] 3D start →", {
        provider: threeDProvider,
        sourceLookId: look.id,
        sourceImageKind: look.imageUrl.startsWith("data:")
          ? "data-url ✓"
          : look.imageUrl.startsWith("http")
            ? "http ✓"
            : "unusable ✗",
        outfitCategories: Object.keys(sourceOutfit),
      });
    }

    try {
      // Send the Supabase access token so the route can verify a registered user
      // (guests are rejected server-side before any Tripo call).
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;

      // Kick off the Tripo task and return FAST — never wait for the 1–3 min
      // reconstruction. The polling loop tracks it to completion.
      const response = await fetch("/api/3d/jobs/start", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          source2DResultId: look.id,
          sourceImageUrl: look.imageUrl,
          outfitMetadata: {
            categories: Object.keys(sourceOutfit),
            itemIds: Object.values(sourceOutfit).map((item) => item.id),
          },
          styleNotes: sourceNotes,
          modelPreferences: { identity: look.identity, twoDPrompt: look.prompt },
        }),
      });
      const payload = (await response.json()) as {
        success?: boolean;
        needsApiKey?: boolean;
        needsAccount?: boolean;
        message?: string;
        job?: { tripoTaskId?: string; status?: ThreeDJob["status"] };
      };

      // Server rejected an unauthenticated request — surface the account gate.
      if (response.status === 401 || payload.needsAccount) {
        setIsGenerating3D(false);
        setShowGuest3DGate(true);
        return;
      }

      const startedJob = payload.job;
      if (!response.ok || !payload.success || !startedJob?.tripoTaskId) {
        throw new Error(payload.message || "Could not start 3D generation.");
      }

      const tripoTaskId = startedJob.tripoTaskId;
      const createdAt = new Date().toISOString();

      // Record usage at successful START (a Tripo task now exists) so users can't
      // spam-start jobs. The throw above runs BEFORE this, so a failed start
      // never consumes the limit.
      record3DGeneration(planUser);

      setSelected3DJobId(jobId);
      setThreeDJobs((current) => [
        {
          createdAt,
          id: jobId,
          tripoTaskId,
          inputImageUrl: look.imageUrl,
          message: "3D generation started. This usually takes 1–3 minutes.",
          provider: threeDProvider,
          prompt: jobPrompt,
          sourceImageUrl: look.imageUrl,
          sourceMeta: {
            lookId: look.id,
            outfitCategories: Object.keys(sourceOutfit),
            outfitItemIds: Object.values(sourceOutfit).map((item) => item.id),
            styleNotes: sourceNotes,
            modelIdentity: look.identity,
            twoDPrompt: look.prompt,
          },
          status: (startedJob.status as ThreeDJob["status"]) || "generating",
        },
        ...current,
      ]);
      setGenerationJobs((current) => [
        {
          createdAt,
          id: jobId,
          inputImageUrl: look.imageUrl,
          outfitItems: sourceOutfit,
          prompt: jobPrompt,
          provider: threeDProvider,
          status: "generating",
          type: "3d",
        },
        ...current,
      ]);

      showToast("3D model generation started", {
        subtext: "You can keep using the app while it finishes.",
        type: "success",
      });
      setGenerationMessage(
        "3D model generation started. You can keep using the app while it finishes."
      );
    } catch (error) {
      // No Tripo task was created → usage was NOT recorded above.
      const message =
        error instanceof Error ? error.message : "Could not start 3D generation.";
      showToast("3D generation didn’t start", { subtext: message, type: "error" });
      setGenerationMessage(message);
    } finally {
      setIsGenerating3D(false);
    }
  }

  // ---- Async 3D polling helpers --------------------------------------------

  // Apply a status payload from /api/3d/jobs/[taskId]/status to a local job.
  function applyThreeDStatus(
    jobId: string,
    update: {
      status: ThreeDJob["status"];
      resultModelUrl?: string;
      resultModelFormat?: string;
      thumbnailUrl?: string;
      error?: string;
    }
  ) {
    const prev = threeDJobsRef.current.find((job) => job.id === jobId);
    if (!prev) return;

    if (update.status === "completed" && update.resultModelUrl) {
      if (prev.status === "completed") return;
      finishThreeDJob(jobId, {
        status: "completed",
        modelUrl: update.resultModelUrl,
        modelFormat: update.resultModelFormat,
        thumbnailUrl: update.thumbnailUrl,
      });
      return;
    }

    if (update.status === "failed") {
      if (prev.status === "failed") return;
      finishThreeDJob(jobId, {
        status: "failed",
        error: update.error || "3D generation failed.",
      });
      return;
    }

    // Still running (queued/generating/texturing) — update the label if changed.
    if (prev.status !== update.status) {
      const message =
        update.status === "queued"
          ? "Queued for 3D generation…"
          : update.status === "texturing"
            ? "Texturing and finalizing…"
            : "Building your 3D model… (1–3 minutes)";
      setThreeDJobs((current) =>
        current.map((job) =>
          job.id === jobId ? { ...job, status: update.status, message } : job
        )
      );
      setGenerationJobs((current) =>
        current.map((job) =>
          job.id === jobId ? { ...job, status: update.status } : job
        )
      );
    }
  }

  function finishThreeDJob(
    jobId: string,
    result: {
      status: "completed" | "failed";
      modelUrl?: string;
      modelFormat?: string;
      thumbnailUrl?: string;
      error?: string;
    }
  ) {
    const completedAt = new Date().toISOString();
    setThreeDJobs((current) =>
      current.map((job) =>
        job.id === jobId
          ? {
              ...job,
              status: result.status,
              completedAt,
              modelUrl: result.modelUrl || job.modelUrl,
              resultModelFormat: result.modelFormat || job.resultModelFormat,
              resultThumbnailUrl: result.thumbnailUrl || job.resultThumbnailUrl,
              error: result.status === "failed" ? result.error : undefined,
              message:
                result.status === "completed"
                  ? "3D model ready."
                  : result.error || "3D generation failed.",
            }
          : job
      )
    );
    setGenerationJobs((current) =>
      current.map((job) =>
        job.id === jobId
          ? {
              ...job,
              status: result.status,
              completedAt,
              resultModelUrl: result.modelUrl || job.resultModelUrl,
              error: result.status === "failed" ? result.error : undefined,
            }
          : job
      )
    );

    if (result.status === "completed" && result.modelUrl) {
      setGeneratedModelUrl(result.modelUrl);
      setSelected3DJobId(jobId);
      // Copy to durable storage NOW, while the Tripo signed URL is still valid.
      void persistModelDurably(jobId);
      showToast("Your 3D model is ready.", {
        subtext: "Open it in the 3D viewer.",
        type: "success",
      });
      setNotifications((current) => [
        { id: `${jobId}-ready-${Date.now()}`, text: "Your 3D model is ready." },
        ...current,
      ]);
      if (activePageRef.current !== "studio3d") {
        setUnread3DCount((count) => count + 1);
      }
    } else if (result.status === "failed") {
      showToast("3D generation failed", {
        subtext: result.error || "Please try again.",
        type: "error",
      });
    }
  }

  // Poll one active job once. Keeps the job unchanged on transient/network errors
  // (only a real Tripo "failed" status or the stale guard fails a running job).
  async function pollThreeDJob(job: ThreeDJob) {
    if (!job.tripoTaskId) return;
    if (Date.now() - new Date(job.createdAt).getTime() > THREE_D_STALE_MS) {
      finishThreeDJob(job.id, {
        status: "failed",
        error: "3D generation timed out (stale job). Please try again.",
      });
      return;
    }
    try {
      const res = await fetch(
        `/api/3d/jobs/${encodeURIComponent(job.tripoTaskId)}/status`
      );
      const payload = (await res.json()) as {
        success?: boolean;
        transient?: boolean;
        message?: string;
        job?: {
          status: ThreeDJob["status"];
          resultModelUrl?: string;
          resultModelFormat?: string;
          thumbnailUrl?: string;
          error?: string;
        };
      };
      if (!payload.success || !payload.job) return; // soft error — retry next tick
      applyThreeDStatus(job.id, payload.job);
    } catch {
      /* network blip — keep the job, retry on the next tick */
    }
  }

  // Manual "Refresh status" button on a job card.
  async function refreshThreeDJob(job: ThreeDJob) {
    if (!job.tripoTaskId) return;
    setGenerationMessage("Checking 3D status…");
    await pollThreeDJob(job);
  }

  // "Retry" a failed job — re-run from the saved source 2D look/image.
  function retryThreeDJob(job: ThreeDJob) {
    const lookId = job.sourceMeta?.lookId;
    const sourceLook =
      (lookId ? generatedLooks.find((look) => look.id === lookId) : undefined) ||
      generatedLooks.find((look) => look.imageUrl === job.sourceImageUrl);
    if (sourceLook) {
      void generate3DModel(sourceLook);
      return;
    }
    if (job.sourceImageUrl) {
      void generate3DModel({
        createdAt: job.createdAt,
        id: job.sourceMeta?.lookId || job.id,
        imageUrl: job.sourceImageUrl,
        notes: job.sourceMeta?.styleNotes || "",
        outfit: {},
        identity: job.sourceMeta?.modelIdentity,
        prompt: job.sourceMeta?.twoDPrompt,
      });
      return;
    }
    setActivePage("tryon");
    setGenerationMessage(
      "The original 2D look for this job is no longer available — generate a new 2D preview to retry."
    );
  }

  // Copy the completed Tripo model into Supabase Storage so it survives the ~24h
  // Tripo signed-URL expiry. Triggered the instant polling sees completion (while
  // the Tripo URL is still valid) and by the manual "Save model permanently" retry.
  async function persistModelDurably(jobId: string, options?: { notify?: boolean }) {
    const job = threeDJobsRef.current.find((j) => j.id === jobId);
    if (!job?.tripoTaskId) return;
    if (job.durableModelStatus === "stored" || job.durableModelStatus === "copying") return;

    setThreeDJobs((current) =>
      current.map((j) =>
        j.id === jobId
          ? { ...j, durableModelStatus: "copying" as const, durableModelError: undefined }
          : j
      )
    );

    const owner = authUser?.id ? { userId: authUser.id } : { guestId: getOrCreateGuestId() };

    try {
      const res = await fetch("/api/3d/jobs/store", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId: job.tripoTaskId, jobId, ...owner }),
      });
      const payload = (await res.json()) as {
        success?: boolean;
        durableModelStatus?: string;
        durableModelBucket?: string;
        durableModelPath?: string;
        durableModelStoredAt?: string;
        durableModelError?: string;
        message?: string;
      };
      if (payload.success && payload.durableModelStatus === "stored") {
        setThreeDJobs((current) =>
          current.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  durableModelStatus: "stored" as const,
                  durableModelBucket: payload.durableModelBucket,
                  durableModelPath: payload.durableModelPath,
                  durableModelStoredAt: payload.durableModelStoredAt,
                  durableModelError: undefined,
                }
              : j
          )
        );
        if (options?.notify) {
          showToast("Model saved permanently", {
            subtext: "It will keep loading after the temporary link expires.",
            type: "success",
          });
        }
      } else {
        const message =
          payload.message || payload.durableModelError || "Permanent storage failed.";
        setThreeDJobs((current) =>
          current.map((j) =>
            j.id === jobId
              ? { ...j, durableModelStatus: "failed" as const, durableModelError: message }
              : j
          )
        );
        if (options?.notify) showToast("Permanent storage failed", { subtext: message, type: "error" });
        if (process.env.NODE_ENV !== "production") {
          console.warn("[wardrobe] durable copy not stored:", message);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Storage error.";
      setThreeDJobs((current) =>
        current.map((j) =>
          j.id === jobId
            ? { ...j, durableModelStatus: "failed" as const, durableModelError: message }
            : j
        )
      );
      if (options?.notify) showToast("Permanent storage failed", { subtext: message, type: "error" });
    }
  }

  // Resolve the best loadable URL for a job (durable Supabase signed URL, else a
  // fresh temporary Tripo URL) and download it via the same-origin proxy.
  async function download3DModel(job: ThreeDJob) {
    let url = job.modelUrl || "";
    try {
      const params = new URLSearchParams();
      if (job.durableModelStatus === "stored" && job.durableModelPath) {
        params.set("path", job.durableModelPath);
      }
      if (job.tripoTaskId) params.set("taskId", job.tripoTaskId);
      if (Array.from(params).length) {
        const res = await fetch(`/api/3d/jobs/model-url?${params.toString()}`);
        const payload = (await res.json()) as { success?: boolean; modelUrl?: string };
        if (payload.success && payload.modelUrl) url = payload.modelUrl;
      }
    } catch {
      /* fall back to whatever modelUrl we already have */
    }
    if (!url) {
      showToast("This model file is no longer available.", { type: "error" });
      return;
    }
    downloadAsset(proxiedModelUrl(url), `${job.id}.${job.resultModelFormat || "glb"}`);
  }

  // Open the in-app 2D lightbox for a generated look ("View fitting" on 2D
  // cards). Never opens a tab or navigates — just the ImagePreviewModal.
  function openLookPreview(look: Generated2DLook) {
    if (!isRenderableImageUrl(look.imageUrl)) return;
    const created = new Date(look.createdAt).toLocaleString();
    setImagePreview({
      imageUrl: look.imageUrl,
      eyebrow: "Generated Looks",
      title: "2D Outfit Preview",
      // The default mode would just repeat the title, so show the timestamp;
      // a distinct mode (e.g. try-on variants) stays visible.
      subtitle:
        look.mode && look.mode.toLowerCase() !== "2d outfit preview"
          ? `${look.mode} · ${created}`
          : `Generated ${created}`,
      shareId: look.id,
      look,
    });
  }

  // Open the originating 2D image behind a 3D job ("View fitting" on 3D
  // cards). Callers only render the button when getSource2DImageFor3DJob
  // returns a valid URL, and this re-checks so a blank modal can never open.
  function openJobSource2DPreview(job: ThreeDJob) {
    const sourceUrl = getSource2DImageFor3DJob(job);
    if (!sourceUrl) return;
    setImagePreview({
      imageUrl: sourceUrl,
      eyebrow: "3D Model Source",
      title: "Source 2D Preview",
      subtitle: `Source image for the 3D model from ${new Date(job.createdAt).toLocaleString()}`,
      shareId: job.sourceMeta?.lookId || job.id,
    });
  }

  function downloadAsset(url: string, filename: string) {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async function shareAsset(input: {
    id?: string;
    kind: ShareKind;
    imageUrl?: string;
    modelUrl?: string;
  }) {
    const kindLabel = input.kind === "3d" ? "3D model" : "2D preview";
    // Shares carry ONLY a clean app link + short branded title. Style notes,
    // prompts, model details, and signed asset URLs never enter the share
    // sheet, the clipboard, or the Open Graph record.
    const shareTitle =
      input.kind === "3d" ? "My AI 3D wardrobe model" : "My AI wardrobe look";
    const shareDescription =
      input.kind === "3d"
        ? "An AI-generated 3D wardrobe model from Wardrobe AI."
        : "An AI-generated outfit preview from Wardrobe AI.";

    // Create a server-side share RECORD and share the CLEAN link `/share/<id>`.
    // The raw asset URLs (incl. signed URLs) live only in the record, never in
    // the link/message. Fall back to a self-contained encoded link only if the
    // record can't be created (e.g. storage not configured).
    let shareUrl = "";
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: input.kind,
          imageUrl: input.imageUrl,
          modelUrl: input.modelUrl,
          title: shareTitle,
          description: shareDescription,
        }),
      });
      const data = (await res.json()) as { success?: boolean; path?: string };
      if (res.ok && data.success && data.path) {
        shareUrl = `${window.location.origin}${data.path}`;
      }
    } catch {
      /* fall back below */
    }
    if (!shareUrl) {
      const fallbackId =
        input.id ||
        (typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `share-${Date.now()}`);
      shareUrl = `${window.location.origin}${buildSharePath({
        id: fallbackId,
        kind: input.kind,
        imageUrl: input.imageUrl,
        modelUrl: input.modelUrl,
        title: shareTitle,
        description: shareDescription,
      })}`;
    }

    // Prefer the native share sheet (mobile/iMessage); otherwise copy the clean
    // link. Centered toast either way — never a side-panel message.
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        // Title + clean URL only — never prompt/style text in the message.
        await navigator.share({
          title: shareTitle,
          url: shareUrl,
        });
        showToast(`${kindLabel} shared`, { type: "success" });
        return;
      } catch (error) {
        // User dismissed the share sheet — not an error, and don't double-toast.
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast(`${kindLabel} link copied`, {
        subtext: "Paste it anywhere to show your Wardrobe AI look.",
        type: "success",
      });
    } catch {
      showToast("Could not copy link", {
        subtext: "Please try again.",
        type: "error",
      });
    }
  }

  // Toggle an item as a direct FASHN reference, keeping at most the last two.
  function toggleDirectRef(id: string) {
    setDirectRefOverride((current) => {
      const base = current.length ? current : resolveDirectRefIds(outfit, []);
      if (base.includes(id)) return base.filter((x) => x !== id);
      return [...base, id].slice(-2);
    });
  }

  function clearOutfitCategory(category: ClothingCategory) {
    setOutfit((current) => {
      if (!current[category]) return current;
      const next = { ...current };
      delete next[category];
      return next;
    });
  }

  function deleteClosetItem(itemId: string) {
    // Registered users: remove the account copy (row + storage file) too, so
    // the item disappears on every device instead of resurrecting on sync.
    const removed = closetItems.find((item) => item.id === itemId);
    if (authUser && removed) {
      void deleteCloudClosetItems(authUser.id, [
        { id: itemId, storagePath: removed.storagePath },
      ]);
    }
    setClosetItems((current) => current.filter((item) => item.id !== itemId));
    // A deleted item must also leave the current outfit + selection so it can't
    // linger as a selected (now-missing) garment.
    setOutfit((current) => {
      const next: Record<string, OutfitItem> = {};
      let changed = false;
      for (const [category, item] of Object.entries(current)) {
        if (item.id === itemId) changed = true;
        else next[category] = item;
      }
      return changed ? next : current;
    });
    setSelectedClosetItemIds((current) => current.filter((id) => id !== itemId));
  }

  function applyClosetItem(item: OutfitItem) {
    setOutfit((current) => ({ ...current, [item.category]: item }));
    setSelectedCategory(item.category as ClothingCategory);
    // Stay in the studio the user is already working in; only jump when coming
    // from a non-studio page (full Closet, Settings).
    if (!FASHN_STUDIO_PAGES.includes(activePage)) setActivePage("tryon");
    setGenerationMessage(`${item.name} added to your current outfit.`);
  }

  // ----- AI model presets (My AI Models) --------------------------------------

  function blankModelDraft(): AIModelPreset {
    return {
      id:
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `model-${Date.now()}`,
      name: "",
      tag: "Custom",
      accent: "from-stone-900 via-zinc-700 to-amber-200",
      createdAt: new Date().toISOString(),
      details: { ...defaultModelPreferences, gender: profile.gender },
    };
  }

  function saveModelDraft() {
    if (!modelDraft) return;
    const name = modelDraft.name.trim();
    if (!name) {
      showToast("Give your model a name first", { type: "error" });
      return;
    }
    // Custom models are an account feature (they sync across devices); guests
    // get the existing register prompt instead of a silent device-only save.
    if (isGuest) {
      setAuthInitialMode("register");
      setShowProfile(true);
      return;
    }
    const finalized: AIModelPreset = {
      ...modelDraft,
      name,
      tag: modelDraft.tag.trim() || "Custom",
    };
    setAIModels((current) => [
      finalized,
      ...current.filter((model) => model.id !== finalized.id),
    ]);
    setModelDraft(null);
    showToast(`${name} saved to My AI Models`, {
      subtext: "Use it in Try-On Studio or Product to Model.",
    });
  }

  function deleteAIModel(modelId: string) {
    setAIModels((current) => current.filter((model) => model.id !== modelId));
    if (activeAIModelId === modelId) setActiveAIModelId("");
    if (authUser) void deleteCloudAIModel(authUser.id, modelId);
  }

  function selectAIModelFor(model: AIModelPreset, page: AppPage) {
    setActiveAIModelId(model.id);
    setActivePage(page);
    showToast(`${model.name} is now your fitting model.`, {
      subtext: page === "product" ? "Product to Model studio" : "AI Try-On Studio",
    });
  }

  // ----- Saved Outfits (premium compositions) ---------------------------------

  function savedOutfitForLook(lookId: string): SavedOutfit | undefined {
    return savedOutfits.find((outfit) => outfit.source2DResultId === lookId);
  }

  /**
   * Save the full composition behind a generated look. Premium-only: guests
   * get the create-account flow, free registered users get the upgrade modal.
   * Duplicate saves of the same look are blocked (button shows "Saved").
   */
  function saveOutfitFromLook(look: Generated2DLook) {
    if (isGuest) {
      showToast("Create an account to save outfits.", { type: "info" });
      setAuthInitialMode("register");
      setShowProfile(true);
      return;
    }
    if (!userIsPaid) {
      openUpgradeModal("saved_outfits");
      return;
    }
    if (savedOutfitForLook(look.id)) {
      showToast("This outfit is already saved", { type: "info" });
      return;
    }
    const created = new Date();
    const record: SavedOutfit = {
      id:
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `outfit-${Date.now()}`,
      name: `Outfit from ${created.toLocaleDateString()}`,
      createdAt: created.toISOString(),
      previewImageUrl: isRenderableImageUrl(look.imageUrl) ? look.imageUrl : "",
      source2DResultId: look.id,
      styleNotes: look.notes || undefined,
      finalPrompt: look.prompt,
      provider: look.provider,
      modelId: look.modelId,
      modelName:
        look.modelName ||
        (look.modelId
          ? [...defaultAIModels, ...aiModels].find((m) => m.id === look.modelId)?.name
          : undefined),
      modelIdentity: look.identity,
      items: Object.values(look.outfit || {})
        .filter((item) => item?.id)
        .map((item) => ({ id: item.id, category: item.category, name: item.name })),
    };
    setSavedOutfits((current) => [record, ...current]);
    showToast("Outfit saved", {
      subtext: "Find it in Saved Outfits with its items, model, and notes.",
    });
  }

  /** Rebuild a look-shaped object from a saved outfit (for preview / 3D). */
  function savedOutfitToLook(saved: SavedOutfit): Generated2DLook {
    const restoredOutfit: Record<string, OutfitItem> = {};
    for (const ref of saved.items) {
      const item = visibleClosetItems.find((candidate) => candidate.id === ref.id);
      if (item) restoredOutfit[item.category] = item;
    }
    return {
      id: saved.source2DResultId || saved.id,
      createdAt: saved.createdAt,
      imageUrl: saved.previewImageUrl,
      mode: "Saved outfit",
      notes: saved.styleNotes || "",
      outfit: restoredOutfit,
      provider: saved.provider,
      identity: saved.modelIdentity,
      prompt: saved.finalPrompt,
      modelId: saved.modelId,
      modelName: saved.modelName,
    };
  }

  /**
   * Load a saved outfit back into the studio: closet selections, style notes,
   * and the AI model used. Missing closet items load what's available with a
   * clear warning.
   */
  function applySavedOutfit(saved: SavedOutfit) {
    const restored: Record<string, OutfitItem> = {};
    let missing = 0;
    for (const ref of saved.items) {
      const item = visibleClosetItems.find((candidate) => candidate.id === ref.id);
      if (item) restored[item.category] = item;
      else missing += 1;
    }
    setOutfit(restored);
    if (saved.styleNotes) setClothingNotes(saved.styleNotes.slice(0, userInputCharLimit));
    const modelStillExists =
      saved.modelId &&
      [...defaultAIModels, ...aiModels].some((model) => model.id === saved.modelId);
    setActiveAIModelId(modelStillExists ? (saved.modelId as string) : "");
    if (!FASHN_STUDIO_PAGES.includes(activePage)) setActivePage("product");
    if (missing > 0) {
      showToast("Outfit loaded", {
        subtext: "Some items from this saved outfit are no longer available.",
        type: "info",
      });
    } else {
      showToast("Outfit loaded", {
        subtext: "Closet items, model, and style notes restored.",
      });
    }
  }

  function deleteSavedOutfit(outfitId: string) {
    setSavedOutfits((current) => current.filter((outfit) => outfit.id !== outfitId));
    if (authUser) void deleteCloudSavedOutfit(authUser.id, outfitId);
  }

  // ----- AI Models: rotating outfits + custom preview generation -------------

  /** Tap a featured card to advance its looks in order: 1 → 2 → 3 → 1.
      Same person — only the outfit changes. (The starting look is randomized
      each time the Models tab is opened; see the effect above.) */
  function cycleModelOutfit(model: AIModelPreset) {
    const total = Math.max(model.outfitImages?.length || 0, model.outfits?.length || 0);
    if (total < 2) return;
    setModelOutfitIndex((current) => ({
      ...current,
      [model.id]: ((current[model.id] ?? 0) + 1) % total,
    }));
  }

  /**
   * Generate a casting preview for the custom model draft via /api/models/generate
   * (Tripo generate_image, Nano Banana 2). Consumes one daily fitting (same plan gate as 2D) so
   * image-provider usage stays inside the existing limits. Honest failure paths:
   * a missing provider key surfaces the server's needsApiKey message, never a
   * faked preview.
   */
  async function generateModelPreview() {
    if (!modelDraft) return;
    const check = canGenerate2D(planUser);
    if (!check.allowed) {
      openUpgradeModal("2d_daily_limit");
      setModelGenNotice(check.message || "Daily generation limit reached.");
      return;
    }
    setIsGeneratingModel(true);
    setModelGenNotice("");
    try {
      const response = await fetch("/api/models/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: modelDraft.name,
          styleTitle: modelDraft.tag,
          details: { ...modelDraft.details },
          ownerId: authUser?.id || getOrCreateGuestId(),
        }),
      });
      const payload = (await response.json()) as {
        success?: boolean;
        previewImageUrl?: string;
        message?: string;
        needsApiKey?: boolean;
        needsStorage?: boolean;
      };
      if (!response.ok || !payload.success || !payload.previewImageUrl) {
        if (payload.needsApiKey || payload.needsStorage) {
          setModelGenNotice(payload.message || "The image provider is not connected yet.");
        }
        throw new Error(payload.message || "Model preview generation failed.");
      }
      setModelDraft((current) =>
        current ? { ...current, previewImageUrl: payload.previewImageUrl } : current
      );
      record2DGeneration(planUser);
      await saveGenerationTime(accountEmail, authUser?.id);
      showToast("Model preview ready", {
        subtext: "Save it to My Models to reuse it anywhere.",
        type: "success",
      });
    } catch (error) {
      showToast("Model preview failed", {
        subtext: error instanceof Error ? error.message : undefined,
        type: "error",
      });
    } finally {
      setIsGeneratingModel(false);
    }
  }

  // ----- Ghost Mannequin: sources, generation, save/export --------------------

  /** Map a garment type to the closet category a ghost result saves into. */
  function ghostCategoryFor(garment: string): ClothingCategory {
    if (["Pants", "Shorts", "Skirt"].includes(garment)) return "Bottom";
    if (["Jacket", "Hoodie"].includes(garment)) return "Layer";
    return "Top";
  }

  async function handleGhostSlotUpload(
    slot: "front" | "back" | "collar" | "detail",
    files: FileList | null
  ) {
    const file = files?.[0];
    if (!file) return;
    const allowedTypes = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
    if (file.type && !allowedTypes.includes(file.type.toLowerCase())) {
      showToast("Unsupported image type", {
        subtext: "Upload a JPG, PNG, or WEBP file.",
        type: "error",
      });
      return;
    }
    const dataUrl = await fileToDataUrl(file);
    setGhostImages((current) => ({ ...current, [slot]: dataUrl }));
  }

  function clearGhostSlot(slot: "front" | "back" | "collar" | "detail") {
    setGhostImages((current) => {
      const next = { ...current };
      delete next[slot];
      return next;
    });
    if (slot === "front") setGhostItem(null);
  }

  /**
   * Run the ghost mannequin generation via /api/ghost/generate (Tripo
   * generate_image edit). Counts as one daily fitting. Successful results also join the
   * standard generated-looks pipeline (gallery, persistence, expiry, sharing)
   * with mode "Ghost Mannequin".
   */
  async function generateGhost() {
    if (!ghostImages.front) {
      showToast("Add a front garment photo first", { type: "info" });
      return;
    }
    const check = canGenerate2D(planUser);
    if (!check.allowed) {
      openUpgradeModal("2d_daily_limit");
      setGhostNotice(check.message || "Daily generation limit reached.");
      return;
    }
    setIsGhosting(true);
    setGhostNotice("");
    try {
      const response = await fetch("/api/ghost/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          images: ghostImages,
          garmentType: ghostGarment,
          sourceKind: ghostSourceKind,
          outputStyle: ghostStyle,
          advanced: ghostAdvanced,
          ownerId: authUser?.id || getOrCreateGuestId(),
        }),
      });
      const payload = (await response.json()) as {
        success?: boolean;
        resultImageUrl?: string;
        prompt?: string;
        message?: string;
        needsApiKey?: boolean;
        needsStorage?: boolean;
      };
      if (!response.ok || !payload.success || !payload.resultImageUrl) {
        if (payload.needsApiKey || payload.needsStorage) {
          setGhostNotice(payload.message || "The image provider is not connected yet.");
        }
        throw new Error(payload.message || "Ghost mannequin generation failed.");
      }
      record2DGeneration(planUser);
      await saveGenerationTime(accountEmail, authUser?.id);
      const createdAt = new Date().toISOString();
      const id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `ghost-${Date.now()}`;
      setGhostResult({
        id,
        createdAt,
        sourceImageUrl: ghostImages.front,
        resultImageUrl: payload.resultImageUrl,
        prompt: payload.prompt || "",
        garmentType: ghostGarment,
        outputStyle: ghostStyle,
      });
      setGhostCompare(50);
      if (isRenderableImageUrl(payload.resultImageUrl)) {
        const look: Generated2DLook = {
          createdAt,
          id,
          imageUrl: payload.resultImageUrl,
          mode: "Ghost Mannequin",
          notes: "",
          outfit: {},
          provider: "openai",
          prompt: payload.prompt,
          // Keep the before-image only when it is hosted (closet https) — large
          // inline data URLs must not enter the cloud-synced looks payload.
          ghostSourceUrl: ghostImages.front.startsWith("https://")
            ? ghostImages.front
            : undefined,
        };
        setGeneratedLooks((current) => [look, ...current]);
      }
      setGhostStep(2);
      showToast("Ghost shot ready", {
        subtext: "Saved to your generated fittings.",
        type: "success",
      });
    } catch (error) {
      showToast("Ghost generation failed", {
        subtext: error instanceof Error ? error.message : undefined,
        type: "error",
      });
    } finally {
      setIsGhosting(false);
    }
  }

  /**
   * Save a ghost result into the closet (and optionally jump to Product to
   * Model wearing it). Reuses the existing upload pipeline — limits, account
   * storage and cross-device sync all behave exactly like a manual upload.
   */
  async function saveGhostToCloset(
    resultUrl: string,
    options?: { useInProduct?: boolean }
  ) {
    try {
      const response = await fetch(resultUrl);
      const blob = await response.blob();
      const category = ghostCategoryFor(ghostGarment);
      const file = new File(
        [blob],
        `ghost-${ghostGarment.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`,
        { type: blob.type || "image/png" }
      );
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const item = await handleClothingUpload(transfer.files, category);
      if (!item) return;
      if (options?.useInProduct) {
        applyClosetItem(item);
        setActivePage("product");
        showToast("Ghost shot ready in Product to Model", {
          subtext: `${item.name} · ${category}`,
        });
      } else {
        showToast("Saved to closet", { subtext: `${item.name} · ${category}` });
      }
    } catch {
      showToast("Could not save this result to the closet", { type: "error" });
    }
  }

  /** Copy the exact prompt + settings the generation uses. */
  async function copyGhostSettings() {
    const views = (Object.keys(ghostImages) as Array<"front" | "back" | "collar" | "detail">)
      .filter((view) => Boolean(ghostImages[view]));
    const prompt = buildGhostPrompt({
      garmentType: ghostGarment,
      sourceKind: ghostSourceKind,
      outputStyle: ghostStyle,
      advanced: ghostAdvanced,
      views: views.length ? views : ["front"],
    });
    const payload = JSON.stringify(
      {
        garmentType: ghostGarment,
        sourceKind: ghostSourceKind,
        outputStyle: ghostStyle,
        advanced: ghostAdvanced,
        prompt,
        negativePrompt: GHOST_NEGATIVE_PROMPT,
      },
      null,
      2
    );
    try {
      await navigator.clipboard.writeText(payload);
      showToast("Settings copied", { subtext: "Prompt + options are on your clipboard." });
    } catch {
      showToast("Could not copy settings", { type: "error" });
    }
  }

  // ----- Ghost Mannequin studio panes ----------------------------------------

  /** LEFT — source photos: multi-view garment uploads + garment/source type. */
  function renderGhostSources() {
    const slots: Array<{
      key: "front" | "back" | "collar" | "detail";
      label: string;
      required?: boolean;
    }> = [
      { key: "front", label: "Front", required: true },
      { key: "back", label: "Back" },
      { key: "collar", label: "Inside collar / neckline" },
      { key: "detail", label: "Sleeve / detail" },
    ];
    return (
      <div className="space-y-4">
        <div className="panel p-4 sm:p-5">
          <p className="font-hud text-[9px] text-gold">Source photos</p>
          <p className="mt-1.5 text-[11px] font-medium leading-4 text-bone/45">
            One front image works for a basic result — adding back and inside-collar
            shots produces a far better invisible-mannequin reconstruction.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="font-hud text-[8px] text-bone/45">
              Photo shows
              <select
                className="field mt-1.5 w-full px-3 py-2.5 text-sm font-semibold normal-case tracking-normal"
                onChange={(event) => setGhostSourceKind(event.target.value)}
                value={ghostSourceKind}
              >
                {GHOST_SOURCE_KINDS.map((kind) => (
                  <option key={kind}>{kind}</option>
                ))}
              </select>
            </label>
            <label className="font-hud text-[8px] text-bone/45">
              Garment type
              <select
                className="field mt-1.5 w-full px-3 py-2.5 text-sm font-semibold normal-case tracking-normal"
                onChange={(event) => setGhostGarment(event.target.value)}
                value={ghostGarment}
              >
                {GHOST_GARMENT_TYPES.map((garment) => (
                  <option key={garment}>{garment}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="mt-3 space-y-2">
            {slots.map((slot) => {
              const image = ghostImages[slot.key];
              return (
                <div
                  key={slot.key}
                  className={`hanger-slot ${image ? "filled" : ""} flex items-center gap-2.5 p-2.5`}
                >
                  {image ? (
                    <motion.img
                      key={image.slice(0, 48)}
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.22 }}
                      src={image}
                      alt={`${slot.label} garment photo`}
                      className="h-11 w-11 flex-none rounded-lg object-cover"
                    />
                  ) : (
                    <span className="grid h-11 w-11 flex-none place-items-center rounded-lg border border-dashed border-[var(--line)] text-bone/25">
                      <Plus size={13} />
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-bone">
                      {slot.label}
                      {slot.required && (
                        <span className="font-hud ml-1.5 text-[7px] text-gold">
                          Required
                        </span>
                      )}
                    </p>
                    <p className="font-hud mt-0.5 text-[8px] text-bone/35">
                      {image ? "Added" : "Empty"}
                    </p>
                  </div>
                  <label
                    aria-label={`Upload ${slot.label.toLowerCase()} photo`}
                    className="btn-ghost grid h-9 w-9 flex-none cursor-pointer place-items-center rounded-lg"
                  >
                    <UploadCloud size={13} />
                    <input
                      accept="image/*"
                      className="sr-only"
                      type="file"
                      onChange={(event) => {
                        void handleGhostSlotUpload(slot.key, event.currentTarget.files);
                        event.currentTarget.value = "";
                      }}
                    />
                  </label>
                  {image && (
                    <button
                      aria-label={`Clear ${slot.label.toLowerCase()} photo`}
                      className="btn-ghost grid h-9 w-9 flex-none place-items-center rounded-lg text-bone/60"
                      onClick={() => clearGhostSlot(slot.key)}
                      type="button"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {renderClosetMini({
          framed: true,
          onSelect: (item) => {
            if (!isRenderableImageUrl(item.imageUrl)) return;
            setGhostItem((current) => (current?.id === item.id ? null : item));
            setGhostImages((current) =>
              current.front === item.imageUrl
                ? (() => {
                    const next = { ...current };
                    delete next.front;
                    return next;
                  })()
                : { ...current, front: item.imageUrl }
            );
          },
        })}
      </div>
    );
  }

  /** CENTER — before/after product stage + generate dock + recent results. */
  function renderGhostStage() {
    const ghostLooks = generatedLooks.filter(
      (look) =>
        look.mode === "Ghost Mannequin" &&
        isRenderableImageUrl(look.imageUrl) &&
        !brokenLookIds.has(look.id)
    );
    const latestGhostLook = ghostLooks[0];
    return (
      <div className="space-y-4">
        <div className="canvas-frame overflow-hidden">
          <div className="relative mx-auto aspect-[3/4] w-full max-w-[540px]">
            {isGhosting ? (
              <div className="absolute inset-0">
                <div className="shimmer absolute inset-0 opacity-90" />
                <div className="scanline" />
                <div className="absolute inset-0 grid place-items-center px-6 text-center">
                  <div>
                    <p className="font-hud text-[9px] text-lav">Ghost · In progress</p>
                    <p className="font-display mt-2 text-2xl italic text-bone">
                      Lifting the garment
                    </p>
                    <p className="mt-2 text-xs font-medium text-bone/45">
                      Removing the support, rebuilding the collar…
                    </p>
                  </div>
                </div>
              </div>
            ) : ghostResult ? (
              <div className="absolute inset-0 select-none">
                <img
                  src={ghostResult.sourceImageUrl}
                  alt="Original garment photo"
                  className="absolute inset-0 h-full w-full object-contain p-6"
                />
                <div
                  className="absolute inset-0 bg-ink-2"
                  style={{ clipPath: `inset(0 0 0 ${ghostCompare}%)` }}
                >
                  <motion.img
                    key={ghostResult.resultImageUrl}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.45 }}
                    src={ghostResult.resultImageUrl}
                    alt="Ghost mannequin result"
                    className="h-full w-full object-contain p-6"
                  />
                </div>
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-gold/70"
                  style={{ left: `${ghostCompare}%` }}
                  aria-hidden
                />
                <span className="font-hud absolute left-3 top-3 rounded-full bg-ink/75 px-2.5 py-1 text-[8px] text-bone/70 backdrop-blur">
                  Before
                </span>
                <span className="font-hud absolute right-3 top-3 rounded-full bg-gold px-2.5 py-1 text-[8px] text-ink">
                  After
                </span>
                <input
                  aria-label="Compare before and after"
                  type="range"
                  min={0}
                  max={100}
                  value={ghostCompare}
                  onChange={(event) => setGhostCompare(Number(event.target.value))}
                  className="absolute inset-x-8 bottom-4 accent-[var(--gold)]"
                />
              </div>
            ) : latestGhostLook ? (
              <button
                className="absolute inset-0 block"
                onClick={() => openLookPreview(latestGhostLook)}
                type="button"
                aria-label="View latest ghost shot larger"
              >
                <img
                  src={latestGhostLook.imageUrl}
                  alt="Latest ghost mannequin result"
                  className="h-full w-full object-contain p-6"
                />
                <span className="font-hud absolute left-3 top-3 rounded-full bg-ink/75 px-2.5 py-1 text-[8px] text-gold backdrop-blur">
                  Latest ghost shot
                </span>
              </button>
            ) : (
              <>
                <div className="canvas-floor" aria-hidden />
                <PremiumEmptyState
                  className="h-full"
                  icon={<Ghost size={22} />}
                  eyebrow="Invisible Mannequin"
                  title="The garment takes the stage."
                  sub="Upload a garment photo — it returns as a clean ecommerce product shot, worn by no one."
                />
              </>
            )}
          </div>
          <div className="border-t border-[var(--line)] p-4 sm:px-6">
            {ghostNotice && (
              <p className="mb-3 rounded-2xl border border-warn/30 bg-warn/[0.07] p-3 text-xs font-medium text-warn">
                {ghostNotice}
              </p>
            )}
            <motion.button
              whileTap={{ scale: 0.985 }}
              className="btn-gold button-sheen glow-gold flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-4 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60"
              disabled={isGhosting}
              onClick={() => void generateGhost()}
              type="button"
            >
              <WandSparkles size={16} />
              {isGhosting ? "Lifting the garment..." : "Generate ghost shot"}
            </motion.button>
            <p className="font-hud mt-2 text-center text-[8px] text-bone/35">
              Uses one daily fitting · front photo required
            </p>
            {ghostResult && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                  onClick={() =>
                    downloadAsset(ghostResult.resultImageUrl, `${ghostResult.id}.png`)
                  }
                  type="button"
                >
                  <Download size={13} />
                  Download
                </button>
                <button
                  className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                  onClick={() => void saveGhostToCloset(ghostResult.resultImageUrl)}
                  type="button"
                >
                  <Archive size={13} />
                  Save to closet
                </button>
                <button
                  className="btn-lav inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                  onClick={() =>
                    void saveGhostToCloset(ghostResult.resultImageUrl, {
                      useInProduct: true,
                    })
                  }
                  type="button"
                >
                  <Camera size={13} />
                  Use in Product Shots
                </button>
                <button
                  className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                  onClick={() => void copyGhostSettings()}
                  type="button"
                >
                  <Share2 size={13} />
                  Copy settings
                </button>
              </div>
            )}
          </div>
        </div>

        {ghostLooks.length > 0 && (
          <div className="panel p-4 sm:p-5">
            <p className="font-hud text-[9px] text-bone/50">
              Recent ghost shots
              <span className="ml-2 text-bone/30">{ghostLooks.length}</span>
            </p>
            <div className="studio-tabs mt-3 flex snap-x gap-3 overflow-x-auto pb-2">
              {ghostLooks.slice(0, 8).map((look, index) => (
                <motion.div
                  key={look.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: Math.min(index * 0.04, 0.24) }}
                  className="w-[132px] shrink-0 snap-start"
                >
                  <button
                    className="editorial-card block w-full overflow-hidden rounded-xl border border-[var(--line)] bg-ink-2"
                    onClick={() => openLookPreview(look)}
                    type="button"
                    aria-label="View ghost shot larger"
                  >
                    <img
                      src={look.imageUrl}
                      alt="Ghost mannequin result"
                      className="editorial-img aspect-[3/4] w-full object-contain p-2"
                      onError={() =>
                        setBrokenLookIds((prev) => {
                          const next = new Set(prev);
                          next.add(look.id);
                          return next;
                        })
                      }
                    />
                  </button>
                  <div className="mt-1.5 flex items-center gap-0.5">
                    <button
                      aria-label="Download ghost shot"
                      className="btn-ghost grid h-7 flex-1 place-items-center rounded-md"
                      onClick={() => downloadAsset(look.imageUrl, `${look.id}.png`)}
                      type="button"
                    >
                      <Download size={11} />
                    </button>
                    <button
                      aria-label="Save ghost shot to closet"
                      className="btn-ghost grid h-7 flex-1 place-items-center rounded-md"
                      onClick={() => void saveGhostToCloset(look.imageUrl)}
                      type="button"
                    >
                      <Archive size={11} />
                    </button>
                    <button
                      aria-label="Share ghost shot"
                      className="btn-ghost grid h-7 flex-1 place-items-center rounded-md"
                      onClick={() =>
                        void shareAsset({ id: look.id, kind: "2d", imageUrl: look.imageUrl })
                      }
                      type="button"
                    >
                      <Share2 size={11} />
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  /** RIGHT — output style, advanced toggles and the live prompt. */
  function renderGhostSettings() {
    const views = (
      Object.keys(ghostImages) as Array<"front" | "back" | "collar" | "detail">
    ).filter((view) => Boolean(ghostImages[view]));
    const livePrompt = buildGhostPrompt({
      garmentType: ghostGarment,
      sourceKind: ghostSourceKind,
      outputStyle: ghostStyle,
      advanced: ghostAdvanced,
      views: views.length ? views : ["front"],
    });
    return (
      <div className="panel overflow-hidden">
        <InspectorSection title="Output style" hint="How the final product shot is staged.">
          <div className="flex flex-wrap gap-1.5">
            {GHOST_OUTPUT_STYLES.map((style) => (
              <button
                key={style}
                className={`rounded-full px-3 py-1.5 text-xs font-bold transition active:translate-y-px ${
                  ghostStyle === style
                    ? "bg-bone text-ink shadow-[var(--shadow-card)]"
                    : "btn-ghost text-bone/70"
                }`}
                onClick={() => setGhostStyle(style)}
                type="button"
              >
                {style}
              </button>
            ))}
          </div>
        </InspectorSection>

        <InspectorSection title="Advanced" hint="Fine-tune what the generation removes and preserves.">
          <div className="space-y-1">
            {GHOST_ADVANCED_OPTIONS.map((option) => {
              const enabled = Boolean(ghostAdvanced[option.key]);
              return (
                <label
                  key={option.key}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent px-2 py-1.5 text-[11px] font-semibold text-bone/70 transition hover:border-[var(--line)] hover:text-bone"
                >
                  {option.label}
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={enabled}
                    onChange={() =>
                      setGhostAdvanced((current) => ({
                        ...current,
                        [option.key]: !current[option.key],
                      }))
                    }
                  />
                  <span
                    aria-hidden
                    className={`relative h-4 w-7 flex-none rounded-full transition ${
                      enabled ? "bg-gold" : "bg-ink-4"
                    }`}
                  >
                    <motion.span
                      animate={{ x: enabled ? 13 : 2 }}
                      transition={{ type: "spring", stiffness: 500, damping: 34 }}
                      className={`absolute top-0.5 h-3 w-3 rounded-full ${
                        enabled ? "bg-ink" : "bg-bone/40"
                      }`}
                    />
                  </span>
                </label>
              );
            })}
          </div>
        </InspectorSection>

        <InspectorSection
          title="Prompt"
          hint="The exact instruction sent to the image provider."
          action={
            <button
              className="font-hud text-[8px] text-gold hover:underline"
              onClick={() => void copyGhostSettings()}
              type="button"
            >
              Copy
            </button>
          }
        >
          <p className="font-hud max-h-32 overflow-y-auto text-[8px] leading-relaxed normal-case tracking-wide text-bone/45">
            {livePrompt}
          </p>
        </InspectorSection>
      </div>
    );
  }

  // ----- Midnight Atelier workspace helpers (plain JSX, no remounting) -------
  // Presentational only: every handler/state these reference already existed.

  /** Compact model chips — profile defaults + built-in + saved AI models. */
  function renderModelChips() {
    const allModels = [...defaultAIModels, ...aiModels];
    return (
      <div className="flex flex-wrap gap-1.5">
        <button
          className={`rounded-full px-3 py-1.5 text-xs font-bold transition active:translate-y-px ${
            !activeAIModelId
              ? "bg-bone text-ink shadow-[var(--shadow-card)]"
              : "btn-ghost text-bone/70"
          }`}
          onClick={() => setActiveAIModelId("")}
          type="button"
        >
          My profile
        </button>
        {allModels.map((model) => (
          <button
            key={model.id}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition active:translate-y-px ${
              activeAIModelId === model.id
                ? "bg-bone text-ink shadow-[var(--shadow-card)]"
                : "btn-ghost text-bone/70"
            }`}
            onClick={() => setActiveAIModelId(model.id)}
            type="button"
          >
            {model.name}
          </button>
        ))}
      </div>
    );
  }

  /** Optional model detail fields (age, build, hair, ...). */
  function renderModelDetails() {
    return (
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setModelPreferences((current) => ({ ...current, age: event.target.value }))
          }
          placeholder="Age"
          value={modelPreferences.age}
        />
        <select
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setProfile((current) => ({
              ...current,
              gender: event.target.value as Profile["gender"],
            }))
          }
          value={profile.gender}
        >
          <option>Woman</option>
          <option>Man</option>
        </select>
        <input
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setProfile((current) => ({ ...current, height: event.target.value }))
          }
          placeholder="Height"
          value={profile.height}
        />
        <input
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setProfile((current) => ({ ...current, weight: event.target.value }))
          }
          placeholder="Weight"
          value={profile.weight}
        />
        <input
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setModelPreferences((current) => ({ ...current, skinTone: event.target.value }))
          }
          placeholder="Skin tone"
          value={modelPreferences.skinTone}
        />
        <select
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setProfile((current) => ({
              ...current,
              ethnicity: event.target.value as Profile["ethnicity"],
            }))
          }
          value={profile.ethnicity}
        >
          {ethnicities.map((ethnicity) => (
            <option key={ethnicity}>{ethnicity}</option>
          ))}
        </select>
        <input
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setModelPreferences((current) => ({ ...current, bodyType: event.target.value }))
          }
          placeholder="Body type / build"
          value={modelPreferences.bodyType}
        />
        <input
          className="field px-3 py-2.5 text-sm font-semibold"
          onChange={(event) =>
            setModelPreferences((current) => ({ ...current, hairStyle: event.target.value }))
          }
          placeholder="Hair color / style"
          value={modelPreferences.hairStyle}
        />
      </div>
    );
  }

  /** Style notes textarea + counter. */
  function renderStyleNotes() {
    return (
      <div>
        <textarea
          className="field min-h-[110px] w-full resize-none rounded-xl p-3.5 text-sm font-semibold"
          maxLength={userInputCharLimit}
          onChange={(event) =>
            setClothingNotes(event.target.value.slice(0, userInputCharLimit))
          }
          placeholder="Fit, color, mood, occasion..."
          value={clothingNotes}
        />
        <p className="font-hud mt-1.5 text-right text-[8px] text-bone/35">
          {clothingNotes.length} / {userInputCharLimit}
        </p>
      </div>
    );
  }

  /** Direct FASHN references — 2 slots + per-item toggles. */
  function renderDirectRefs() {
    const selectedOutfitItems = Object.values(outfit).filter(
      (i) => i && (i.imageUrl || i.name)
    );
    const directRefIds = resolveDirectRefIds(outfit, directRefOverride);
    return (
      <div>
        <div className="grid grid-cols-2 gap-2">
          {[0, 1].map((slot) => {
            const id = directRefIds[slot];
            const item = id
              ? selectedOutfitItems.find((i) => i.id === id)
              : undefined;
            return (
              <div key={slot} className="well p-2">
                <p className="font-hud text-[8px] text-gold">Ref 0{slot + 1}</p>
                {item ? (
                  <motion.div
                    key={item.id}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="mt-1 flex items-center gap-2"
                  >
                    <img
                      src={item.imageUrl}
                      alt={item.name}
                      className="h-8 w-8 rounded object-cover"
                    />
                    <p className="min-w-0 truncate text-[11px] font-bold text-bone">
                      {item.name}
                    </p>
                  </motion.div>
                ) : (
                  <p className="mt-1 text-[11px] font-medium text-bone/30">Empty</p>
                )}
              </div>
            );
          })}
        </div>
        {selectedOutfitItems.length ? (
          <div className="mt-2 space-y-1">
            {selectedOutfitItems.map((item) => {
              const isDirect = directRefIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleDirectRef(item.id)}
                  className={`flex w-full items-center gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] font-semibold transition ${
                    isDirect
                      ? "border-gold/60 bg-gold/10 text-bone"
                      : "border-[var(--line)] bg-ink-3 text-bone/65 hover:border-[var(--line-strong)]"
                  }`}
                >
                  <span
                    className={`grid h-3.5 w-3.5 flex-none place-items-center rounded border text-[9px] ${
                      isDirect
                        ? "border-gold bg-gold text-ink"
                        : "border-[var(--line-strong)] text-transparent"
                    }`}
                  >
                    ✓
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  <span className="font-hud flex-none text-[8px] text-bone/35">
                    {item.category}
                  </span>
                </button>
              );
            })}
            {selectedOutfitItems.length > 2 && (
              <p className="text-[10px] font-medium text-warn">
                Extra items become written style guidance.
              </p>
            )}
          </div>
        ) : (
          <p className="mt-2 text-[11px] font-medium text-bone/35">
            Add garments to choose direct references.
          </p>
        )}
      </div>
    );
  }

  /** Export / handoff actions for the most recent fitting. */
  function renderExportActions(look: Generated2DLook) {
    const alreadySaved = Boolean(savedOutfitForLook(look.id));
    return (
      <div className="grid grid-cols-2 gap-2">
        <button
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition active:translate-y-px ${
            alreadySaved ? "border-gold/50 bg-gold/10 text-gold" : "btn-ghost"
          }`}
          onClick={() => saveOutfitFromLook(look)}
          type="button"
        >
          <Bookmark size={13} />
          {alreadySaved ? "Saved ✓" : "Save look"}
        </button>
        <button
          className="btn-lav inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-50"
          disabled={isGenerating3D}
          onClick={() => void generate3DModel(look)}
          type="button"
        >
          <Box size={13} />
          Render in 3D
        </button>
        <button
          className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
          onClick={() => downloadAsset(look.imageUrl, `${look.id}.png`)}
          type="button"
        >
          <Download size={13} />
          Download
        </button>
        <button
          className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
          onClick={() =>
            void shareAsset({ id: look.id, kind: "2d", imageUrl: look.imageUrl })
          }
          type="button"
        >
          <Share2 size={13} />
          Share
        </button>
      </div>
    );
  }

  /** The main generate CTA + helper note + status line. */
  function renderGenerateCTA() {
    return (
      <div>
        <motion.button
          whileTap={{ scale: 0.985 }}
          className="btn-gold button-sheen glow-gold flex w-full items-center justify-center gap-2 rounded-2xl px-5 py-4 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60"
          disabled={isGenerating}
          onClick={() => void generateTryOn()}
          type="button"
        >
          <WandSparkles size={16} />
          {isGenerating
            ? "Tailoring your fitting..."
            : activePage === "product"
              ? "Generate product shot"
              : "Generate fitting"}
        </motion.button>
        <p className="font-hud mt-2 text-center text-[8px] leading-relaxed text-bone/35">
          FASHN blends up to 2 garment references — extra items become style guidance
        </p>
        {generationMessage && (
          <motion.p
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            className="well mt-2 p-3 text-xs font-medium text-bone/70"
          >
            {generationMessage}
          </motion.p>
        )}
      </div>
    );
  }

  /** Mini closet picker — used inside the wardrobe drawer and the Ghost studio. */
  function renderClosetMini(options?: {
    framed?: boolean;
    onSelect?: (item: OutfitItem) => void;
  }) {
    const strip = visibleClosetItems
      .filter(
        (item) => closetStripFilter === "All" || item.category === closetStripFilter
      )
      .slice(0, 9);
    const selectItem =
      options?.onSelect ||
      ((item: OutfitItem) => {
        const slotItem = outfit[item.category];
        if (slotItem?.id === item.id) {
          clearOutfitCategory(item.category as ClothingCategory);
        } else {
          applyClosetItem(item);
        }
      });
    const inner = (
      <>
        <div className="flex items-center justify-between gap-2">
          <p className="font-hud text-[9px] text-bone/50">From your closet</p>
          <button
            className="font-hud inline-flex items-center gap-1 text-[8px] text-gold hover:underline"
            onClick={() => setActivePage("closet")}
            type="button"
          >
            Open closet
            <ArrowUpRight size={10} />
          </button>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1">
          {(["All", ...clothingCategories] as ClosetPageFilter[]).map((filter) => (
            <button
              key={filter}
              className={`font-hud rounded-full px-2.5 py-1 text-[8px] transition active:translate-y-px ${
                closetStripFilter === filter
                  ? "bg-gold text-ink"
                  : "border border-[var(--line)] bg-ink-3 text-bone/50 hover:text-bone"
              }`}
              onClick={() => setClosetStripFilter(filter)}
              type="button"
            >
              {filter}
            </button>
          ))}
        </div>
        {strip.length ? (
          <div className="mt-3 grid grid-cols-3 gap-2">
            {strip.map((item, index) => {
              const isSelected = options?.onSelect
                ? ghostItem?.id === item.id
                : outfit[item.category]?.id === item.id;
              return (
                <motion.button
                  key={item.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: Math.min(index * 0.03, 0.2) }}
                  whileTap={{ scale: 0.96 }}
                  className={`relative overflow-hidden rounded-lg border transition ${
                    isSelected
                      ? "border-gold ring-1 ring-gold"
                      : "border-[var(--line)] hover:border-[var(--line-strong)]"
                  }`}
                  onClick={() => selectItem(item)}
                  type="button"
                  aria-label={`${isSelected ? "Remove" : "Select"} ${item.name}`}
                  title={`${item.name} · ${item.category}`}
                >
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    className="aspect-square w-full object-cover"
                  />
                  {isSelected && (
                    <span className="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full bg-gold text-[9px] font-bold text-ink">
                      ✓
                    </span>
                  )}
                </motion.button>
              );
            })}
          </div>
        ) : (
          <p className="mt-3 text-[11px] font-medium leading-4 text-bone/35">
            {isGuest
              ? "Build your first digital wardrobe — guest pieces stay on this device."
              : "Build your first digital wardrobe — upload a garment to begin."}
          </p>
        )}
      </>
    );
    if (options?.framed) {
      return <div className="panel p-4 sm:p-5">{inner}</div>;
    }
    return inner;
  }

  /** LEFT PANE — the wardrobe drawer: garment bays, closet, today's look. */
  function renderWardrobeDrawer() {
    return (
      <div className="panel overflow-hidden">
        <div className="border-b border-[var(--line)] px-4 py-4 sm:px-5">
          <p className="font-hud text-[9px] text-gold">Wardrobe</p>
          <h2 className="font-display mt-1 text-xl italic tracking-tight text-bone">
            Add garments to begin
          </h2>
        </div>

        <div className="space-y-2 px-4 py-4 sm:px-5">
          {clothingCategories.map((category) => {
            const item = outfit[category];
            const uploadCount = getCategoryUploadCount(planUser, category);
            return (
              <div
                key={category}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOverCategory(category);
                }}
                onDragLeave={() =>
                  setDragOverCategory((current) =>
                    current === category ? null : current
                  )
                }
                onDrop={(event) => {
                  event.preventDefault();
                  setDragOverCategory(null);
                  void handleClothingUpload(event.dataTransfer.files, category);
                }}
                className={`hanger-slot ${item ? "filled" : ""} ${
                  dragOverCategory === category ? "dropzone-active" : ""
                } flex items-center gap-2.5 p-2.5`}
              >
                {item ? (
                  <motion.img
                    key={item.id}
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.22 }}
                    src={item.imageUrl}
                    alt={item.name}
                    className="h-11 w-11 flex-none rounded-lg object-cover"
                  />
                ) : (
                  <span className="grid h-11 w-11 flex-none place-items-center rounded-lg border border-dashed border-[var(--line)] text-bone/25">
                    <Plus size={13} />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-bone">{category}</p>
                  <p className="font-hud mt-0.5 truncate text-[8px] normal-case tracking-normal text-bone/40">
                    {item
                      ? item.name
                      : !userIsPaid
                        ? `${uploadCount}/${freeUploadLimitPerCategory} free today`
                        : "Empty"}
                  </p>
                </div>
                <label
                  aria-label={`Upload ${category.toLowerCase()}`}
                  className="btn-ghost grid h-9 w-9 flex-none cursor-pointer place-items-center rounded-lg"
                >
                  <UploadCloud size={13} />
                  <input
                    accept="image/*"
                    className="sr-only"
                    type="file"
                    onChange={(event) => {
                      void handleClothingUpload(event.currentTarget.files, category);
                      event.currentTarget.value = "";
                    }}
                  />
                </label>
                {item && (
                  <button
                    aria-label={`Clear ${category.toLowerCase()}`}
                    className="btn-ghost grid h-9 w-9 flex-none place-items-center rounded-lg text-bone/60"
                    onClick={() => clearOutfitCategory(category)}
                    type="button"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="border-t border-[var(--line)] px-4 py-4 sm:px-5">
          {renderClosetMini()}
        </div>

        <div className="border-t border-[var(--line)] px-4 py-4 sm:px-5">
          <div className="flex items-center justify-between gap-2">
            <p className="font-hud text-[9px] text-bone/50">Today&apos;s look</p>
            <span className="font-hud text-[8px] text-bone/35">
              {currentOutfitItems.length} piece{currentOutfitItems.length === 1 ? "" : "s"}
            </span>
          </div>
          {currentOutfitItems.length ? (
            <div className="mt-2.5 space-y-1.5">
              {currentOutfitItems.map((item) => (
                <motion.div
                  key={item.id}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.2 }}
                  className="well flex items-center gap-2 p-2"
                >
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    className="h-9 w-9 rounded-md object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-bold text-bone">{item.name}</p>
                    <p className="font-hud text-[7px] text-bone/40">{item.category}</p>
                  </div>
                  <button
                    aria-label={`Remove ${item.category.toLowerCase()} from look`}
                    className="btn-ghost grid h-7 w-7 flex-none place-items-center rounded-md text-bone/55"
                    onClick={() => clearOutfitCategory(item.category as ClothingCategory)}
                    type="button"
                  >
                    <Trash2 size={11} />
                  </button>
                </motion.div>
              ))}
            </div>
          ) : (
            <p className="mt-2.5 text-[11px] font-medium leading-4 text-bone/35">
              Nothing on the rail yet — add garments above.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] px-4 py-4 sm:px-5">
          <UsageBadge
            label="Fittings"
            value={planTier === "pro" ? "Unlimited" : `${used2D}/${limit2D} today`}
            accent
          />
          <UsageBadge
            label="3D renders"
            value={
              planTier === "pro"
                ? `${used3DDaily}/${limit3DDaily} today`
                : `${used3DWeekly}/${limit3DWeekly} weekly`
            }
          />
        </div>
      </div>
    );
  }

  /** Filmstrip of generated fittings under the canvas. */
  function renderFittingsGallery() {
    if (!renderableLooks.length && !isGenerating) return null;
    return (
      <div className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-hud text-[9px] text-bone/50">
            Generated fittings
            <span className="ml-2 text-bone/30">{renderableLooks.length}</span>
          </p>
          {generatedImageUrl && (
            <button
              className="font-hud inline-flex items-center gap-1 text-[8px] text-gold hover:underline"
              onClick={() => downloadAsset(generatedImageUrl, "wardrobe-ai-look.png")}
              type="button"
            >
              <Download size={10} />
              Download latest
            </button>
          )}
        </div>
        <div className="studio-tabs mt-3 flex snap-x gap-3 overflow-x-auto pb-2">
          {isGenerating && (
            <div className="w-[148px] shrink-0 snap-start">
              <div className="shimmer relative aspect-[3/4] overflow-hidden rounded-xl border border-[var(--line)]">
                <div className="scanline" />
                <div className="absolute inset-0 grid place-items-center px-3 text-center">
                  <p className="font-hud text-[8px] text-lav">Tailoring…</p>
                </div>
              </div>
            </div>
          )}
          {visibleLooks.map((look, lookIndex) => (
            <motion.div
              key={look.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: Math.min(lookIndex * 0.04, 0.28) }}
              className="w-[148px] shrink-0 snap-start"
            >
              <button
                className="editorial-card block w-full overflow-hidden rounded-xl border border-[var(--line)] bg-black"
                onClick={() => openLookPreview(look)}
                type="button"
                aria-label="View fitting larger"
                title={formatCategorySupport(look.categorySupport) || undefined}
              >
                <img
                  src={look.imageUrl}
                  alt="Generated fitting"
                  className="editorial-img aspect-[3/4] w-full object-cover"
                  onError={() =>
                    setBrokenLookIds((prev) => {
                      const next = new Set(prev);
                      next.add(look.id);
                      return next;
                    })
                  }
                />
              </button>
              <div className="mt-1.5 flex items-center justify-between gap-0.5">
                <button
                  aria-label="View fitting"
                  className="btn-ghost grid h-7 flex-1 place-items-center rounded-md"
                  onClick={() => openLookPreview(look)}
                  type="button"
                >
                  <Eye size={11} />
                </button>
                <button
                  aria-label="Download fitting"
                  className="btn-ghost grid h-7 flex-1 place-items-center rounded-md"
                  onClick={() => downloadAsset(look.imageUrl, `${look.id}.png`)}
                  type="button"
                >
                  <Download size={11} />
                </button>
                <button
                  aria-label="Share fitting"
                  className="btn-ghost grid h-7 flex-1 place-items-center rounded-md"
                  onClick={() =>
                    void shareAsset({ id: look.id, kind: "2d", imageUrl: look.imageUrl })
                  }
                  type="button"
                >
                  <Share2 size={11} />
                </button>
                <button
                  aria-label={savedOutfitForLook(look.id) ? "Look saved" : "Save look"}
                  className={`grid h-7 flex-1 place-items-center rounded-md border transition active:translate-y-px ${
                    savedOutfitForLook(look.id)
                      ? "border-gold/50 bg-gold/10 text-gold"
                      : "btn-ghost"
                  }`}
                  onClick={() => saveOutfitFromLook(look)}
                  type="button"
                >
                  <Bookmark size={11} />
                </button>
                <button
                  aria-label="Render in 3D"
                  className="btn-ghost grid h-7 flex-1 place-items-center rounded-md text-lav disabled:opacity-40"
                  disabled={isGenerating3D}
                  onClick={() => void generate3DModel(look)}
                  type="button"
                >
                  <Box size={11} />
                </button>
              </div>
              <p className="font-hud mt-1 text-[7px] text-bone/30">
                {new Date(look.createdAt).toLocaleDateString()}
              </p>
            </motion.div>
          ))}
        </div>
        <GalleryExpandControls
          label="fittings"
          total={renderableLooks.length}
          visibleCount={visibleLooks.length}
          onShowMore={() =>
            setVisible2DCount((current) => current + GALLERY_SHOW_MORE_BATCH)
          }
          onShowLess={() => setVisible2DCount(GALLERY_INITIAL_VISIBLE)}
        />
      </div>
    );
  }

  /** CENTER PANE — the virtual fitting room: dominant canvas + generate dock. */
  function renderFittingCanvas() {
    const latestLook = renderableLooks[0];
    const latestSupport = latestLook
      ? formatCategorySupport(latestLook.categorySupport)
      : "";
    return (
      <div className="space-y-4">
        <div className="canvas-frame overflow-hidden">
          <div className="relative mx-auto aspect-[3/4] w-full max-w-[540px]">
            {isGenerating ? (
              <div className="absolute inset-0">
                <div className="shimmer absolute inset-0 opacity-90" />
                <div className="scanline" />
                <div className="canvas-floor" aria-hidden />
                <div className="absolute inset-0 grid place-items-center px-6 text-center">
                  <div>
                    <p className="font-hud text-[9px] text-lav">FASHN · In progress</p>
                    <p className="font-display mt-2 text-2xl italic text-bone">
                      Tailoring your fitting
                    </p>
                    <p className="mt-2 text-xs font-medium text-bone/45">
                      Draping garments on your model…
                    </p>
                  </div>
                </div>
              </div>
            ) : latestLook ? (
              <>
                <button
                  className="absolute inset-0 block"
                  onClick={() => openLookPreview(latestLook)}
                  type="button"
                  aria-label="View fitting larger"
                >
                  <motion.img
                    key={latestLook.id}
                    initial={{ opacity: 0, scale: 0.985 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.5, ease: "easeOut" }}
                    src={latestLook.imageUrl}
                    alt="Latest generated fitting"
                    className="h-full w-full object-cover"
                    onError={() =>
                      setBrokenLookIds((prev) => {
                        const next = new Set(prev);
                        next.add(latestLook.id);
                        return next;
                      })
                    }
                  />
                </button>
                <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/50 to-transparent" />
                <div className="pointer-events-none absolute left-3 top-3">
                  <p className="font-hud rounded-full bg-ink/70 px-2.5 py-1 text-[8px] text-gold backdrop-blur">
                    Latest fitting · {new Date(latestLook.createdAt).toLocaleDateString()}
                  </p>
                  {latestSupport ? (
                    <p className="font-hud mt-1 w-fit rounded-full bg-ink/70 px-2.5 py-1 text-[7px] normal-case tracking-wide text-bone/60 backdrop-blur">
                      {latestSupport}
                    </p>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <div className="canvas-floor" aria-hidden />
                <PremiumEmptyState
                  className="h-full"
                  icon={<Sparkles size={22} />}
                  eyebrow="Virtual Fitting Room"
                  title="Your fitting room awaits."
                  sub="Add garments from the wardrobe, choose your model, and your generated fitting appears here."
                />
              </>
            )}
          </div>
          <div className="border-t border-[var(--line)] p-4 sm:px-6">
            {renderGenerateCTA()}
          </div>
        </div>

        {renderFittingsGallery()}
        {renderSavedOutfitsSection()}
      </div>
    );
  }

  /** RIGHT PANE — the styling inspector. */
  function renderInspector() {
    const latestLook = renderableLooks[0];
    const allModels = [...defaultAIModels, ...aiModels];
    const activeModel = allModels.find((model) => model.id === activeAIModelId);
    return (
      <div className="space-y-4">
        <div className="panel overflow-hidden">
          <InspectorSection
            title="Choose your model"
            hint={
              activeModel
                ? `${activeModel.name} — ${activeModel.tag}`
                : "Using your saved profile details."
            }
            action={
              <button
                className="font-hud inline-flex items-center gap-1 text-[8px] text-gold hover:underline"
                onClick={() => setActivePage("models")}
                type="button"
              >
                Casting
                <ArrowUpRight size={10} />
              </button>
            }
          >
            {renderModelChips()}
          </InspectorSection>

          <InspectorSection
            title="Model details"
            hint="Optional — only filled fields reach the prompt."
            action={
              <button
                className="font-hud text-[8px] text-bone/50 hover:text-bone"
                onClick={() => setShowModelPreferences((current) => !current)}
                type="button"
              >
                {showModelPreferences ? "Hide" : "Edit"}
              </button>
            }
          >
            <AnimatePresence initial={false}>
              {showModelPreferences && (
                <motion.div
                  key="inspector-model-details"
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                >
                  {renderModelDetails()}
                </motion.div>
              )}
            </AnimatePresence>
          </InspectorSection>

          <InspectorSection title="Style notes" hint="Fit, color, mood — optional.">
            {renderStyleNotes()}
          </InspectorSection>

          <InspectorSection
            title="References"
            hint="FASHN uses up to 2 garment images directly."
          >
            {renderDirectRefs()}
          </InspectorSection>

          {latestLook && (
            <InspectorSection title="Latest fitting">
              {renderExportActions(latestLook)}
            </InspectorSection>
          )}
        </div>

        <PlanUsageCard
          page="2d"
          plan={planTier}
          headlineStat={
            planTier === "pro"
              ? "Unlimited fittings"
              : `${used2D} / ${limit2D} fittings today`
          }
          supportLine={
            planTier === "pro"
              ? "Pro plan active"
              : `${remaining2D} free fitting${remaining2D === 1 ? "" : "s"} remaining`
          }
          note={
            planTier === "pro"
              ? "Your plan stays active until you cancel."
              : undefined
          }
          ctaLabel="Upgrade for unlimited fittings"
          onUpgrade={() => openUpgradeModal("2d_daily_limit")}
          onManagePlan={openSettings}
        />
      </div>
    );
  }

  /** Premium Saved Outfits section, rendered inside the Try-On and Product
      studios. Guests see the create-account state, free registered users a
      polished locked state, premium users their saved compositions. */
  function renderSavedOutfitsSection() {
    const visibleSaved = savedOutfits.slice(0, visibleSavedOutfitCount);
    return (
      <div className="panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-hud flex items-center gap-2 text-[10px] text-bone/50">
              Saved looks
              <span className="font-hud rounded-full bg-gold px-2 py-0.5 text-[9px] text-ink">
                Premium
              </span>
            </p>
            <h2 className="font-display mt-1.5 text-2xl italic tracking-tight text-bone">
              Looks worth keeping
            </h2>
          </div>
          {userIsPaid && savedOutfits.length > 0 && (
            <p className="max-w-[260px] text-xs font-medium text-bone/45">
              Outfits keep their items, model, and notes — even after previews expire.
            </p>
          )}
        </div>

        {isGuest ? (
          <div className="well mt-4 border-dashed p-6 text-center">
            <Bookmark className="mx-auto text-gold" size={22} />
            <p className="mt-2 text-sm font-bold text-bone">
              Create an account to save outfits.
            </p>
            <button
              className="btn-bone mt-3 rounded-xl px-4 py-2.5 text-sm font-bold"
              onClick={() => {
                setAuthInitialMode("register");
                setShowProfile(true);
              }}
              type="button"
            >
              Create free account
            </button>
          </div>
        ) : !userIsPaid ? (
          <div className="relative mt-4 overflow-hidden rounded-2xl border border-gold/25 bg-gradient-to-br from-gold/10 via-transparent to-transparent p-6 text-center">
            <Lock className="mx-auto text-gold" size={22} />
            <p className="mt-2 text-sm font-bold text-bone">
              Saved looks are a Premium feature.
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm font-medium leading-6 text-bone/55">
              Save generated looks with the exact closet items, model settings, and style
              notes used to create them.
            </p>
            <button
              className="btn-gold button-sheen mt-4 rounded-xl px-5 py-2.5 text-sm font-bold"
              onClick={() => openUpgradeModal("saved_outfits")}
              type="button"
            >
              Upgrade to Premium
            </button>
          </div>
        ) : savedOutfits.length === 0 ? (
          <div className="well mt-4 border-dashed p-6 text-center">
            <Bookmark className="mx-auto text-gold" size={22} />
            <p className="mt-2 text-sm font-bold text-bone">Nothing saved yet.</p>
            <p className="mx-auto mt-1 max-w-md text-sm font-medium leading-6 text-bone/50">
              Generate a fitting, then tap “Save look” to keep its garments, model, and
              style notes together.
            </p>
          </div>
        ) : (
          <>
            <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visibleSaved.map((saved, index) => {
                const previewOk =
                  isRenderableImageUrl(saved.previewImageUrl) &&
                  !brokenSavedPreviewIds.has(saved.id);
                return (
                  <Reveal key={saved.id} index={index}>
                    <article className="editorial-card overflow-hidden rounded-2xl border border-[var(--line)] bg-ink-3">
                      <div className="overflow-hidden bg-ink">
                        {previewOk ? (
                          <img
                            src={saved.previewImageUrl}
                            alt={saved.name}
                            className="editorial-img aspect-[4/5] w-full object-cover"
                            onError={() =>
                              setBrokenSavedPreviewIds((prev) => {
                                const next = new Set(prev);
                                next.add(saved.id);
                                return next;
                              })
                            }
                          />
                        ) : (
                          <div className="grid aspect-[4/5] w-full place-items-center px-4 text-center">
                            <div>
                              <Bookmark className="mx-auto text-gold" size={22} />
                              <p className="mt-2 text-sm font-bold text-bone">
                                Preview expired
                              </p>
                              <p className="mt-1 text-xs font-medium text-bone/50">
                                Outfit items are still saved — use it to regenerate.
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="space-y-3 p-4">
                        <div>
                          <p className="text-sm font-bold text-bone">{saved.name}</p>
                          <p className="font-hud mt-0.5 text-[9px] text-bone/40">
                            {saved.modelName || "Profile defaults"} ·{" "}
                            {new Date(saved.createdAt).toLocaleDateString()}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {saved.items.length ? (
                              saved.items.map((ref) => (
                                <span
                                  key={ref.id}
                                  className="font-hud rounded-full border border-[var(--line)] bg-ink-4 px-2.5 py-1 text-[9px] text-bone/60"
                                >
                                  {ref.category}
                                </span>
                              ))
                            ) : (
                              <span className="text-[11px] font-medium text-bone/35">
                                No closet items recorded
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          className="btn-bone w-full rounded-xl px-4 py-2.5 text-sm font-bold"
                          onClick={() => applySavedOutfit(saved)}
                          type="button"
                        >
                          Wear this look
                        </button>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            className="btn-ghost inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-40"
                            disabled={!previewOk}
                            onClick={() => openLookPreview(savedOutfitToLook(saved))}
                            type="button"
                          >
                            <Eye size={14} />
                            View fitting
                          </button>
                          <button
                            className="btn-ghost inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-40"
                            disabled={!previewOk}
                            onClick={() =>
                              void shareAsset({
                                id: saved.source2DResultId || saved.id,
                                kind: "2d",
                                imageUrl: saved.previewImageUrl,
                              })
                            }
                            type="button"
                          >
                            <Share2 size={14} />
                            Share
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            className="btn-ghost inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-40"
                            disabled={!previewOk || isGenerating3D}
                            onClick={() => void generate3DModel(savedOutfitToLook(saved))}
                            type="button"
                          >
                            <Box size={14} />
                            Generate 3D
                          </button>
                          <button
                            className="btn-ghost inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-danger"
                            onClick={() => deleteSavedOutfit(saved.id)}
                            type="button"
                          >
                            <Trash2 size={14} />
                            Remove
                          </button>
                        </div>
                      </div>
                    </article>
                  </Reveal>
                );
              })}
            </div>
            <GalleryExpandControls
              label="saved outfits"
              total={savedOutfits.length}
              visibleCount={visibleSaved.length}
              onShowMore={() =>
                setVisibleSavedOutfitCount((current) => current + GALLERY_SHOW_MORE_BATCH)
              }
              onShowLess={() => setVisibleSavedOutfitCount(GALLERY_INITIAL_VISIBLE)}
            />
          </>
        )}
      </div>
    );
  }

  function renderStatusBadge(status: ThreeDJob["status"]) {
    return <StatusChip status={status} />;
  }

  const planLabel = isPremium ? "Pro" : "Free";
  const currentOutfitItems = Object.values(outfit);
  const active3DModelUrl = selected3DJob?.modelUrl || "";

  return (
    <main className="relative min-h-screen bg-ink text-bone">
      {/* Studio atmosphere: key light + vignette behind everything, film grain
          above everything. Both are pointer-events-none and purely visual. */}
      <div className="atelier-stagelight" aria-hidden />
      <div className="atelier-grain" aria-hidden />
      <CenterToast toast={toast} onDismiss={hideToast} />
      {imagePreview && (
        <ImagePreviewModal
          isOpen
          imageUrl={imagePreview.imageUrl}
          eyebrow={imagePreview.eyebrow}
          title={imagePreview.title}
          subtitle={imagePreview.subtitle}
          onClose={() => setImagePreview(null)}
          onDownload={() =>
            downloadAsset(
              imagePreview.imageUrl,
              `${imagePreview.shareId || "wardrobe-ai-look"}.png`
            )
          }
          onShare={() =>
            void shareAsset({
              id: imagePreview.shareId,
              kind: "2d",
              imageUrl: imagePreview.imageUrl,
            })
          }
          onSaveOutfit={
            imagePreview.look
              ? () => {
                  const sourceLook = imagePreview.look;
                  if (!sourceLook) return;
                  // Close first so the upgrade modal / account gate that the
                  // save may open is immediately visible underneath.
                  if (!userIsPaid || isGuest) setImagePreview(null);
                  saveOutfitFromLook(sourceLook);
                }
              : undefined
          }
          saveOutfitLabel={
            imagePreview.look && savedOutfitForLook(imagePreview.look.id)
              ? "Saved ✓"
              : "Save look"
          }
          onGenerate3D={
            imagePreview.look
              ? () => {
                  const sourceLook = imagePreview.look;
                  // Close the lightbox first so the guest gate / 3D studio it
                  // hands off to is immediately visible underneath.
                  setImagePreview(null);
                  void generate3DModel(sourceLook);
                }
              : undefined
          }
          generate3DBusy={isGenerating3D}
        />
      )}
      <AnimatePresence>
        {showProfile && (
          <ProfileModal
            key="profile-modal"
            authUser={authUser}
            onEmailAuth={signInOrRegisterWithEmail}
            onForgotPassword={sendPasswordReset}
            onGuestEnter={enterAsGuest}
            onGoogleSignIn={signInWithGoogle}
            onSignOut={signOut}
            profile={profile}
            setProfile={setProfile}
            onClose={saveProfile}
            initialMode={authInitialMode}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {upgradeReason && (
          <SubscriptionModal
            key="upgrade-modal"
            onClose={closeUpgradeModal}
            onStartMonthly={handleStartMonthlySubscription}
            onStartWeekly={handleStartWeeklySubscription}
            reason={upgradeReason}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showWelcomeOffer && !isPremium && (
          <ModalShell
            key="welcome-offer"
            ariaLabel="Welcome to Wardrobe AI"
            zIndexClassName="z-[55]"
            panelClassName="paper-panel w-full max-w-lg rounded-2xl p-6 sm:p-8"
          >
            <p className="font-hud text-[10px] text-[#16141a]/55">Wardrobe—AI</p>
            <h2 className="font-display mt-3 text-3xl italic leading-[1.02] tracking-tight sm:text-4xl">
              {welcomeName
                ? `Welcome, ${welcomeName} — your account is ready.`
                : "Welcome to Wardrobe AI"}
            </h2>
            <p className="mt-3 text-sm font-medium leading-6 text-[#16141a]/65">
              Your account is ready. You can now save outfits, build your virtual closet, and keep
              your generated looks.
            </p>
            <div className="mt-4 rounded-xl border border-[#16141a]/14 bg-white/70 p-4">
              <p className="text-sm font-bold text-[#16141a]">Want more from your wardrobe?</p>
              <p className="mt-1 text-sm font-medium leading-6 text-[#16141a]/60">
                Upgrade to Premium to unlock more generations, unlimited closet storage, faster
                outfit creation, and 3D model tools.
              </p>
            </div>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => {
                  markWelcomeOfferSeen(authUser);
                  setShowWelcomeOffer(false);
                  openUpgradeModal("wardrobe_history");
                }}
                className="btn-ink button-sheen flex-1 rounded-xl px-4 py-3 text-sm font-bold"
              >
                Explore Premium
              </button>
              <button
                type="button"
                onClick={() => {
                  markWelcomeOfferSeen(authUser);
                  setShowWelcomeOffer(false);
                }}
                className="flex-1 rounded-xl border border-[#16141a]/18 bg-white/70 px-4 py-3 text-sm font-bold text-[#16141a] transition hover:bg-white active:translate-y-px"
              >
                Start creating
              </button>
            </div>
          </ModalShell>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showGuest3DGate && (
          <ModalShell
            key="guest-3d-gate"
            ariaLabel="Create an account to generate 3D models"
            zIndexClassName="z-[55]"
            panelClassName="paper-panel w-full max-w-md rounded-2xl p-6 sm:p-8"
          >
            <div className="grid h-11 w-11 place-items-center rounded-full bg-[#16141a] text-paper">
              <Box className="h-5 w-5" />
            </div>
            <h2 className="font-display mt-4 text-3xl italic leading-[1.02] tracking-tight">
              Create an account to generate 3D models
            </h2>
            <p className="mt-3 text-sm font-medium leading-6 text-[#16141a]/65">
              3D model generation is available for registered users. Sign up to save your outfits,
              generate 3D models, and build your virtual wardrobe.
            </p>
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowGuest3DGate(false);
                  setAuthInitialMode("register");
                  setShowProfile(true);
                }}
                className="btn-ink button-sheen w-full rounded-xl px-4 py-3 text-sm font-bold"
              >
                Create free account
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowGuest3DGate(false);
                  setAuthInitialMode("signin");
                  setShowProfile(true);
                }}
                className="w-full rounded-xl border border-[#16141a]/18 bg-white/70 px-4 py-3 text-sm font-bold text-[#16141a] transition hover:bg-white active:translate-y-px"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => setShowGuest3DGate(false)}
                className="w-full rounded-xl px-4 py-2 text-xs font-bold text-[#16141a]/55 underline-offset-4 hover:underline"
              >
                Maybe later
              </button>
            </div>
          </ModalShell>
        )}
      </AnimatePresence>
      {notifications.length > 0 && (
        <div className="fixed right-4 top-4 z-[60] w-[min(92vw,360px)] space-y-2">
          {notifications.slice(0, 3).map((notification) => (
            <motion.div
              key={notification.id}
              initial={{ opacity: 0, x: 24 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 32 }}
              className="rounded-2xl border border-[var(--line-strong)] bg-ink-3/95 p-4 shadow-[var(--shadow-modal)] backdrop-blur-md"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-hud text-[10px] text-gold">Wardrobe—AI</p>
                  <p className="mt-1 text-sm font-bold text-bone">
                    {notification.text}
                  </p>
                </div>
                <button
                  className="btn-ghost rounded-lg px-2 py-1 text-xs font-bold text-bone/60"
                  onClick={() =>
                    setNotifications((current) =>
                      current.filter((item) => item.id !== notification.id)
                    )
                  }
                  type="button"
                >
                  Close
                </button>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      <div className="relative z-10 flex min-h-screen flex-col">
        <header className="glass-bar sticky top-0 z-30">
          <div className="mx-auto flex w-full max-w-[1600px] items-center justify-between gap-3 px-3 pb-2.5 pt-[max(0.6rem,env(safe-area-inset-top))] sm:px-5">
            <button
              className="flex items-baseline gap-2 text-left"
              onClick={() => setActivePage("tryon")}
              type="button"
            >
              <span className="font-display text-[22px] italic leading-none tracking-tight text-bone sm:text-[26px]">
                Wardrobe
              </span>
              <span className="font-hud text-[9px] text-gold">—AI</span>
            </button>

            <div className="hidden min-w-0 text-center md:block">
              <p className="font-hud text-[8px] text-lav">
                {MODE_META[activePage].eyebrow}
              </p>
              <p className="font-display truncate text-base italic leading-tight text-bone/90">
                {MODE_META[activePage].title}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {isGuest ? (
                <button
                  className="btn-gold rounded-full px-3.5 py-2 text-xs font-bold"
                  onClick={() => setShowProfile(true)}
                  type="button"
                >
                  Create account
                </button>
              ) : (
                <span className="font-hud hidden rounded-full border border-gold/30 bg-gold/10 px-3 py-1.5 text-[9px] normal-case tracking-normal text-gold lg:inline">
                  {welcomeGreeting(welcomeName)}
                </span>
              )}
              <button
                className="btn-ghost hidden max-w-[190px] truncate rounded-full px-3.5 py-2 text-xs font-bold sm:block"
                onClick={() => setShowProfile(true)}
                type="button"
              >
                {accountEmail}
              </button>
              <span className="hidden sm:block">
                <ThemeToggle />
              </span>
              <button
                aria-label="Settings"
                className={`grid h-9 w-9 place-items-center rounded-full border transition active:translate-y-px ${
                  activePage === "settings"
                    ? "border-bone bg-bone text-ink"
                    : "border-[var(--line)] bg-ink-3 text-bone/70 hover:border-[var(--line-strong)] hover:text-bone"
                }`}
                onClick={() => setActivePage("settings")}
                type="button"
              >
                <Settings size={15} />
              </button>
              {authUser ? (
                <button
                  className="btn-bone grid h-9 w-9 place-items-center rounded-full"
                  onClick={signOut}
                  type="button"
                  aria-label="Sign out"
                >
                  <LogOut size={14} />
                </button>
              ) : (
                <button
                  className="btn-bone grid h-9 w-9 place-items-center rounded-full"
                  onClick={() => setShowProfile(true)}
                  type="button"
                  aria-label="Sign in"
                >
                  <LogIn size={14} />
                </button>
              )}
            </div>
          </div>
        </header>

        {isGuest && activePage !== "settings" && (
          <div className="mx-auto w-full max-w-[1600px] px-3 pt-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/30 bg-warn/[0.06] px-4 py-3 text-sm font-medium text-warn">
              <span>
                {activePage === "closet" &&
                  "Guest uploads are temporary and won’t be saved. Create an account to build your permanent closet."}
                {FASHN_STUDIO_PAGES.includes(activePage) &&
                  "Guest previews are not saved. Create an account to save your generated outfits."}
                {activePage === "studio3d" && "Create an account to generate 3D models."}
                {activePage === "ghost" &&
                  "Guest sessions are temporary. Create an account to keep your products and outputs."}
                {activePage === "models" &&
                  "Create an account to save custom AI models to your profile."}
              </span>
              <button
                onClick={() => setShowProfile(true)}
                type="button"
                className="btn-bone rounded-full px-3.5 py-1.5 text-xs font-bold"
              >
                Create account
              </button>
            </div>
          </div>
        )}

        <div className="mx-auto flex w-full max-w-[1600px] flex-1 items-start gap-4 px-3 pb-28 pt-4 sm:px-5 lg:pb-10">
        <ModeRail
          variant="desktop"
          modes={STUDIO_MODES}
          active={activePage}
          onSelect={(id) => {
            setActivePage(id);
            if (id === "studio3d") setUnread3DCount(0);
          }}
          badges={{ studio3d: unread3DCount }}
        />
        <div className="min-w-0 flex-1">
        <AnimatePresence mode="wait" initial={false}>
        <AnimatedPage key={activePage} className="flex flex-col">

        {FASHN_STUDIO_PAGES.includes(activePage) && (
          <section className="flex-1">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-hud text-[9px] text-gold">
                  {MODE_META[activePage].eyebrow}
                </p>
                <h1 className="font-display mt-1.5 text-3xl italic leading-none tracking-tight text-bone sm:text-4xl">
                  {MODE_META[activePage].title}
                </h1>
              </div>
              <span className="font-hud rounded-full border border-[var(--line)] bg-ink-3 px-3 py-1.5 text-[9px] text-bone/60">
                {planLabel} · {isPremium ? "Unlimited fittings" : `${remaining2D} left today`}
              </span>
            </div>

            {/* Desktop: wardrobe drawer / fitting room / styling inspector */}
            <WorkspaceShell
              wardrobe={renderWardrobeDrawer()}
              stage={renderFittingCanvas()}
              inspector={renderInspector()}
            />

            {/* Mobile: guided fitting flow */}
            <div className="lg:hidden">
              <StepBar
                steps={["Model", "Garments", "Style", "Fitting"]}
                active={fittingStep}
                onSelect={setFittingStep}
              />
              <div className="mt-4">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={fittingStep}
                    initial={{ opacity: 0, x: 26 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -26 }}
                    transition={{ duration: 0.22, ease: "easeOut" }}
                  >
                    {fittingStep === 0 && (
                      <div className="space-y-4">
                        <div className="panel p-4">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-hud text-[9px] text-bone/50">
                              Choose your model
                            </p>
                            <button
                              className="font-hud inline-flex items-center gap-1 text-[8px] text-gold"
                              onClick={() => setActivePage("models")}
                              type="button"
                            >
                              Casting
                              <ArrowUpRight size={10} />
                            </button>
                          </div>
                          <div className="mt-3">{renderModelChips()}</div>
                        </div>
                        <div className="panel p-4">
                          <p className="font-hud text-[9px] text-bone/50">
                            Model details — optional
                          </p>
                          <div className="mt-3">{renderModelDetails()}</div>
                        </div>
                        <button
                          className="btn-bone w-full rounded-2xl px-4 py-3.5 text-sm font-bold"
                          onClick={() => setFittingStep(1)}
                          type="button"
                        >
                          Continue — add garments
                        </button>
                      </div>
                    )}
                    {fittingStep === 1 && (
                      <div className="space-y-4">
                        {renderWardrobeDrawer()}
                        <button
                          className="btn-bone w-full rounded-2xl px-4 py-3.5 text-sm font-bold"
                          onClick={() => setFittingStep(2)}
                          type="button"
                        >
                          Continue — style notes
                        </button>
                      </div>
                    )}
                    {fittingStep === 2 && (
                      <div className="space-y-4">
                        <div className="panel p-4">
                          <p className="font-hud text-[9px] text-bone/50">Style notes</p>
                          <div className="mt-3">{renderStyleNotes()}</div>
                        </div>
                        <div className="panel p-4">
                          <p className="font-hud text-[9px] text-bone/50">References</p>
                          <p className="mt-1 text-[11px] font-medium text-bone/40">
                            FASHN uses up to 2 garment images directly.
                          </p>
                          <div className="mt-3">{renderDirectRefs()}</div>
                        </div>
                        <button
                          className="btn-gold glow-gold w-full rounded-2xl px-4 py-3.5 text-sm font-bold"
                          onClick={() => setFittingStep(3)}
                          type="button"
                        >
                          Continue — the fitting room
                        </button>
                      </div>
                    )}
                    {fittingStep === 3 && renderFittingCanvas()}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </section>
        )}

        {activePage === "ghost" && (
          <section className="flex-1">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="font-hud text-[9px] text-gold">{MODE_META.ghost.eyebrow}</p>
                <h1 className="font-display mt-1.5 text-3xl italic leading-none tracking-tight text-bone sm:text-4xl">
                  {MODE_META.ghost.title}
                </h1>
              </div>
              <span className="font-hud rounded-full border border-[var(--line)] bg-ink-3 px-3 py-1.5 text-[9px] text-bone/60">
                {planLabel} · {isPremium ? "Unlimited shots" : `${remaining2D} left today`}
              </span>
            </div>

            {/* Desktop: sources / product stage / settings */}
            <WorkspaceShell
              wardrobe={renderGhostSources()}
              stage={renderGhostStage()}
              inspector={renderGhostSettings()}
            />

            {/* Mobile: guided ghost wizard */}
            <div className="lg:hidden">
              <StepBar
                steps={["Source", "Style", "Result"]}
                active={ghostStep}
                onSelect={setGhostStep}
              />
              <div className="mt-4">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={ghostStep}
                    initial={{ opacity: 0, x: 26 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -26 }}
                    transition={{ duration: 0.22, ease: "easeOut" }}
                  >
                    {ghostStep === 0 && (
                      <div className="space-y-4">
                        {renderGhostSources()}
                        <button
                          className="btn-bone w-full rounded-2xl px-4 py-3.5 text-sm font-bold"
                          onClick={() => setGhostStep(1)}
                          type="button"
                        >
                          Continue — output style
                        </button>
                      </div>
                    )}
                    {ghostStep === 1 && (
                      <div className="space-y-4">
                        {renderGhostSettings()}
                        <button
                          className="btn-gold glow-gold w-full rounded-2xl px-4 py-3.5 text-sm font-bold"
                          onClick={() => setGhostStep(2)}
                          type="button"
                        >
                          Continue — generate
                        </button>
                      </div>
                    )}
                    {ghostStep === 2 && renderGhostStage()}
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </section>
        )}

        {activePage === "models" && (
          <section className="flex-1 space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="font-hud text-[9px] text-gold">{MODE_META.models.eyebrow}</p>
                <h1 className="font-display mt-1.5 text-3xl italic leading-none tracking-tight text-bone sm:text-4xl">
                  {MODE_META.models.title}
                </h1>
                <p className="mt-2 max-w-xl text-sm font-medium leading-6 text-bone/50">
                  Pick a featured model, or cast your own — every model maps straight
                  into the fitting room and product shots.
                </p>
              </div>
              <button
                className="btn-gold button-sheen inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold"
                onClick={() => setModelDraft(blankModelDraft())}
                type="button"
              >
                <Plus size={14} />
                Create model
              </button>
            </div>

            {/* A — Featured default models */}
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="font-hud text-[9px] text-bone/50">Featured models</p>
                <p className="font-hud text-[8px] text-bone/30">
                  Tap a card to restyle its outfit
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                {defaultAIModels.map((model, index) => {
                  const outfits = model.outfits || [];
                  const outfitIdx =
                    (modelOutfitIndex[model.id] ?? 0) % Math.max(outfits.length, 1);
                  const outfit = outfits[outfitIdx] || "";
                  const pieces = outfit
                    .split("·")
                    .map((piece) => piece.trim())
                    .filter(Boolean);
                  const isActiveModel = activeAIModelId === model.id;
                  const lookTotal = Math.max(
                    model.outfitImages?.length || 0,
                    outfits.length,
                    1
                  );
                  const lookSrc = model.outfitImages?.[outfitIdx];
                  const lookImage =
                    lookSrc && !failedModelImages.has(lookSrc) ? lookSrc : undefined;
                  return (
                    <Reveal key={model.id} index={index}>
                      <article
                        className={`editorial-card flex h-full flex-col overflow-hidden rounded-2xl border bg-ink-3 ${
                          isActiveModel
                            ? "border-gold ring-1 ring-gold"
                            : "border-[var(--line)]"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => cycleModelOutfit(model)}
                          aria-label={`Restyle ${model.name} outfit preview`}
                          title="Tap to cycle outfit preview"
                          className="relative block w-full text-left"
                        >
                          <div className="relative aspect-[3/4] w-full overflow-hidden bg-ink">
                            {lookImage ? (
                              // All looks stay mounted, stacked, and crossfade via
                              // CSS opacity. Mount/unmount transitions (AnimatePresence
                              // mode="wait") wedged on rapid taps, leaving the photo
                              // stuck on a stale look while the counter advanced —
                              // a pure-CSS fade can't desync, and pre-mounting means
                              // every look swaps instantly with no load flash.
                              (model.outfitImages || []).map(
                                (src, lookIndex) =>
                                  !failedModelImages.has(src) && (
                                    <img
                                      key={src}
                                      src={src}
                                      alt={
                                        lookIndex === outfitIdx
                                          ? `${model.name} — look ${lookIndex + 1}`
                                          : ""
                                      }
                                      aria-hidden={lookIndex !== outfitIdx}
                                      className="absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ease-out motion-reduce:transition-none"
                                      style={{
                                        opacity: lookIndex === outfitIdx ? 1 : 0,
                                      }}
                                      onError={() =>
                                        setFailedModelImages((prev) => {
                                          const next = new Set(prev);
                                          next.add(src);
                                          return next;
                                        })
                                      }
                                    />
                                  )
                              )
                            ) : model.previewImageUrl ? (
                              <img
                                src={model.previewImageUrl}
                                alt={model.name}
                                className="editorial-img absolute inset-0 h-full w-full object-cover"
                              />
                            ) : (
                              <div
                                className={`absolute inset-0 overflow-hidden bg-gradient-to-br ${model.accent}`}
                              >
                                <div
                                  className="absolute inset-0"
                                  style={motifStyle(model.motif)}
                                  aria-hidden
                                />
                                <motion.span
                                  key={`${model.id}-glyph-${outfitIdx}`}
                                  initial={{ opacity: 0.5, scale: 0.94 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  transition={{ duration: 0.4, ease: "easeOut" }}
                                  className="font-display absolute left-1/2 top-[42%] -translate-x-1/2 -translate-y-1/2 text-7xl italic text-white/90"
                                >
                                  {model.name.slice(0, 1)}
                                </motion.span>
                              </div>
                            )}
                            {/* Look counter — same person, different outfit */}
                            <span className="font-hud absolute bottom-2 right-2 rounded-full bg-ink/80 px-2 py-1 text-[8px] text-bone/85 backdrop-blur">
                              Look {outfitIdx + 1} / {lookTotal}
                            </span>
                          </div>
                          <span className="font-hud absolute left-2 top-2 rounded-full bg-ink/75 px-2.5 py-1 text-[8px] text-gold backdrop-blur">
                            {model.tag}
                          </span>
                          {isActiveModel && (
                            <span className="font-hud absolute right-2 top-2 rounded-full bg-gold px-2 py-1 text-[8px] text-ink">
                              Active
                            </span>
                          )}
                          {pieces.length > 0 && (
                            <div className="absolute inset-x-2 bottom-9">
                              {/* Keyed remount (no exit phase) — entrance-only motion
                                  can never wedge under rapid taps. */}
                              <motion.div
                                key={outfitIdx}
                                initial={{ opacity: 0, y: 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.24 }}
                                className="flex flex-wrap gap-1"
                              >
                                {pieces.map((piece) => (
                                  <span
                                    key={piece}
                                    className="font-hud rounded-full bg-ink/80 px-2 py-1 text-[7px] normal-case tracking-wide text-bone/85 backdrop-blur"
                                  >
                                    {piece}
                                  </span>
                                ))}
                              </motion.div>
                            </div>
                          )}
                        </button>
                        <div className="flex flex-1 flex-col gap-2.5 p-3.5">
                          <div>
                            <p className="font-display text-lg italic leading-tight text-bone">
                              {model.name}
                            </p>
                            <p className="mt-1 text-[11px] font-medium leading-4 text-bone/45">
                              {model.description}
                            </p>
                          </div>
                          <p className="font-hud mt-auto text-[7px] text-bone/30">
                            Tap the photo to preview looks
                          </p>
                          <button
                            className="btn-gold w-full rounded-xl px-3 py-2 text-xs font-bold"
                            onClick={() => selectAIModelFor(model, "tryon")}
                            type="button"
                          >
                            Use in 2D
                          </button>
                          <button
                            className="btn-ghost w-full rounded-xl px-3 py-2 text-xs font-bold"
                            onClick={() => selectAIModelFor(model, "product")}
                            type="button"
                          >
                            Use in Product Shots
                          </button>
                        </div>
                      </article>
                    </Reveal>
                  );
                })}
              </div>
            </div>

            {/* B — Create custom model */}
            <div className="panel overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-4 sm:px-6">
                <div>
                  <p className="font-hud text-[9px] text-lav">The casting call</p>
                  <h2 className="font-display mt-1 text-2xl italic tracking-tight text-bone">
                    Create a custom model
                  </h2>
                </div>
                {modelDraft && (
                  <button
                    className="btn-ghost rounded-full px-4 py-2 text-sm font-bold text-bone/70"
                    onClick={() => setModelDraft(null)}
                    type="button"
                  >
                    Cancel
                  </button>
                )}
              </div>
              {!modelDraft ? (
                <PremiumEmptyState
                  eyebrow="New face"
                  title="Cast a model of your own."
                  sub="Describe the look — age, build, hair, style — generate a casting preview, and save them to My Models."
                >
                  <button
                    className="btn-gold rounded-xl px-5 py-2.5 text-sm font-bold"
                    onClick={() => setModelDraft(blankModelDraft())}
                    type="button"
                  >
                    Start casting
                  </button>
                </PremiumEmptyState>
              ) : (
                <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_320px]">
                  <div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <input
                        className="field px-3 py-3 text-sm font-semibold"
                        onChange={(event) =>
                          setModelDraft((current) =>
                            current
                              ? { ...current, name: event.target.value.slice(0, 40) }
                              : current
                          )
                        }
                        placeholder="Model name (required)"
                        value={modelDraft.name}
                      />
                      <input
                        className="field px-3 py-3 text-sm font-semibold"
                        onChange={(event) =>
                          setModelDraft((current) =>
                            current
                              ? { ...current, tag: event.target.value.slice(0, 30) }
                              : current
                          )
                        }
                        placeholder="Style category (e.g. Streetwear)"
                        value={modelDraft.tag === "Custom" ? "" : modelDraft.tag}
                      />
                      <select
                        aria-label="Model gender"
                        className="field px-3 py-3 text-sm font-semibold"
                        onChange={(event) =>
                          setModelDraft((current) =>
                            current
                              ? {
                                  ...current,
                                  details: {
                                    ...current.details,
                                    gender: event.target.value as Profile["gender"],
                                  },
                                }
                              : current
                          )
                        }
                        value={modelDraft.details.gender || profile.gender}
                      >
                        <option>Woman</option>
                        <option>Man</option>
                      </select>
                      {(
                        [
                          ["age", "Age range (e.g. 25-30)"],
                          ["bodyType", "Body type / build"],
                          ["skinTone", "Skin tone"],
                          ["hairColor", "Hair color"],
                          ["hairStyle", "Hair style"],
                          ["styleAesthetic", "Style notes (optional)"],
                        ] as Array<[keyof ModelPreferences, string]>
                      ).map(([field, label]) => (
                        <input
                          key={field}
                          className="field px-3 py-3 text-sm font-semibold"
                          onChange={(event) =>
                            setModelDraft((current) =>
                              current
                                ? {
                                    ...current,
                                    details: {
                                      ...current.details,
                                      [field]: event.target.value.slice(0, 80),
                                    },
                                  }
                                : current
                            )
                          }
                          placeholder={label}
                          value={modelDraft.details[field]}
                        />
                      ))}
                    </div>
                    {/* Live trait summary */}
                    <div className="well mt-3 p-3">
                      <p className="font-hud text-[8px] text-bone/45">Casting summary</p>
                      <p className="mt-1.5 text-xs font-medium leading-5 text-bone/70">
                        {[
                          modelDraft.details.gender || profile.gender,
                          modelDraft.details.age && `${modelDraft.details.age} yrs`,
                          modelDraft.details.bodyType,
                          modelDraft.details.skinTone &&
                            `${modelDraft.details.skinTone} skin`,
                          modelDraft.details.hairColor &&
                            `${modelDraft.details.hairColor} hair`,
                          modelDraft.details.hairStyle,
                          modelDraft.tag !== "Custom" ? modelDraft.tag : "",
                          modelDraft.details.styleAesthetic,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Describe your model to see the summary."}
                      </p>
                    </div>
                    {isGuest && (
                      <p className="mt-3 rounded-2xl border border-warn/30 bg-warn/[0.07] p-3 text-sm font-medium text-warn">
                        Saving models requires a free account — they sync across your devices.
                      </p>
                    )}
                    {modelGenNotice && (
                      <p className="mt-3 rounded-2xl border border-warn/30 bg-warn/[0.07] p-3 text-sm font-medium text-warn">
                        {modelGenNotice}
                      </p>
                    )}
                  </div>

                  {/* Casting preview + actions */}
                  <div>
                    <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl border border-[var(--line)] bg-black">
                      {isGeneratingModel ? (
                        <div className="absolute inset-0">
                          <div className="shimmer absolute inset-0 opacity-90" />
                          <div className="scanline" />
                          <div className="absolute inset-0 grid place-items-center px-4 text-center">
                            <div>
                              <p className="font-hud text-[8px] text-lav">
                                Casting · In progress
                              </p>
                              <p className="font-display mt-2 text-lg italic text-bone">
                                Developing your model
                              </p>
                            </div>
                          </div>
                        </div>
                      ) : modelDraft.previewImageUrl ? (
                        <motion.img
                          key={modelDraft.previewImageUrl}
                          initial={{ opacity: 0, scale: 0.985 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ duration: 0.45 }}
                          src={modelDraft.previewImageUrl}
                          alt="Generated model preview"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="absolute inset-0 grid place-items-center px-4 text-center">
                          <div>
                            <Users className="mx-auto text-bone/25" size={22} />
                            <p className="mt-2 text-xs font-medium text-bone/40">
                              The casting preview appears here.
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                    <button
                      className="btn-lav mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold disabled:opacity-50"
                      disabled={isGeneratingModel}
                      onClick={() => void generateModelPreview()}
                      type="button"
                    >
                      <WandSparkles size={14} />
                      {isGeneratingModel
                        ? "Developing..."
                        : modelDraft.previewImageUrl
                          ? "Regenerate preview"
                          : "Generate preview"}
                    </button>
                    <p className="font-hud mt-1.5 text-center text-[7px] text-bone/35">
                      Uses one daily fitting
                    </p>
                    <button
                      className="btn-gold button-sheen mt-2 w-full rounded-xl px-4 py-3 text-sm font-bold"
                      onClick={saveModelDraft}
                      type="button"
                    >
                      {isGuest ? "Create account to save this model" : "Save to My Models"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* C — My saved models */}
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className="font-hud text-[9px] text-bone/50">My models</p>
                {aiModels.length > 0 && (
                  <p className="font-hud text-[8px] text-bone/30">
                    {aiModels.length} saved
                  </p>
                )}
              </div>
              {aiModels.length === 0 ? (
                <div className="panel">
                  <PremiumEmptyState
                    eyebrow="My models"
                    title="No saved models yet."
                    sub="Cast a custom model above, or restyle a featured model — saved models appear here, ready for any studio."
                  />
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                  {aiModels.map((model, index) => {
                    const isActiveModel = activeAIModelId === model.id;
                    return (
                      <Reveal key={model.id} index={index}>
                        <article
                          className={`editorial-card flex h-full flex-col overflow-hidden rounded-2xl border bg-ink-3 ${
                            isActiveModel
                              ? "border-gold ring-1 ring-gold"
                              : "border-[var(--line)]"
                          }`}
                        >
                          <div className="relative">
                            {model.previewImageUrl ? (
                              <img
                                src={model.previewImageUrl}
                                alt={model.name}
                                className="editorial-img aspect-[3/4] w-full object-cover"
                              />
                            ) : (
                              <div
                                className={`relative grid aspect-[3/4] w-full place-items-center overflow-hidden bg-gradient-to-br ${model.accent}`}
                              >
                                <span className="font-display text-6xl italic text-white/90">
                                  {(model.name || "M").slice(0, 1).toUpperCase()}
                                </span>
                              </div>
                            )}
                            <span className="font-hud absolute left-2 top-2 rounded-full bg-ink/75 px-2.5 py-1 text-[8px] text-bone backdrop-blur">
                              {model.tag}
                            </span>
                            {isActiveModel && (
                              <span className="font-hud absolute right-2 top-2 rounded-full bg-gold px-2 py-1 text-[8px] text-ink">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="flex flex-1 flex-col gap-2 p-3.5">
                            <p className="font-display truncate text-lg italic leading-tight text-bone">
                              {model.name}
                            </p>
                            <button
                              className="btn-gold mt-auto w-full rounded-xl px-3 py-2 text-xs font-bold"
                              onClick={() => selectAIModelFor(model, "tryon")}
                              type="button"
                            >
                              Use in 2D
                            </button>
                            <button
                              className="btn-ghost w-full rounded-xl px-3 py-2 text-xs font-bold"
                              onClick={() => selectAIModelFor(model, "product")}
                              type="button"
                            >
                              Use in Product Shots
                            </button>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                className="btn-ghost rounded-xl px-3 py-2 text-xs font-bold text-bone/70"
                                onClick={() => setModelDraft(model)}
                                type="button"
                              >
                                Rename / Edit
                              </button>
                              <button
                                className="btn-ghost rounded-xl px-3 py-2 text-xs font-bold text-danger"
                                onClick={() => deleteAIModel(model.id)}
                                type="button"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        </article>
                      </Reveal>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {activePage === "studio3d" && (
          <section className="flex flex-1 flex-col gap-5">
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_390px]">
            <div className="panel p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1">
                <div>
                  <p className="font-hud text-[10px] text-gold">
                    {MODE_META.studio3d.eyebrow}
                  </p>
                  <h1 className="font-display mt-2 text-3xl italic leading-[1] tracking-tight text-bone sm:text-4xl">
                    Your looks, in three dimensions.
                  </h1>
                </div>
                <button
                  className="btn-gold button-sheen rounded-xl px-4 py-3 text-sm font-bold disabled:opacity-50"
                  disabled={isGenerating3D || !renderableLooks[0]}
                  onClick={() => void generate3DModel(renderableLooks[0])}
                  type="button"
                >
                  Render latest fitting
                </button>
              </div>
              <div className="relative h-[calc(100vh-300px)] min-h-[460px] overflow-hidden rounded-2xl border border-[var(--line)] bg-black max-lg:h-[520px] max-md:h-[440px] max-md:min-h-0">
                {active3DModelUrl ? (
                  <InteractiveMannequin
                    gender={profile.gender}
                    generatedModelUrl={activeViewerUrl || active3DModelUrl}
                  />
                ) : (
                  <div className="relative grid h-full place-items-center px-6 text-center">
                    <div className="absolute inset-0 studio-grid opacity-50" aria-hidden />
                    <div className="relative max-w-sm">
                      <Box className="mx-auto text-gold" size={34} />
                      <h2 className="font-display mt-4 text-2xl italic text-bone">
                        Select a completed 3D model to view it here.
                      </h2>
                      <p className="mt-3 text-sm font-medium leading-6 text-bone/50">
                        Completed 3D results open in this large viewer with orbit controls.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <aside className="space-y-4">
              <PlanUsageCard
                page="3d"
                plan={planTier}
                headlineStat={
                  planTier === "pro"
                    ? `${used3DDaily} / ${limit3DDaily} 3D models used today`
                    : `${used3DWeekly} / ${limit3DWeekly} weekly 3D generation${limit3DWeekly === 1 ? "" : "s"} used`
                }
                supportLine={
                  planTier === "pro"
                    ? "Pro plan active"
                    : used3DWeekly < limit3DWeekly
                      ? "1 free 3D model per week"
                      : undefined
                }
                note={
                  planTier === "pro"
                    ? used3DDaily >= limit3DDaily
                      ? "You've used your 3 Pro 3D models today. Try again tomorrow."
                      : "Pro includes 3 3D models per day."
                    : used3DWeekly >= limit3DWeekly && gen3dCheck.nextResetAt
                      ? `Your next free 3D generation unlocks ${gen3dCheck.nextResetAt.toLocaleString()}.`
                      : "Free plan: 1 3D model per week."
                }
                ctaLabel="Upgrade for 3 3D models daily"
                onUpgrade={() => openUpgradeModal("3d_weekly_limit")}
                onManagePlan={openSettings}
              />

              {selected3DJob && (
                <div className="panel p-5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-hud text-[10px] text-bone/50">Job details</p>
                    <StatusChip status={selected3DJob.status} />
                  </div>
                  <div className="font-hud mt-3 space-y-1.5 text-[10px] text-bone/55">
                    <p>Type — 3D model</p>
                    <p>Provider — Tripo image-to-3D</p>
                    {selected3DJob.sourceMeta?.lookId && (
                      <p className="break-all normal-case tracking-normal text-bone/40">
                        Source look: {selected3DJob.sourceMeta.lookId}
                      </p>
                    )}
                    {selected3DJob.sourceMeta?.outfitCategories?.length ? (
                      <p>Outfit — {selected3DJob.sourceMeta.outfitCategories.join(", ")}</p>
                    ) : null}
                  </div>
                  {/* Mini preview: completed → 3D screenshot (lightest) or a
                      non-interactive mini viewer; generating → source 2D look;
                      failed → error; otherwise a clean placeholder. The big
                      rotatable viewer stays the only interactive one. */}
                  <div className="relative mt-4 aspect-[4/5] w-full overflow-hidden rounded-2xl border border-[var(--line)] bg-black">
                    {selected3DJob.status === "completed" && selected3DJob.resultThumbnailUrl ? (
                      <img
                        src={selected3DJob.resultThumbnailUrl}
                        alt="3D model preview"
                        className="h-full w-full object-contain"
                      />
                    ) : selected3DJob.status === "completed" && selected3DJob.modelUrl ? (
                      <ModelViewer3D
                        key={`mini-${selected3DJob.id}`}
                        src={proxiedModelUrl(selected3DJob.modelUrl)}
                        interactive={false}
                        className="h-full w-full"
                      />
                    ) : selected3DJob.status === "failed" ? (
                      <div className="grid h-full place-items-center px-4 text-center text-xs font-bold text-bone/60">
                        3D generation failed.
                      </div>
                    ) : selected3DJob.sourceImageUrl &&
                      (selected3DJob.status === "generating" ||
                        selected3DJob.status === "queued" ||
                        selected3DJob.status === "texturing") ? (
                      <>
                        <img
                          src={selected3DJob.sourceImageUrl}
                          alt="Source 2D look (generating)"
                          className="h-full w-full object-cover opacity-60"
                        />
                        <div className="scanline" />
                        <div className="absolute inset-x-0 bottom-0 p-3 text-center">
                          <p className="font-hud text-[9px] text-gold">
                            Rendering 3D form…
                          </p>
                        </div>
                      </>
                    ) : (
                      <div className="grid h-full place-items-center px-4 text-center text-xs font-bold text-bone/60">
                        3D preview unavailable
                      </div>
                    )}
                  </div>
                  {selected3DJob.modelUrl && (
                    <div className="mt-4 grid grid-cols-2 gap-2">
                      <button
                        className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                        onClick={() => void download3DModel(selected3DJob)}
                        type="button"
                      >
                        <Download size={13} />
                        Download
                      </button>
                      <button
                        className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                        onClick={() =>
                          void shareAsset({
                            id: selected3DJob.id,
                            kind: "3d",
                            modelUrl: selected3DJob.modelUrl,
                            // Real 3D render preferred for the share preview;
                            // source 2D image only as fallback.
                            imageUrl: get3DJobPreview(selected3DJob)?.url,
                          })
                        }
                        type="button"
                      >
                        <Share2 size={13} />
                        Share preview
                      </button>
                    </div>
                  )}
                  {getSource2DImageFor3DJob(selected3DJob) && (
                    <button
                      className="btn-ghost mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold"
                      onClick={() => openJobSource2DPreview(selected3DJob)}
                      type="button"
                    >
                      <Eye size={14} />
                      View fitting
                    </button>
                  )}
                  {/* Durable storage status — completed models are copied to
                      Supabase so they outlive Tripo's ~24h signed link. */}
                  {selected3DJob.status === "completed" && (
                    <div className="mt-3 text-xs font-semibold">
                      {selected3DJob.durableModelStatus === "stored" ? (
                        <p className="text-gold">✓ Saved permanently to cloud storage.</p>
                      ) : selected3DJob.durableModelStatus === "copying" ? (
                        <p className="text-bone/50">Saving a permanent copy…</p>
                      ) : selected3DJob.durableModelStatus === "failed" ? (
                        <div className="space-y-2">
                          <p className="text-warn">
                            Model generated, but permanent storage failed. The temporary model
                            link may expire.
                          </p>
                          {selected3DJob.modelUrl && (
                            <button
                              className="btn-ghost rounded-xl px-3 py-2 text-xs font-bold"
                              onClick={() =>
                                void persistModelDurably(selected3DJob.id, { notify: true })
                              }
                              type="button"
                            >
                              Save model permanently
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>
              )}

            </aside>
            </div>

            {/* Horizontal job carousel directly under the viewer. Many jobs scroll
                sideways (overflow-x) instead of stacking and stretching the page
                down. Selecting a card drives the main viewer + Job Details panel. */}
            <div className="panel p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-hud text-[10px] text-lav">Queue</p>
                  <h2 className="font-display mt-1.5 text-2xl italic tracking-tight text-bone">
                    Rendered forms
                  </h2>
                </div>
                {threeDJobs.length > 0 && (
                  <p className="font-hud text-[9px] text-bone/40">
                    Scroll sideways · Tap a job to view it
                  </p>
                )}
              </div>
              {isGenerating3D && (
                <div className="relative mt-3 overflow-hidden rounded-2xl border border-gold/30 bg-gold/[0.07] p-3 text-sm font-semibold text-gold">
                  <span className="pulse-dot mr-2 inline-block h-1.5 w-1.5 rounded-full bg-gold align-middle" />
                  A 3D model is generating. Keep using the app — it appears here when ready.
                </div>
              )}
              {threeDJobs.length ? (
                <>
                <div className="job-carousel mt-4 flex snap-x snap-proximity gap-4 overflow-x-auto overscroll-x-contain pb-2">
                  {visibleThreeDJobs.map((job, jobIndex) => (
                    <motion.article
                      key={job.id}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.32, delay: Math.min(jobIndex * 0.05, 0.3) }}
                      className={`flex shrink-0 basis-[300px] snap-start flex-col rounded-2xl border bg-ink-3 p-4 transition sm:basis-[340px] ${
                        selected3DJob?.id === job.id
                          ? "border-gold ring-1 ring-gold"
                          : "border-[var(--line)] hover:border-[var(--line-strong)]"
                      }`}
                    >
                      <button
                        className="w-full text-left"
                        onClick={() => setSelected3DJobId(job.id)}
                        type="button"
                      >
                        {/* Real 3D render preferred; labeled 2D source only as
                            fallback. No preview → keep the clean text card. */}
                        {(() => {
                          const preview = get3DJobPreview(job);
                          if (!preview) return null;
                          const jobActive =
                            job.status === "queued" ||
                            job.status === "generating" ||
                            job.status === "texturing";
                          return (
                            <div className="relative mb-3 overflow-hidden rounded-xl border border-[var(--line)] bg-black">
                              <img
                                src={preview.url}
                                alt={
                                  preview.source === "3d-render"
                                    ? "3D model render"
                                    : "Source 2D image"
                                }
                                className={`aspect-[4/3] w-full object-contain ${
                                  jobActive ? "opacity-60" : ""
                                }`}
                              />
                              {jobActive && <div className="scanline" />}
                              <span className="font-hud absolute left-2 top-2 rounded-full bg-ink/80 px-2.5 py-1 text-[9px] text-bone backdrop-blur">
                                {preview.source === "3d-render" ? "3D model" : "2D source"}
                              </span>
                            </div>
                          );
                        })()}
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold text-bone">3D outfit model</p>
                          {renderStatusBadge(job.status)}
                        </div>
                        <p className="font-hud mt-1 text-[9px] text-bone/40">
                          {new Date(job.createdAt).toLocaleString()}
                        </p>
                        <p className="mt-2 line-clamp-2 text-xs font-medium leading-5 text-bone/55">
                          {job.message}
                        </p>
                      </button>
                      <div className="mt-auto pt-3">
                        {(job.status === "generating" ||
                          job.status === "queued" ||
                          job.status === "texturing") && (
                          <button
                            className="btn-ghost inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-bone/70"
                            onClick={() => void refreshThreeDJob(job)}
                            type="button"
                          >
                            <RefreshCw size={12} />
                            Refresh status
                          </button>
                        )}
                        {job.status === "failed" && (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              className="btn-bone rounded-xl px-3 py-2 text-xs font-bold"
                              onClick={() => retryThreeDJob(job)}
                              type="button"
                            >
                              Retry
                            </button>
                            <button
                              className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold text-bone/70"
                              onClick={() => void refreshThreeDJob(job)}
                              type="button"
                            >
                              <RefreshCw size={12} />
                              Refresh
                            </button>
                          </div>
                        )}
                        {job.modelUrl && (
                          <div className="mt-2 grid grid-cols-2 gap-2">
                            <button
                              className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                              onClick={() => void download3DModel(job)}
                              type="button"
                            >
                              <Download size={13} />
                              Download
                            </button>
                            <button
                              className="btn-ghost inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
                              onClick={() =>
                                void shareAsset({
                                  id: job.id,
                                  kind: "3d",
                                  modelUrl: job.modelUrl,
                                  imageUrl: get3DJobPreview(job)?.url,
                                })
                              }
                              type="button"
                            >
                              <Share2 size={13} />
                              Share
                            </button>
                          </div>
                        )}
                        {/* Original 2D source image behind this 3D model, shown
                            in the in-app lightbox. Hidden when the job has no
                            valid source URL — never a broken/blank modal. */}
                        {getSource2DImageFor3DJob(job) && (
                          <button
                            className="btn-ghost mt-2 inline-flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-bold"
                            onClick={() => openJobSource2DPreview(job)}
                            type="button"
                          >
                            <Eye size={14} />
                            View fitting
                          </button>
                        )}
                        <p className="font-hud mt-3 text-[9px] text-bone/30">
                          3D model job
                        </p>
                      </div>
                    </motion.article>
                  ))}
                </div>
                <GalleryExpandControls
                  label="3D jobs"
                  total={threeDJobs.length}
                  visibleCount={visibleThreeDJobs.length}
                  onShowMore={() =>
                    setVisible3DCount((current) => current + GALLERY_SHOW_MORE_BATCH)
                  }
                  onShowLess={() => setVisible3DCount(GALLERY_INITIAL_VISIBLE)}
                />
                </>
              ) : (
                <div className="well mt-4 border-dashed p-6 text-center">
                  <Box className="mx-auto text-gold" size={24} />
                  <p className="mt-3 text-sm font-bold text-bone">No 3D jobs yet.</p>
                  <p className="mt-1 text-sm font-medium text-bone/50">
                    Generate from a completed 2D look or the current outfit.
                  </p>
                </div>
              )}
            </div>
          </section>
        )}

        {activePage === "closet" && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="font-hud text-[9px] text-gold">{MODE_META.closet.eyebrow}</p>
                <h1 className="font-display mt-1.5 text-3xl italic leading-none tracking-tight text-bone sm:text-4xl">
                  {MODE_META.closet.title}
                </h1>
                <p className="mt-2 max-w-xl text-sm font-medium leading-6 text-bone/50">
                  {isRegistered
                    ? "Saved to your account and available on every device."
                    : "Guest pieces are temporary and live on this device only."}
                </p>
                {!userIsPaid && (
                  <p className="font-hud mt-2 text-[9px] text-warn">
                    Free pieces reset {nextFreeResetTime.toLocaleString()}
                  </p>
                )}
              </div>
              <div className="well min-w-[240px] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-hud text-[8px] text-bone/45">Storage</span>
                  <span className="font-hud text-[9px] text-bone/70">
                    {formatBytes(usedClosetBytes)} / 300 MB
                  </span>
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-4">
                  <motion.div
                    className="h-full rounded-full bg-gold"
                    initial={{ width: 0 }}
                    animate={{
                      width: `${Math.min(100, (usedClosetBytes / closetStorageLimitBytes) * 100)}%`,
                    }}
                    transition={{ duration: 0.6, ease: "easeOut" }}
                  />
                </div>
                <p className="font-hud mt-1.5 text-[7px] text-bone/35">
                  3 MB max per garment upload
                </p>
              </div>
            </div>

            <PlanUsageCard
              page="closet"
              plan={planTier}
              headlineStat={
                planTier === "pro"
                  ? `${storageMbUsed} MB / ${storageMbLimit} MB used`
                  : "Temporary mini closet"
              }
              supportLine={
                planTier === "pro" ? "Permanent closet storage" : undefined
              }
              rows={
                planTier === "pro"
                  ? [
                      {
                        label: "Closet storage",
                        used: storageMbUsed,
                        limit: storageMbLimit,
                        unit: "MB",
                      },
                    ]
                  : closetCategoryRows
              }
              note={
                planTier === "pro"
                  ? "Your closet items stay saved until deleted."
                  : "Free closet items reset every 24 hours · 3 MB max per clothing upload."
              }
              ctaLabel="Upgrade to save your closet"
              onUpgrade={() => openUpgradeModal("save_outfit")}
              onManagePlan={openSettings}
            />

            <div className="panel p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  {(["All", ...clothingCategories] as ClosetPageFilter[]).map((filter) => (
                    <button
                      key={filter}
                      className={`font-hud rounded-full px-4 py-2 text-[10px] transition active:translate-y-px ${
                        activeClosetPageFilter === filter
                          ? "bg-bone text-ink"
                          : "border border-[var(--line)] bg-ink-3 text-bone/55 hover:border-[var(--line-strong)] hover:text-bone"
                      }`}
                      onClick={() => setActiveClosetPageFilter(filter)}
                      type="button"
                    >
                      {filter === "Top"
                        ? "Tops"
                        : filter === "Bottom"
                          ? "Bottoms"
                          : filter === "Layer"
                            ? "Layers"
                            : filter}
                    </button>
                  ))}
                </div>
                <p className="font-hud text-[9px] text-bone/40">
                  {filteredClosetItems.length} item{filteredClosetItems.length === 1 ? "" : "s"} shown
                </p>
              </div>

              {filteredClosetItems.length ? (
                <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
                  {filteredClosetItems.map((item, itemIndex) => (
                    <Reveal key={item.id} index={itemIndex}>
                      <article className="editorial-card overflow-hidden rounded-2xl border border-[var(--line)] bg-ink-3">
                        <div className="overflow-hidden bg-ink">
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="editorial-img aspect-square w-full object-cover"
                          />
                        </div>
                        <div className="space-y-3 p-4">
                          <div>
                            <p className="truncate text-sm font-bold text-bone">{item.name}</p>
                            <p className="font-hud mt-1 text-[9px] text-bone/40">
                              {item.category} · {formatBytes(item.fileSize)}
                            </p>
                            <p className="font-hud mt-1 text-[9px] text-bone/40">
                              Uploaded{" "}
                              {item.createdAt
                                ? new Date(item.createdAt).toLocaleDateString()
                                : "recently"}
                            </p>
                            {item.temporary ? (
                              <p className="font-hud mt-2 rounded-full border border-warn/35 bg-warn/10 px-2 py-1 text-center text-[9px] text-warn">
                                Temporary · resets in 24h
                              </p>
                            ) : isRegistered && item.storagePath ? (
                              <p className="font-hud mt-2 rounded-full border border-gold/35 bg-gold/10 px-2 py-1 text-center text-[9px] text-gold">
                                Saved to your account
                              </p>
                            ) : isRegistered ? (
                              <p className="font-hud mt-2 rounded-full border border-[var(--line)] bg-ink-4 px-2 py-1 text-center text-[9px] text-bone/50">
                                Syncing to your account…
                              </p>
                            ) : (
                              <p className="font-hud mt-2 rounded-full border border-[var(--line)] bg-ink-4 px-2 py-1 text-center text-[9px] text-bone/50">
                                Guest item · this device only
                              </p>
                            )}
                          </div>
                          <div className="grid grid-cols-[1fr_auto] gap-2">
                            <button
                              className="btn-bone rounded-xl px-3 py-2 text-xs font-bold"
                              onClick={() => applyClosetItem(item)}
                              type="button"
                            >
                              Send to fitting room
                            </button>
                            <button
                              aria-label={`Delete ${item.name}`}
                              className="btn-ghost grid h-9 w-9 place-items-center rounded-xl text-bone/60"
                              onClick={() => deleteClosetItem(item.id)}
                              type="button"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      </article>
                    </Reveal>
                  ))}
                </div>
              ) : (
                <div className="well mt-5 border-dashed p-10 text-center">
                  <Sparkles className="mx-auto text-gold" size={28} />
                  <p className="font-display mt-3 text-xl italic text-bone">
                    Build your first digital wardrobe.
                  </p>
                  <p className="mx-auto mt-2 max-w-md text-sm font-medium leading-6 text-bone/50">
                    Add garments from the fitting room wardrobe — every piece you keep
                    appears here, ready to restyle.
                  </p>
                </div>
              )}
            </div>
          </section>
        )}

        {activePage === "settings" && (
          <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="space-y-5">
              <div>
                <p className="font-hud text-[9px] text-gold">{MODE_META.settings.eyebrow}</p>
                <h1 className="font-display mt-1.5 text-3xl italic leading-none tracking-tight text-bone sm:text-4xl">
                  Account, billing &amp; model preferences.
                </h1>
              </div>

              <div className="panel p-5 sm:p-6">
                <h2 className="font-display text-2xl italic tracking-tight text-bone">
                  Account information
                </h2>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <label className="font-hud text-[10px] text-bone/50">
                    Name
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setProfile((current) => ({ ...current, name: event.target.value }))}
                      value={profile.name}
                    />
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Email
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setProfile((current) => ({ ...current, email: event.target.value }))}
                      value={profile.email}
                    />
                  </label>
                </div>
                <button
                  className="btn-ghost mt-4 rounded-xl px-4 py-3 text-sm font-bold"
                  onClick={() => setShowProfile(true)}
                  type="button"
                >
                  Change password / auth
                </button>
              </div>

              <div className="panel p-5 sm:p-6">
                <h2 className="font-display text-2xl italic tracking-tight text-bone">
                  Appearance
                </h2>
                <p className="mt-2 text-sm font-medium leading-6 text-bone/50">
                  Light is always light, Dark is always dark, and Auto follows your
                  local time of day.
                </p>
                <div className="mt-4 max-w-md">
                  <ThemeSegmentedControl />
                </div>
              </div>

              <div className="panel p-5 sm:p-6">
                <h2 className="font-display text-2xl italic tracking-tight text-bone">
                  Model preferences
                </h2>
                <p className="mt-2 text-sm font-medium leading-6 text-bone/50">
                  These details are optional and only included in prompts when you provide them.
                </p>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <label className="font-hud text-[10px] text-bone/50">
                    Age
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setModelPreferences((current) => ({ ...current, age: event.target.value }))}
                      placeholder="Optional"
                      value={modelPreferences.age}
                    />
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Gender
                    <select
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setProfile((current) => ({ ...current, gender: event.target.value as Profile["gender"] }))}
                      value={profile.gender}
                    >
                      <option>Woman</option>
                      <option>Man</option>
                    </select>
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Height
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setProfile((current) => ({ ...current, height: event.target.value }))}
                      value={profile.height}
                    />
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Weight
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setProfile((current) => ({ ...current, weight: event.target.value }))}
                      value={profile.weight}
                    />
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Skin tone
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setModelPreferences((current) => ({ ...current, skinTone: event.target.value }))}
                      placeholder="Optional"
                      value={modelPreferences.skinTone}
                    />
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Ethnicity / appearance
                    <select
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setProfile((current) => ({ ...current, ethnicity: event.target.value as Profile["ethnicity"] }))}
                      value={profile.ethnicity}
                    >
                      {ethnicities.map((ethnicity) => (
                        <option key={ethnicity}>{ethnicity}</option>
                      ))}
                    </select>
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Body type / build
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) => setModelPreferences((current) => ({ ...current, bodyType: event.target.value }))}
                      placeholder="Optional"
                      value={modelPreferences.bodyType}
                    />
                  </label>
                  <label className="font-hud text-[10px] text-bone/50">
                    Hair color / style
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      onChange={(event) =>
                        setModelPreferences((current) => ({
                          ...current,
                          hairStyle: event.target.value,
                        }))
                      }
                      placeholder="Optional"
                      value={modelPreferences.hairStyle}
                    />
                  </label>
                  <label className="font-hud text-[10px] text-bone/50 md:col-span-2">
                    General style / aesthetic
                    <input
                      className="field mt-2 w-full px-4 py-3 text-sm font-semibold normal-case tracking-normal"
                      maxLength={userInputCharLimit}
                      onChange={(event) =>
                        setModelPreferences((current) => ({
                          ...current,
                          styleAesthetic: event.target.value.slice(0, userInputCharLimit),
                        }))
                      }
                      placeholder="Minimal, streetwear, summer, luxury casual..."
                      value={modelPreferences.styleAesthetic}
                    />
                  </label>
                </div>
                <button
                  className="btn-gold button-sheen mt-5 rounded-2xl px-5 py-3 text-sm font-bold"
                  onClick={() => void saveProfile()}
                  type="button"
                >
                  Save settings
                </button>
              </div>
            </div>

            <aside className="space-y-5">
              <div className="panel p-5 sm:p-6">
                <h2 className="font-display text-2xl italic tracking-tight text-bone">Billing</h2>
                <div className="well mt-4 p-4">
                  <p className="font-hud text-[10px] text-bone/50">Current plan</p>
                  <p className="font-display mt-1 text-3xl italic text-bone">{planLabel}</p>
                  <p className="mt-2 text-sm font-medium text-bone/55">
                    {isPremium
                      ? "Paid users get unlimited 2D generations and 3 3D generations per day."
                      : "Free users get 3 2D generations daily and 1 3D generation weekly."}
                  </p>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-[var(--line)] bg-ink-3 p-3">
                      <p className="font-hud text-[9px] text-bone/45">Weekly</p>
                      <p className="mt-1 text-lg font-bold text-bone">$4.99/week</p>
                    </div>
                    <div className="rounded-xl border border-gold/40 bg-ink-3 p-3">
                      <p className="font-hud text-[9px] text-gold">Monthly</p>
                      <p className="mt-1 text-lg font-bold text-bone">$17.99/month</p>
                    </div>
                  </div>
                </div>
                <button
                  className="btn-bone mt-4 w-full rounded-2xl px-5 py-3 text-sm font-bold"
                  onClick={() => openUpgradeModal("save_outfit")}
                  type="button"
                >
                  {isPremium ? "Manage plan" : "Manage billing"}
                </button>
                <div className="well mt-3 border-dashed p-3">
                  <p className="text-xs font-bold text-bone/75">
                    Payments are not connected yet.
                  </p>
                  <p className="mt-1 text-xs font-medium text-bone/45">
                    Subscriptions open soon. You won&apos;t be charged today.
                  </p>
                </div>
                {devProAvailable && (
                  <button
                    className="mt-3 w-full rounded-2xl border border-warn/35 bg-warn/[0.08] px-5 py-3 text-sm font-bold text-warn transition active:translate-y-px"
                    onClick={toggleDevPro}
                    type="button"
                  >
                    Dev: {isPremium ? "Disable" : "Enable"} Pro (local only)
                  </button>
                )}
              </div>

              <div className="panel p-5 sm:p-6">
                <h2 className="font-display text-2xl italic tracking-tight text-bone">Usage</h2>
                <div className="mt-4 grid gap-3">
                  <div className="well p-4">
                    <p className="font-hud text-[10px] text-bone/50">2D today</p>
                    <p className="font-display mt-1 text-2xl italic text-bone">
                      {userIsPaid ? "Unlimited" : `${planUsage.twoDGenerationCountForDate} / 3`}
                    </p>
                  </div>
                  <div className="well p-4">
                    <p className="font-hud text-[10px] text-bone/50">
                      3D {userIsPaid ? "today" : "this week"}
                    </p>
                    <p className="font-display mt-1 text-2xl italic text-bone">
                      {userIsPaid
                        ? `${planUsage.paid3DGenerationCountForDate} / 3`
                        : `${planUsage.free3DGenerationCountForWeek} / 1`}
                    </p>
                  </div>
                  <div className="well p-4">
                    <p className="font-hud text-[10px] text-bone/50">Closet storage</p>
                    <p className="font-display mt-1 text-2xl italic text-bone">
                      {formatBytes(usedClosetBytes)} / 300 MB
                    </p>
                  </div>
                </div>
              </div>
            </aside>
          </section>
        )}

        </AnimatedPage>
        </AnimatePresence>
        </div>
        </div>

        {/* Mobile mode dock — floating bottom switcher with safe-area padding */}
        <ModeRail
          variant="mobile"
          modes={STUDIO_MODES}
          active={activePage}
          onSelect={(id) => {
            setActivePage(id);
            if (id === "studio3d") setUnread3DCount(0);
          }}
          badges={{ studio3d: unread3DCount }}
        />
      </div>
    </main>
  );
}
