import type { Metadata } from "next";
import Link from "next/link";

import {
  getSiteUrl,
  parseShareData,
  resolveOgImageUrl,
} from "@/lib/share-link";
import { readShareRecord } from "@/lib/share-store";

import { SharePreviewClient } from "./SharePreviewClient";

type SharePageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const SITE_NAME = "Wardrobe AI Studio";

// Unique, server-rendered metadata per shared wardrobe. Runs on the server
// before the HTML is sent, so social crawlers see real Open Graph/Twitter tags.
export async function generateMetadata({
  params,
  searchParams,
}: SharePageProps): Promise<Metadata> {
  const { id } = await params;
  // Prefer the server-side record (clean link). Fall back to the encoded query
  // string for older self-contained links.
  const data = (await readShareRecord(id)) || parseShareData(id, await searchParams);
  const baseUrl = getSiteUrl();
  const ogImage = resolveOgImageUrl(data, baseUrl);
  const canonical = `${baseUrl}/share/${encodeURIComponent(id)}`;

  return {
    metadataBase: new URL(baseUrl),
    title: data.title,
    description: data.description,
    alternates: { canonical },
    openGraph: {
      type: "website",
      url: canonical,
      siteName: SITE_NAME,
      title: data.title,
      description: data.description,
      images: [{ url: ogImage, width: 1200, height: 630, alt: data.title }],
    },
    twitter: {
      card: "summary_large_image",
      title: data.title,
      description: data.description,
      images: [ogImage],
    },
  };
}

const FEATURES = [
  "Upload your own clothing",
  "Instant 2D outfit previews",
  "Generate full-body 3D models",
];

export default async function SharePreviewPage({
  params,
  searchParams,
}: SharePageProps) {
  const { id } = await params;
  const data = (await readShareRecord(id)) || parseShareData(id, await searchParams);
  const kindLabel = data.kind === "3d" ? "3D model" : "2D preview";

  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#eef2ee] via-[#f4f7f3] to-[#e7efe8] px-4 py-6 text-zinc-950 sm:px-6 lg:py-10">
      <section className="grid w-full max-w-6xl gap-6 overflow-hidden rounded-3xl border border-zinc-200 bg-white p-4 shadow-2xl shadow-zinc-950/10 sm:p-6 lg:grid-cols-[1.35fr_1fr] lg:gap-8 lg:p-8">
        {/* Focal point: the generated model / look */}
        <div className="order-1 lg:order-none">
          <SharePreviewClient
            id={id}
            kind={data.kind}
            imageUrl={data.imageUrl}
            modelUrl={data.modelUrl}
            title={data.title}
          />
        </div>

        {/* Wardrobe information, immediately visible beside the preview */}
        <div className="order-2 flex flex-col lg:order-none lg:py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-black uppercase tracking-[0.2em] text-emerald-700">
              Shared {kindLabel}
            </span>
          </div>

          <h1 className="mt-4 text-3xl font-black leading-[1.05] tracking-tight sm:text-4xl xl:text-5xl">
            {data.title}
          </h1>

          <p className="mt-3 text-sm font-semibold leading-6 text-zinc-600 sm:text-base">
            {data.description}
          </p>

          <ul className="mt-5 grid gap-2 sm:grid-cols-1">
            {FEATURES.map((feature) => (
              <li
                key={feature}
                className="flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-[#f7faf6] px-3.5 py-2.5 text-sm font-bold text-zinc-800"
              >
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-emerald-600 text-[11px] font-black text-white">
                  ✓
                </span>
                {feature}
              </li>
            ))}
          </ul>

          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center lg:mt-auto">
            <Link
              className="inline-flex flex-1 items-center justify-center rounded-2xl bg-zinc-950 px-6 py-3.5 text-sm font-black text-white transition hover:bg-zinc-800 active:translate-y-px"
              href="/"
            >
              Try Wardrobe AI
            </Link>
            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-zinc-400">
              ID&nbsp;<span className="text-zinc-500">{id.slice(0, 8)}</span>
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
