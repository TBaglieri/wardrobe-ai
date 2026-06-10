import type { Metadata, Viewport } from "next";
import { Fraunces, IBM_Plex_Mono, Schibsted_Grotesk } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { getSiteUrl } from "@/lib/share-link";
import { ThemeProvider } from "@/app/components/theme";

// ATELIER type system — three voices:
//   Fraunces          → editorial luxury serif (headlines, wordmark, big numerals)
//   Schibsted Grotesk → modern body / UI voice
//   IBM Plex Mono     → studio HUD layer (eyebrows, statuses, index numbers)
// All self-hosted by next/font.
const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
  style: ["normal", "italic"],
});

const schibsted = Schibsted_Grotesk({
  subsets: ["latin"],
  variable: "--font-body",
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono-hud",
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
  themeColor: "#0b0b0e",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`h-full antialiased ${fraunces.variable} ${schibsted.variable} ${plexMono.variable}`}
    >
      <body className="min-h-full flex flex-col">
        {/* No-flash theme boot: resolve the stored preference (auto = dark
            7 PM–7 AM, local time) and set the html class BEFORE first paint.
            Mirrors components/theme.tsx — keep the two in sync. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              '(function(){try{var p=localStorage.getItem("wardrobe-ai-theme");var h=new Date().getHours();var a=(h>=19||h<7)?"dark":"light";var r=(p==="light"||p==="dark")?p:a;document.documentElement.classList.toggle("theme-light",r==="light");var m=document.querySelector(\'meta[name="theme-color"]\');if(m)m.setAttribute("content",r==="light"?"#f1ecdf":"#0c0c10");}catch(e){}})();',
          }}
        />
        <ThemeProvider>{children}</ThemeProvider>
        <Script
          type="module"
          src="https://unpkg.com/@google/model-viewer/dist/model-viewer.min.js"
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
