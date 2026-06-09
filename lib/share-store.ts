/**
 * SERVER-ONLY share record store.
 *
 * Why: the old approach encoded the asset URLs (incl. signed Tripo/Supabase URLs
 * with querystrings) into the share link itself — producing huge, ugly links and
 * leaking raw signed-URL text into iMessage/social previews. Instead we persist a
 * tiny JSON record server-side keyed by a short id, and the shared link is just
 * `/share/<id>`. The record holds only what a branded preview needs (public image
 * URL, optional model URL, title/description) — never the raw prompt.
 *
 * Records live as JSON in the private "wardrobe-3d-models" bucket under shares/.
 * They are read server-side (service role) by the share page + its metadata.
 */
import { randomUUID } from "node:crypto";
import { getSupabaseAdmin, SUPABASE_3D_BUCKET } from "@/lib/supabase-admin";
import {
  isHttpUrl,
  SHARE_DEFAULT_DESCRIPTION,
  SHARE_DEFAULT_TITLE,
  type ShareData,
  type ShareKind,
} from "@/lib/share-link";

const PREFIX = "shares";

function clamp(value: string | undefined, max: number, fallback: string): string {
  const trimmed = (value || "").trim();
  if (!trimmed) return fallback;
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function safeId(id: string): string {
  return (id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
}

export function newShareId(): string {
  return randomUUID().replace(/-/g, "").slice(0, 12);
}

export type ShareRecordInput = {
  kind: ShareKind;
  imageUrl?: string;
  modelUrl?: string;
  title?: string;
  description?: string;
};

/** Create a share record and return its short id, or null if storage is unavailable. */
export async function createShareRecord(input: ShareRecordInput): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;

  const id = newShareId();
  const kind: ShareKind = input.kind === "3d" ? "3d" : "2d";
  const record = {
    id,
    kind,
    // Only persist real public http(s) URLs — never base64/blob/signed-secret junk.
    imageUrl: isHttpUrl(input.imageUrl) ? input.imageUrl.trim() : undefined,
    modelUrl: isHttpUrl(input.modelUrl) ? input.modelUrl.trim() : undefined,
    title: clamp(input.title, 120, SHARE_DEFAULT_TITLE),
    description: clamp(input.description, 300, SHARE_DEFAULT_DESCRIPTION),
    createdAt: new Date().toISOString(),
  };

  const { error } = await admin.storage
    .from(SUPABASE_3D_BUCKET)
    .upload(`${PREFIX}/${id}.json`, Buffer.from(JSON.stringify(record), "utf8"), {
      contentType: "application/json",
      upsert: true,
    });
  if (error) {
    if (process.env.NODE_ENV !== "production") {
      console.log("[share] failed to store record", { message: error.message });
    }
    return null;
  }
  return id;
}

/** Read a share record by id (server-side). Returns null if missing/unreadable. */
export async function readShareRecord(id: string): Promise<ShareData | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return null;
  const safe = safeId(id);
  if (!safe) return null;

  const { data, error } = await admin.storage
    .from(SUPABASE_3D_BUCKET)
    .download(`${PREFIX}/${safe}.json`);
  if (error || !data) return null;

  try {
    const buffer = Buffer.from(await data.arrayBuffer());
    const r = JSON.parse(buffer.toString("utf8")) as Partial<ShareData>;
    return {
      id: safe,
      kind: r.kind === "3d" ? "3d" : "2d",
      imageUrl: isHttpUrl(r.imageUrl) ? r.imageUrl : undefined,
      modelUrl: isHttpUrl(r.modelUrl) ? r.modelUrl : undefined,
      title: (r.title || SHARE_DEFAULT_TITLE).slice(0, 120),
      description: (r.description || SHARE_DEFAULT_DESCRIPTION).slice(0, 300),
    };
  } catch {
    return null;
  }
}
