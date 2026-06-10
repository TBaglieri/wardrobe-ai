/**
 * SERVER-ONLY helper: host a generated image buffer in Supabase Storage and
 * return a signed https URL. Mirrors the battle-tested upload pattern in
 * lib/tryon-prep.ts (bucket fallback + self-diagnosing errors, no secrets),
 * with a configurable TTL so long-lived assets (saved model previews) outlive
 * short-lived ones (ghost results follow the app's 7-day media expiry).
 */
import {
  buildSupabaseStoragePath,
  getSupabaseAdmin,
  isHostedHttpsUrl,
  resolveTryonBucket,
  SUPABASE_3D_BUCKET,
} from "@/lib/supabase-admin";

export const TTL_7_DAYS = 7 * 24 * 60 * 60;
export const TTL_1_YEAR = 365 * 24 * 60 * 60;

export async function hostGeneratedImage(
  buffer: Buffer,
  opts: {
    ownerSegment: string;
    type: string; // e.g. "model-previews" | "ghost-results"
    extension: "png" | "jpg" | "webp";
    contentType: string;
    ttlSeconds: number;
  }
): Promise<{ url: string; storagePath: string; bucket: string }> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Storage client unavailable.");

  const resolved = await resolveTryonBucket();
  const buckets = resolved === SUPABASE_3D_BUCKET ? [resolved] : [resolved, SUPABASE_3D_BUCKET];
  const errors: string[] = [];

  for (const bucket of buckets) {
    const storagePath = buildSupabaseStoragePath({
      guestId: opts.ownerSegment,
      type: opts.type,
      extension: opts.extension,
    });
    const { error: uploadError } = await admin.storage
      .from(bucket)
      .upload(storagePath, buffer, { contentType: opts.contentType, upsert: true });
    if (uploadError) {
      errors.push(`${bucket}: ${uploadError.message}`);
      continue;
    }
    const { data, error: signError } = await admin.storage
      .from(bucket)
      .createSignedUrl(storagePath, opts.ttlSeconds);
    if (signError || !data?.signedUrl || !isHostedHttpsUrl(data.signedUrl)) {
      errors.push(`${bucket}: could not sign (${signError?.message || "no url"})`);
      continue;
    }
    return { url: data.signedUrl, storagePath, bucket };
  }

  throw new Error(`Hosting the generated image failed: ${errors.join(" | ")}`);
}

/** Decode a data: URL or fetch an https URL into a Buffer (server-side). */
export async function imageInputToBuffer(input: string): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  const value = (input || "").trim();
  if (value.startsWith("data:")) {
    const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(value);
    if (!match) throw new Error("Unreadable inline image.");
    const contentType = match[1] || "image/png";
    const data = match[3] || "";
    const buffer = match[2]
      ? Buffer.from(data, "base64")
      : Buffer.from(decodeURIComponent(data), "utf8");
    if (!buffer.length) throw new Error("Empty inline image.");
    return { buffer, contentType };
  }
  if (value.startsWith("https://")) {
    const res = await fetch(value);
    if (!res.ok) throw new Error(`Could not fetch reference image (${res.status}).`);
    const contentType = res.headers.get("content-type") || "image/png";
    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length) throw new Error("Fetched reference image is empty.");
    return { buffer, contentType };
  }
  throw new Error("Reference images must be uploaded files or hosted https images.");
}
