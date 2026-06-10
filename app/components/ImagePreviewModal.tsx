"use client";

import { useEffect } from "react";
import { Bookmark, Box, Download, Share2, X } from "lucide-react";
import { isRenderableImageUrl } from "@/lib/image-url";

/**
 * Reusable in-app lightbox for viewing any 2D result larger. Used by the 2D
 * preview gallery ("View 2D Model") and by 3D job cards to show the original
 * 2D source image — never opens raw image URLs in a new tab.
 *
 * Closes on backdrop click, the X button, or Escape. Page scroll is locked
 * while open and restored on close. Refuses to render with an invalid image
 * URL so a broken card can never produce a blank modal.
 */
export function ImagePreviewModal({
  isOpen,
  imageUrl,
  eyebrow = "Wardrobe AI",
  title,
  subtitle,
  onClose,
  onDownload,
  onShare,
  onSaveOutfit,
  saveOutfitLabel = "Save Outfit",
  onGenerate3D,
  generate3DBusy = false,
}: {
  isOpen: boolean;
  imageUrl: string;
  /** Small uppercase label above the title, matching the app's card headers. */
  eyebrow?: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
  onDownload?: () => void;
  onShare?: () => void;
  /** Premium Saved Outfits action; omit when the source look is unknown. */
  onSaveOutfit?: () => void;
  saveOutfitLabel?: string;
  /** Omit to hide the Generate 3D action (e.g. when opened from a 3D result). */
  onGenerate3D?: () => void;
  generate3DBusy?: boolean;
}) {
  const canRender = isOpen && isRenderableImageUrl(imageUrl);

  useEffect(() => {
    if (!canRender) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    // Lock page scroll behind the modal; restore the previous value on close so
    // the page scrolls normally again (including on iOS Safari).
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [canRender, onClose]);

  if (!canRender) return null;

  // On mobile the actions form a 2-column grid; when the count is odd, Close
  // (always last) spans the full row so no button is a lonely half-width
  // orphan. On sm+ the grid relaxes into a centered row.
  const actionCount =
    [onDownload, onShare, onSaveOutfit, onGenerate3D].filter(Boolean).length + 1;
  const closeSpansRow = actionCount % 2 === 1;

  return (
    <div
      aria-label={title}
      aria-modal="true"
      role="dialog"
      className="image-preview-backdrop fixed inset-0 z-[80] grid place-items-center bg-zinc-950/70 px-3 py-4 backdrop-blur-md sm:px-6"
      onClick={onClose}
    >
      <div
        className="image-preview-panel flex max-h-[90dvh] w-full max-w-[min(90vw,860px)] flex-col overflow-hidden rounded-2xl border border-white/20 bg-[#f7f8f3] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-200 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-black uppercase tracking-[0.22em] text-emerald-700">
              {eyebrow}
            </p>
            <p className="mt-0.5 truncate text-lg font-black tracking-tight">{title}</p>
            {subtitle ? (
              <p className="truncate text-xs font-bold text-zinc-500">{subtitle}</p>
            ) : null}
          </div>
          <button
            aria-label="Close preview"
            className="grid h-10 w-10 flex-none place-items-center rounded-xl border border-zinc-200 bg-white text-zinc-600 shadow-sm transition hover:border-zinc-300 active:translate-y-px"
            onClick={onClose}
            type="button"
          >
            <X size={16} />
          </button>
        </div>

        {/* Dark media stage, matching the app's other media surfaces (3D viewer,
            job previews), so the generated photo reads as the hero. */}
        <div className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-zinc-950 p-3 sm:p-5">
          <img
            src={imageUrl}
            alt={title}
            className="max-h-[62dvh] max-w-full rounded-xl object-contain shadow-2xl"
          />
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-zinc-200 px-4 py-3 sm:flex sm:flex-wrap sm:items-center sm:justify-center sm:px-5">
          {onDownload && (
            <button
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-black transition hover:border-zinc-300 active:translate-y-px"
              onClick={onDownload}
              type="button"
            >
              <Download size={14} />
              Download
            </button>
          )}
          {onShare && (
            <button
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-black transition hover:border-zinc-300 active:translate-y-px"
              onClick={onShare}
              type="button"
            >
              <Share2 size={14} />
              Share
            </button>
          )}
          {onSaveOutfit && (
            <button
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-black transition hover:border-zinc-300 active:translate-y-px"
              onClick={onSaveOutfit}
              type="button"
            >
              <Bookmark size={14} />
              {saveOutfitLabel}
            </button>
          )}
          {onGenerate3D && (
            <button
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-zinc-950 px-4 py-2.5 text-sm font-black text-white transition hover:bg-zinc-800 active:translate-y-px disabled:opacity-60"
              disabled={generate3DBusy}
              onClick={onGenerate3D}
              type="button"
            >
              <Box size={14} />
              {generate3DBusy ? "Generating 3D..." : "Generate 3D Model"}
            </button>
          )}
          <button
            className={`inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-black text-zinc-600 transition hover:border-zinc-300 active:translate-y-px ${
              closeSpansRow ? "col-span-2 sm:col-auto" : ""
            }`}
            onClick={onClose}
            type="button"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
