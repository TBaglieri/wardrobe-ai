// Server-only module: imported exclusively by Node runtime API routes.
import sharp from "sharp";

export type CompositeInput = {
  label: string;
  buffer: Buffer;
};

const CELL = 512;
const LABEL_BAR = 56;
const GAP = 16;
const PADDING = 24;
const HEADER = 64;

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Builds a clean, labeled "reference sheet" collage from the selected category
 * uploads. This is used as a single consolidated reference image when the chosen
 * Tripo model has a lower per-request image cap than the number of garments
 * selected (e.g. flux.1_kontext_pro supports only 4 reference images), or when
 * TRIPO_USE_COMPOSITE is enabled. Returns a PNG buffer.
 */
export async function createCompositeReferenceImage(
  items: CompositeInput[]
): Promise<Buffer> {
  const usable = items.filter((item) => item.buffer?.length);

  if (usable.length === 0) {
    throw new Error("createCompositeReferenceImage requires at least one image.");
  }

  const columns = usable.length === 1 ? 1 : 2;
  const rows = Math.ceil(usable.length / columns);
  const cellWithLabel = CELL + LABEL_BAR;

  const width = PADDING * 2 + columns * CELL + (columns - 1) * GAP;
  const height =
    PADDING * 2 + HEADER + rows * cellWithLabel + (rows - 1) * GAP;

  const composites: sharp.OverlayOptions[] = [];

  for (let i = 0; i < usable.length; i += 1) {
    const item = usable[i];
    const col = i % columns;
    const row = Math.floor(i / columns);
    const left = PADDING + col * (CELL + GAP);
    const top = PADDING + HEADER + row * (cellWithLabel + GAP);

    // Normalize each garment onto a clean white cell.
    const cell = await sharp(item.buffer)
      .resize(CELL, CELL, {
        fit: "contain",
        background: { r: 255, g: 255, b: 255, alpha: 1 },
      })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .png()
      .toBuffer();

    composites.push({ input: cell, left, top });

    const labelSvg = Buffer.from(
      `<svg width="${CELL}" height="${LABEL_BAR}" xmlns="http://www.w3.org/2000/svg">
        <rect width="${CELL}" height="${LABEL_BAR}" rx="10" fill="#0f1115"/>
        <text x="20" y="${LABEL_BAR / 2 + 7}" font-family="Arial, sans-serif"
          font-size="26" font-weight="700" fill="#ffffff">${escapeXml(item.label)}</text>
      </svg>`
    );

    composites.push({ input: labelSvg, left, top: top + CELL });
  }

  const headerSvg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <text x="${PADDING}" y="${PADDING + 38}" font-family="Arial, sans-serif"
        font-size="34" font-weight="800" fill="#0f1115">Outfit reference sheet</text>
    </svg>`
  );
  composites.unshift({ input: headerSvg, left: 0, top: 0 });

  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 245, g: 246, b: 244, alpha: 1 },
    },
  })
    .composite(composites)
    .png()
    .toBuffer();
}

/**
 * Normalizes any uploaded image to a web-safe PNG and downscales it so uploads
 * stay well under Tripo's 20MB limit and avoid model-specific format issues
 * (e.g. flux.1_kontext_pro does not accept WebP input).
 */
export async function normalizeImageToPng(
  buffer: Buffer,
  maxEdge = 1280
): Promise<Buffer> {
  try {
    return await sharp(buffer)
      .rotate()
      .resize(maxEdge, maxEdge, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .png({ quality: 90 })
      .toBuffer();
  } catch (error) {
    // If sharp is unavailable for any reason, fall back to the raw bytes so the
    // generation can still proceed rather than hard-failing.
    console.error("[tripo-composite] normalizeImageToPng failed, using raw image", error);
    return buffer;
  }
}
