import { ImageResponse } from "next/og";

import { SHARE_DEFAULT_TITLE } from "@/lib/share-link";

export const runtime = "nodejs";

/**
 * Branded fallback Open Graph card, generated on the fly. Used only when a share
 * has no real generated render to show (e.g. the asset is a non-public base64
 * URL). Crawlers fetch this exactly like any other og:image — it is a real PNG
 * served over HTTP, so it works in production and in every messaging client.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const title = (searchParams.get("t") || SHARE_DEFAULT_TITLE).slice(0, 90);
  const kind = searchParams.get("k") === "3d" ? "3D model" : "2D preview";

  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: "100%",
          height: "100%",
          padding: "72px",
          background: "linear-gradient(135deg, #0b0f0c 0%, #11241a 100%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            fontSize: 26,
            letterSpacing: 8,
            textTransform: "uppercase",
            fontWeight: 800,
            color: "#34d399",
          }}
        >
          Wardrobe AI · Shared {kind}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 86,
            fontWeight: 900,
            lineHeight: 1.05,
            maxWidth: "900px",
          }}
        >
          {title}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 30,
            fontWeight: 600,
            color: "#a7b3ac",
          }}
        >
          Build your AI wardrobe — upload clothing, preview 2D looks, generate 3D models.
        </div>
      </div>
    ),
    { width: 1200, height: 630 }
  );
}
