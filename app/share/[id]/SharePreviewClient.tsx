"use client";

import { useEffect, useState } from "react";

import type { ShareKind } from "@/lib/share-link";

type Props = {
  id: string;
  kind: ShareKind;
  imageUrl?: string;
  modelUrl?: string;
  title: string;
};

type LegacyPayload = {
  assetUrl?: string;
  kind?: ShareKind;
};

const PREVIEW_CLASSES =
  "relative aspect-[4/5] max-h-[68vh] min-h-[320px] w-full overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-950 lg:aspect-auto lg:h-full lg:min-h-[440px]";

/**
 * Renders the shared asset as the page's focal point. Preview data arrives as
 * props from the server (decoded from the share URL). For legacy links created
 * before self-contained URLs — which only exist in the creator's own browser —
 * we fall back to localStorage so those still render for that user.
 */
export function SharePreviewClient({ id, kind, imageUrl, modelUrl, title }: Props) {
  const [legacy, setLegacy] = useState<LegacyPayload | null>(null);

  const hasServerAsset = Boolean(imageUrl || modelUrl);

  useEffect(() => {
    if (hasServerAsset) return;
    try {
      const saved = window.localStorage.getItem(`wardrobe-ai-share-${id}`);
      if (saved) setLegacy(JSON.parse(saved) as LegacyPayload);
    } catch {
      setLegacy(null);
    }
  }, [id, hasServerAsset]);

  const legacyIsModel =
    legacy?.kind === "3d" ||
    (legacy?.assetUrl ? /\.(glb|gltf)(\?.*)?$/i.test(legacy.assetUrl) : false);

  const resolvedModel = modelUrl || (legacyIsModel ? legacy?.assetUrl : undefined);
  const resolvedImage = imageUrl || (!legacyIsModel ? legacy?.assetUrl : undefined);

  if (resolvedModel) {
    return (
      <div className={PREVIEW_CLASSES}>
        <model-viewer
          auto-rotate
          camera-controls
          className="h-full w-full bg-zinc-950"
          exposure="1"
          shadow-intensity="0.45"
          src={resolvedModel}
        />
        {resolvedImage ? (
          <img
            alt=""
            aria-hidden
            className="pointer-events-none absolute bottom-3 right-3 h-16 w-16 rounded-lg border border-white/20 object-cover opacity-90"
            src={resolvedImage}
          />
        ) : null}
      </div>
    );
  }

  if (resolvedImage) {
    return (
      <div className={PREVIEW_CLASSES}>
        <img
          alt={title}
          className="h-full w-full object-cover"
          src={resolvedImage}
        />
      </div>
    );
  }

  return (
    <div className={`${PREVIEW_CLASSES} grid place-items-center bg-[#0b0f0c] px-6`}>
      <div className="text-center">
        <p className="text-sm font-black text-white">Preview unavailable</p>
        <p className="mx-auto mt-2 max-w-xs text-sm font-semibold leading-6 text-zinc-400">
          This wardrobe link doesn’t include a saved render. Create your own look
          to generate a shareable preview.
        </p>
      </div>
    </div>
  );
}
