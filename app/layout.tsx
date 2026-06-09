import type { Metadata, Viewport } from "next";
import Script from "next/script";
import "./globals.css";
import { getSiteUrl } from "@/lib/share-link";

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: "Wardrobe AI Studio",
  description: "AI wardrobe preview studio for full-body 3D outfit generation.",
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
    <html lang="en" className="h-full antialiased">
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
