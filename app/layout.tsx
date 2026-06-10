import type { Metadata, Viewport } from "next";
import { Fraunces } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { getSiteUrl } from "@/lib/share-link";

// Editorial display serif for studio headlines + the wordmark (used through
// the .font-display utility in globals.css). Self-hosted by next/font.
const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: "Wardrobe AI Studio",
  description:
    "AI fashion studio — try outfits on AI models, turn product photos into model shots, and build 3D models from finished looks.",
};

// Mobile-safe viewport: scale to device width and extend under the iPhone
// safe-area (notch / home indicator) so sticky bars can pad with env(safe-area-*).
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`h-full antialiased ${fraunces.variable}`}>
      <body className="min-h-full flex flex-col">
        {children}
        <Script
          type="module"
          src="https://unpkg.com/@google/model-viewer/dist/model-viewer.min.js"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
