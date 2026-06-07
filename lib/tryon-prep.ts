/**
 * SERVER-ONLY: prepare an image for PiAPI Kling Virtual Try-On.
 *
 * PiAPI needs publicly fetchable image URLs (not data:/blob:) and rejects images
 * whose short side is too small ("Short side must exceed 300 pixels"). This:
 *   1. resolves a data:/http(s) URL to bytes (getImageBuffer rejects blob:),
 *   2. upscales the short side to >= 512px (aspect preserved, no crop/stretch),
 *   3. re-encodes as JPEG under the 3MB limit,
 *   4. uploads it to Supabase Storage and returns a short-lived signed URL.
 */
import sharp from "sharp";
import { getImageBuffer } from "@/lib/tripo-client";
import {
  getSupabaseAdmin,
  isDurableStorageConfigured,
  safePathSegment,
  SUPABASE_3D_BUCKET,
} from "@/lib/supabase-admin";

const TARGET_SHORT_SIDE = 512; // comfortably above PiAPI's ~300px minimum
const MAX_BYTES = 3 * 1024 * 1024;
const SIGNED_TTL = 60 * 60; // 1h — PiAPI fetches within seconds of task creation

export type PreparedTryOnImage = {
  url: string;
  storagePath: string;
  originalWidth: number;
  originalHeight: number;
  processedWidth: number;
  processedHeight: number;
  wasUpscaled: boolean;
  bytes: number;
};

export async function prepareTryOnImage(
  imageUrl: string,
  label: string,
  ownerSegment: string
): Promise<PreparedTryOnImage> {
  if (!isDurableStorageConfigured()) {
    throw new Error(
      "Virtual try-on needs hosted image URLs. Configure Supabase Storage (SUPABASE_SERVICE_ROLE_KEY) so uploaded images can be hosted."
    );
  }
  if (imageUrl.startsWith("blob:")) {
    throw new Error("Virtual try-on cannot use a temporary blob: image URL.");
  }

  const raw = await getImageBuffer(imageUrl, label);
  const base = sharp(raw).rotate();
  const meta = await base.metadata();
  const ow = meta.width || 0;
  const oh = meta.height || 0;
  const shortSide = Math.min(ow || Infinity, oh || Infinity);

  let pipeline = sharp(raw).rotate();
  let wasUpscaled = false;
  if (shortSide && shortSide < TARGET_SHORT_SIDE) {
    // Scale the SHORT side up to the target; the other side scales proportionally
    // (omitting it preserves aspect ratio — no crop, no distortion).
    if (ow <= oh) pipeline = pipeline.resize({ width: TARGET_SHORT_SIDE, kernel: "lanczos3" });
    else pipeline = pipeline.resize({ height: TARGET_SHORT_SIDE, kernel: "lanczos3" });
    wasUpscaled = true;
  }

  // Encode as JPEG, stepping quality down until it fits the 3MB cap.
  let quality = 90;
  let buffer = await pipeline.jpeg({ quality }).toBuffer();
  while (buffer.length > MAX_BYTES && quality > 50) {
    quality -= 10;
    buffer = await sharp(buffer).jpeg({ quality }).toBuffer();
  }
  if (buffer.length > MAX_BYTES) {
    throw new Error(
      "This image could not be optimized under the 3 MB limit. Please upload a higher-quality image with a simpler background."
    );
  }
  const processed = await sharp(buffer).metadata();

  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Storage client unavailable for virtual try-on.");
  const storagePath = `tryon-inputs/${safePathSegment(ownerSegment, "guest")}/${Date.now()}-${safePathSegment(label, "img")}.jpg`;
  const { error: uploadError } = await admin.storage
    .from(SUPABASE_3D_BUCKET)
    .upload(storagePath, buffer, { contentType: "image/jpeg", upsert: true });
  if (uploadError) {
    throw new Error(`Could not host the try-on image: ${uploadError.message}`);
  }
  const { data, error: signError } = await admin.storage
    .from(SUPABASE_3D_BUCKET)
    .createSignedUrl(storagePath, SIGNED_TTL);
  if (signError || !data?.signedUrl) {
    throw new Error("Could not create a hosted URL for the try-on image.");
  }

  return {
    url: data.signedUrl,
    storagePath,
    originalWidth: ow,
    originalHeight: oh,
    processedWidth: processed.width || ow,
    processedHeight: processed.height || oh,
    wasUpscaled,
    bytes: buffer.length,
  };
}
