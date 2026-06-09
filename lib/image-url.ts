/**
 * Shared validator for image URLs we are willing to RENDER or hand to another
 * service. Dependency-free, safe in browser + server bundles.
 *
 * A renderable result image must be a real https URL (or an inline data:image)
 * — never blob:, localhost, http:, empty, or null. This prevents blank/broken
 * `<img>` cards (the browser's broken-image glyph looks like "square characters")
 * and stops invalid results from being saved or sent to 3D.
 */
export function isRenderableImageUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const u = url.trim();
  if (!u) return false;
  if (u.startsWith("data:image/")) return true; // inline preview is fine to render
  if (!u.startsWith("https://")) return false; // reject http:, blob:, file:, empty
  if (/(localhost|127\.0\.0\.1)/i.test(u)) return false;
  return true;
}
