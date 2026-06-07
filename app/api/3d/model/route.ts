import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Same-origin proxy for Tripo 3D model files.
 *
 * Tripo serves completed models from signed CloudFront URLs that DO NOT send an
 * `Access-Control-Allow-Origin` header, so a browser viewer (model-viewer or
 * Three.js GLTFLoader) is blocked by CORS and the viewer ends up empty. Fetching
 * the file here (server-side, where CORS does not apply) and streaming it back
 * from our own origin lets the viewer load it normally.
 *
 * SSRF guard: only Tripo + Supabase hostnames are allowed, so this can never be
 * used to fetch arbitrary internal/external URLs. (Supabase signed URLs for the
 * durable copy are streamed through here too, keeping the viewer same-origin.)
 */
const ALLOWED_HOST_SUFFIXES = ["tripo3d.com", "tripo3d.ai", "supabase.co", "supabase.in"];

function isAllowedTripoUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  const ok = ALLOWED_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
  return ok ? url : null;
}

export async function GET(request: Request) {
  const target = isAllowedTripoUrl(new URL(request.url).searchParams.get("u") || "");
  if (!target) {
    return NextResponse.json(
      { error: "A valid Tripo model URL (?u=) is required." },
      { status: 400 }
    );
  }

  try {
    const upstream = await fetch(target.toString());
    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        { error: `Could not fetch the 3D model (upstream ${upstream.status}).` },
        { status: 502 }
      );
    }

    const path = target.pathname.toLowerCase();
    const contentType = path.endsWith(".glb")
      ? "model/gltf-binary"
      : path.endsWith(".gltf")
        ? "model/gltf+json"
        : path.endsWith(".obj")
          ? "text/plain"
          : upstream.headers.get("content-type") || "application/octet-stream";

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        // Short private cache: signed URLs expire, so don't cache long.
        "Cache-Control": "private, max-age=600",
      },
    });
  } catch (error) {
    console.error("[3d-model-proxy] fetch failed", error);
    return NextResponse.json({ error: "Failed to load the 3D model." }, { status: 502 });
  }
}
