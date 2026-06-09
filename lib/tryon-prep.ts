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
import { createCompositeReferenceImage, normalizeImageToPng } from "@/lib/tripo-composite";
import {
  buildSupabaseStoragePath,
  getSupabaseAdmin,
  isDurableStorageConfigured,
  isHostedHttpsUrl,
  resolveTryonBucket,
} from "@/lib/supabase-admin";

/** Dev-only: log the storage upload plan with no secrets (path safety flags). */
function logStoragePlan(what: string, bucket: string, path: string, contentType: string): void {
  if (process.env.NODE_ENV === "production") return;
  console.log(`[tryon] ${what} → upload plan`, {
    bucket,
    path,
    startsWithSlash: path.startsWith("/"),
    hasDoubleSlash: path.includes("//"),
    containsHttpOrBlob: /https?:\/\/|blob:/i.test(path),
    bucketNameInPath: path.startsWith(`${bucket}/`),
    contentType,
  });
}

/** Dev-only: log the hosted URL's safety flags WITHOUT logging the signed token. */
function logHostedUrl(what: string, url: string): void {
  if (process.env.NODE_ENV === "production") return;
  let host = "(unparseable)";
  try {
    host = new URL(url).host;
  } catch {
    /* ignore */
  }
  console.log(`[tryon] ${what} → hosted url`, {
    isHttps: url.startsWith("https://"),
    isBlob: url.startsWith("blob:"),
    hasLocalhost: /localhost|127\.0\.0\.1/i.test(url),
    host,
  });
}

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
  const bucket = await resolveTryonBucket();
  const storagePath = buildSupabaseStoragePath({
    guestId: ownerSegment,
    type: "tryon-inputs",
    category: label,
    extension: "jpg",
  });
  logStoragePlan("tryon image", bucket, storagePath, "image/jpeg");
  const { error: uploadError } = await admin.storage
    .from(bucket)
    .upload(storagePath, buffer, { contentType: "image/jpeg", upsert: true });
  if (uploadError) {
    throw new Error(`Could not host the try-on image: ${uploadError.message}`);
  }
  const { data, error: signError } = await admin.storage
    .from(bucket)
    .createSignedUrl(storagePath, SIGNED_TTL);
  if (signError || !data?.signedUrl) {
    throw new Error("Could not create a hosted URL for the try-on image.");
  }
  if (!isHostedHttpsUrl(data.signedUrl)) {
    throw new Error("Could not create a hosted product board URL. Check Supabase Storage configuration.");
  }
  logHostedUrl("tryon image", data.signedUrl);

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

/**
 * FASHN product-to-model accepts exactly ONE `product_image` (string URL) — its
 * API has no multi-image field (verified: product_image must be a string;
 * product_images/garment_images are rejected). To still honor TWO selected
 * garments (the website composites them), this builds ONE labeled product board
 * from the refs and hosts it as the single product_image. The prompt then tells
 * the model the board contains multiple garments to wear together.
 */
export async function prepareCompositeTryOnImage(
  refs: { imageUrl: string; label: string }[],
  ownerSegment: string
): Promise<{ url: string; storagePath: string; count: number }> {
  if (!isDurableStorageConfigured()) {
    throw new Error(
      "Virtual try-on needs hosted image URLs. Configure Supabase Storage (SUPABASE_SERVICE_ROLE_KEY) so uploaded images can be hosted."
    );
  }
  const inputs: { label: string; buffer: Buffer }[] = [];
  for (const ref of refs) {
    if (!ref.imageUrl || ref.imageUrl.startsWith("blob:")) continue;
    const raw = await getImageBuffer(ref.imageUrl, ref.label);
    inputs.push({ label: ref.label, buffer: await normalizeImageToPng(raw) });
  }
  if (!inputs.length) {
    throw new Error("No usable images to build the product board (re-upload the references).");
  }

  const composite = await createCompositeReferenceImage(inputs); // labeled PNG board, short side >=512
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Storage client unavailable for virtual try-on.");
  const bucket = await resolveTryonBucket();
  const storagePath = buildSupabaseStoragePath({
    guestId: ownerSegment,
    type: "product-boards",
    extension: "png",
  });
  logStoragePlan("product board", bucket, storagePath, "image/png");
  const { error: uploadError } = await admin.storage
    .from(bucket)
    .upload(storagePath, composite, { contentType: "image/png", upsert: true });
  if (uploadError) {
    throw new Error(`Could not host the product board: ${uploadError.message}`);
  }
  const { data, error: signError } = await admin.storage
    .from(bucket)
    .createSignedUrl(storagePath, SIGNED_TTL);
  if (signError || !data?.signedUrl) {
    throw new Error("Could not create a hosted URL for the product board.");
  }
  if (!isHostedHttpsUrl(data.signedUrl)) {
    throw new Error("Could not create a hosted product board URL. Check Supabase Storage configuration.");
  }
  logHostedUrl("product board", data.signedUrl);
  return { url: data.signedUrl, storagePath, count: inputs.length };
}
