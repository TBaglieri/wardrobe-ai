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
          background:
            "radial-gradient(900px 500px at 12% -8%, rgba(242,238,227,0.08), transparent 60%), radial-gradient(700px 480px at 92% 110%, rgba(200,250,61,0.10), transparent 55%), #0b0b0e",
          color: "#f2eee3",
          fontFamily: "Georgia, serif",
        }}
      >
        <div
          style={{
            display: "flex",
            fontSize: 24,
            letterSpacing: 8,
            textTransform: "uppercase",
            fontWeight: 700,
            color: "#c8fa3d",
            fontFamily: "monospace",
          }}
        >
          Wardrobe—AI · Shared {kind}
        </div>
        <div
          style={{
            display: "flex",
            fontSize: 88,
            fontWeight: 700,
            fontStyle: "italic",
            lineHeight: 1.02,
            maxWidth: "940px",
            letterSpacing: -2,
          }}
        >
          {title}
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
            borderTop: "1px solid rgba(242,238,227,0.18)",
            paddingTop: "28px",
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 26,
              fontWeight: 500,
              color: "rgba(242,238,227,0.6)",
              fontFamily: "sans-serif",
            }}
          >
            Build your AI wardrobe — 2D looks, campaign shots, 3D models.
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 22,
              letterSpacing: 6,
              textTransform: "uppercase",
              color: "rgba(242,238,227,0.45)",
              fontFamily: "monospace",
            }}
          >
            The Studio
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630 }
  );
}
