/**
 * Self-contained share links.
 *
 * Why this exists: share data used to be written to `localStorage`, which is
 * invisible to the server. `generateMetadata` runs on the server and social
 * crawlers (iMessage, Discord, Slack, WhatsApp, X, …) only read the raw HTML
 * response — neither can see `localStorage`, so rich previews were impossible.
 *
 * Instead we encode everything a preview needs into the share URL itself. The
 * server can then read it from `searchParams` to (a) render unique Open Graph /
 * Twitter tags in the initial HTML and (b) render the page without any client
 * round-trip. No database required, and it works identically on localhost and
 * in production.
 *
 * Only real, publicly fetchable `http(s)` URLs are encoded for the image/model —
 * crawlers must fetch `og:image` over HTTP, so base64/blob URLs are useless as
 * previews and are dropped (we fall back to a branded generated card instead).
 */

export type ShareKind = "2d" | "3d";

export type ShareData = {
  id: string;
  kind: ShareKind;
  /** 2D preview / Open Graph image — must be an absolute http(s) URL. */
  imageUrl?: string;
  /** glTF/GLB model for the interactive 3D viewer. */
  modelUrl?: string;
  title: string;
  description: string;
};

export const SHARE_DEFAULT_TITLE = "Build your AI wardrobe.";
export const SHARE_DEFAULT_DESCRIPTION =
  "An AI-generated wardrobe preview. Create your own looks with uploaded clothing, 2D outfit previews, and 3D model generation.";

/** True only for absolute http(s) URLs that a crawler can fetch. */
export function isHttpUrl(value?: string | null): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim());
}

function clamp(value: string, max: number): string {
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/**
 * Resolve the site origin for absolute metadata URLs. Prefers an explicit
 * env override, then the Vercel deployment URL, then localhost. (On the client,
 * prefer `window.location.origin` when building a link to share.)
 */
export function getSiteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

/** Build the relative `/share/<id>?…` path that carries the preview data. */
export function buildSharePath(input: {
  id: string;
  kind: ShareKind;
  imageUrl?: string;
  modelUrl?: string;
  title?: string;
  description?: string;
}): string {
  const params = new URLSearchParams();
  params.set("k", input.kind);
  if (isHttpUrl(input.imageUrl)) params.set("i", input.imageUrl);
  if (isHttpUrl(input.modelUrl)) params.set("m", input.modelUrl);
  if (input.title) params.set("t", clamp(input.title, 70));
  if (input.description) params.set("d", clamp(input.description, 200));
  const query = params.toString();
  return `/share/${encodeURIComponent(input.id)}${query ? `?${query}` : ""}`;
}

type SearchParamRecord = Record<string, string | string[] | undefined>;

/** Decode share data from the route id + query string (server-side). */
export function parseShareData(id: string, searchParams: SearchParamRecord): ShareData {
  const read = (key: string): string | undefined => {
    const value = searchParams[key];
    return Array.isArray(value) ? value[0] : value;
  };

  const kind: ShareKind = read("k") === "3d" ? "3d" : "2d";
  const image = read("i");
  const model = read("m");

  return {
    id,
    kind,
    imageUrl: isHttpUrl(image) ? image : undefined,
    modelUrl: isHttpUrl(model) ? model : undefined,
    title: (read("t") || SHARE_DEFAULT_TITLE).slice(0, 120),
    description: (read("d") || SHARE_DEFAULT_DESCRIPTION).slice(0, 300),
  };
}

/**
 * Choose the Open Graph image following the required priority:
 *   1. the real generated render (3D source render or 2D render), when it is a
 *      publicly fetchable http(s) URL;
 *   2. otherwise a branded, dynamically generated fallback card.
 * Never a static placeholder when a real asset is available.
 */
export function resolveOgImageUrl(data: ShareData, baseUrl: string): string {
  if (isHttpUrl(data.imageUrl)) return data.imageUrl;
  const params = new URLSearchParams({ t: data.title, k: data.kind });
  return `${baseUrl.replace(/\/+$/, "")}/api/og?${params.toString()}`;
}
