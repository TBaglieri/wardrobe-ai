"use client";

export const uploadCategories = ["Top", "Bottom", "Shoes", "Layer", "Accessories"] as const;

export type UploadCategory = (typeof uploadCategories)[number];

export type PlanUser = {
  email?: string | null;
  id?: string | null;
  isPaid?: boolean;
  isPro?: boolean;
  subscriptionActive?: boolean;
};

export type ClothingFileMeta = {
  id?: string;
  name?: string;
  size: number;
  uploadedAt?: string;
};

export type LimitResult = {
  allowed: boolean;
  message?: string;
  nextResetAt?: Date;
  reason?:
    | "2d_daily_limit"
    | "3d_weekly_limit"
    | "3d_daily_limit"
    | "category_upload_limit"
    | "closet_storage"
    | "file_size";
};

export type TemporaryClosetItem = {
  expiresAt?: string;
  fileSize?: number;
  temporary?: boolean;
};

type UsageState = {
  closetStorageUsedBytes?: number;
  free3DGenerationCountForWeek?: number;
  freeTemporaryClosetCreatedAt?: string;
  last2DGenerationDate?: string;
  last3DGenerationDate?: string;
  last3DGenerationWeek?: string;
  paid3DGenerationCountForDate?: number;
  twoDGenerationCountForDate?: number;
  uploadCountsByCategory?: Record<string, number>;
  uploadCountsDate?: string;
};

export const planLimits = {
  closetStorageBytes: 300 * 1024 * 1024,
  free2DGenerationsPerDay: 3,
  free3DGenerationsPerWeek: 1,
  freeUploadsPerCategory: 3,
  maxUploadBytes: 3 * 1024 * 1024,
  paid3DGenerationsPerDay: 3,
};

function canUseStorage() {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

function getUserKey(user?: PlanUser | null) {
  return user?.id || user?.email || "guest";
}

function getUsageKey(user?: PlanUser | null) {
  return `wardrobe-ai-plan-usage-${getUserKey(user)}`;
}

function getLocalDateKey(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function getWeekKey(date = new Date()) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return getLocalDateKey(start);
}

function getTomorrowStart() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);
  return tomorrow;
}

function getNextWeekStart() {
  const next = new Date();
  next.setHours(0, 0, 0, 0);
  next.setDate(next.getDate() + (7 - next.getDay()));
  return next;
}

function readUsage(user?: PlanUser | null): UsageState {
  if (!canUseStorage()) return {};

  try {
    return JSON.parse(window.localStorage.getItem(getUsageKey(user)) || "{}") as UsageState;
  } catch {
    return {};
  }
}

function writeUsage(user: PlanUser | null | undefined, usage: UsageState) {
  if (!canUseStorage()) return;
  window.localStorage.setItem(getUsageKey(user), JSON.stringify(usage));
}

function getFreshUsage(user?: PlanUser | null) {
  const usage = readUsage(user);
  const today = getLocalDateKey();
  const thisWeek = getWeekKey();

  if (usage.last2DGenerationDate !== today) {
    usage.last2DGenerationDate = today;
    usage.twoDGenerationCountForDate = 0;
  }

  if (usage.uploadCountsDate !== today) {
    usage.uploadCountsDate = today;
    usage.uploadCountsByCategory = {};
    usage.freeTemporaryClosetCreatedAt = new Date().toISOString();
  }

  if (usage.last3DGenerationWeek !== thisWeek) {
    usage.last3DGenerationWeek = thisWeek;
    usage.free3DGenerationCountForWeek = 0;
  }

  if (usage.last3DGenerationDate !== today) {
    usage.last3DGenerationDate = today;
    usage.paid3DGenerationCountForDate = 0;
  }

  writeUsage(user, usage);
  return usage;
}

export function isPaidUser(user?: PlanUser | null) {
  return Boolean(user?.isPaid || user?.isPro || user?.subscriptionActive);
}

export function canGenerate2D(user?: PlanUser | null): LimitResult {
  if (isPaidUser(user)) return { allowed: true };

  const usage = getFreshUsage(user);
  const count = Number(usage.twoDGenerationCountForDate || 0);

  if (count >= planLimits.free2DGenerationsPerDay) {
    return {
      allowed: false,
      message: "You have used your 3 free 2D generations today.",
      nextResetAt: getTomorrowStart(),
      reason: "2d_daily_limit",
    };
  }

  return { allowed: true };
}

export function record2DGeneration(user?: PlanUser | null) {
  if (isPaidUser(user)) return;

  const usage = getFreshUsage(user);
  usage.twoDGenerationCountForDate = Number(usage.twoDGenerationCountForDate || 0) + 1;
  usage.last2DGenerationDate = getLocalDateKey();
  writeUsage(user, usage);
}

export function canGenerate3D(user?: PlanUser | null): LimitResult {
  const usage = getFreshUsage(user);

  if (isPaidUser(user)) {
    const count = Number(usage.paid3DGenerationCountForDate || 0);
    if (count >= planLimits.paid3DGenerationsPerDay) {
      return {
        allowed: false,
        message: "You've used your 3 3D generations today. Try again tomorrow.",
        nextResetAt: getTomorrowStart(),
        reason: "3d_daily_limit",
      };
    }

    return { allowed: true };
  }

  const count = Number(usage.free3DGenerationCountForWeek || 0);
  if (count >= planLimits.free3DGenerationsPerWeek) {
    return {
      allowed: false,
      message: "Free users get 1 3D generation per week.",
      nextResetAt: getNextWeekStart(),
      reason: "3d_weekly_limit",
    };
  }

  return { allowed: true };
}

export function record3DGeneration(user?: PlanUser | null) {
  const usage = getFreshUsage(user);

  if (isPaidUser(user)) {
    usage.paid3DGenerationCountForDate =
      Number(usage.paid3DGenerationCountForDate || 0) + 1;
    usage.last3DGenerationDate = getLocalDateKey();
  } else {
    usage.free3DGenerationCountForWeek =
      Number(usage.free3DGenerationCountForWeek || 0) + 1;
    usage.last3DGenerationWeek = getWeekKey();
  }

  writeUsage(user, usage);
}

export function getCategoryUploadCount(user: PlanUser | null | undefined, category: string) {
  const usage = getFreshUsage(user);
  return Number(usage.uploadCountsByCategory?.[category.toLowerCase()] || 0);
}

export function getClosetStorageUsed(
  user?: PlanUser | null,
  closetItems?: TemporaryClosetItem[]
) {
  if (closetItems) {
    return closetItems.reduce((total, item) => total + Number(item.fileSize || 0), 0);
  }

  return Number(getFreshUsage(user).closetStorageUsedBytes || 0);
}

export function isFileWithinUploadLimit(file: Pick<File, "size"> | ClothingFileMeta) {
  return Number(file.size || 0) <= planLimits.maxUploadBytes;
}

export function isClosetWithinStorageLimit(
  user: PlanUser | null | undefined,
  newFileSize: number,
  closetItems?: TemporaryClosetItem[]
) {
  return getClosetStorageUsed(user, closetItems) + newFileSize <= planLimits.closetStorageBytes;
}

export function canUploadClothing(
  user: PlanUser | null | undefined,
  category: string,
  file: Pick<File, "size"> | ClothingFileMeta,
  closetItems?: TemporaryClosetItem[]
): LimitResult {
  if (!isFileWithinUploadLimit(file)) {
    return {
      allowed: false,
      message: "Each clothing upload must be 3 MB or smaller.",
      reason: "file_size",
    };
  }

  if (!isClosetWithinStorageLimit(user, Number(file.size || 0), closetItems)) {
    return {
      allowed: false,
      message: "Your closet storage limit is 300 MB. Delete items before uploading more.",
      reason: "closet_storage",
    };
  }

  if (!isPaidUser(user)) {
    const count = getCategoryUploadCount(user, category);
    if (count >= planLimits.freeUploadsPerCategory) {
      return {
        allowed: false,
        message: `Free users can upload ${planLimits.freeUploadsPerCategory} ${category.toLowerCase()} items per day.`,
        nextResetAt: getNextFreeResetTime(user),
        reason: "category_upload_limit",
      };
    }
  }

  return { allowed: true };
}

export function recordClothingUpload(
  user: PlanUser | null | undefined,
  category: string,
  fileMeta: ClothingFileMeta
) {
  const usage = getFreshUsage(user);
  const categoryKey = category.toLowerCase();

  usage.closetStorageUsedBytes =
    Number(usage.closetStorageUsedBytes || 0) + Number(fileMeta.size || 0);

  if (!isPaidUser(user)) {
    usage.uploadCountsByCategory = {
      ...(usage.uploadCountsByCategory || {}),
      [categoryKey]: Number(usage.uploadCountsByCategory?.[categoryKey] || 0) + 1,
    };
    usage.uploadCountsDate = getLocalDateKey();
    usage.freeTemporaryClosetCreatedAt =
      usage.freeTemporaryClosetCreatedAt || new Date().toISOString();
  }

  writeUsage(user, usage);
}

export function expireFreeTemporaryClosetItems<T extends TemporaryClosetItem>(
  user?: PlanUser | null,
  closetItems: T[] = []
) {
  if (isPaidUser(user)) return closetItems;

  const now = Date.now();
  return closetItems.filter((item) => {
    if (!item.temporary) return true;
    if (!item.expiresAt) return false;
    return new Date(item.expiresAt).getTime() > now;
  });
}

export function getNextFreeResetTime(user?: PlanUser | null) {
  const usage = getFreshUsage(user);
  const createdAt = usage.freeTemporaryClosetCreatedAt
    ? new Date(usage.freeTemporaryClosetCreatedAt)
    : new Date();
  const reset = new Date(createdAt.getTime() + 24 * 60 * 60 * 1000);
  return reset.getTime() > Date.now() ? reset : getTomorrowStart();
}

export function getPlanUsageSnapshot(user?: PlanUser | null) {
  const usage = getFreshUsage(user);

  return {
    closetStorageUsedBytes: Number(usage.closetStorageUsedBytes || 0),
    free3DGenerationCountForWeek: Number(usage.free3DGenerationCountForWeek || 0),
    paid3DGenerationCountForDate: Number(usage.paid3DGenerationCountForDate || 0),
    twoDGenerationCountForDate: Number(usage.twoDGenerationCountForDate || 0),
    uploadCountsByCategory: usage.uploadCountsByCategory || {},
  };
}
