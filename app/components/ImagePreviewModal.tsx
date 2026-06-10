"use client";

import { useEffect } from "react";
import { Bookmark, Box, Download, Share2, X } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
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
  const reduced = useReducedMotion();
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
    <motion.div
      aria-label={title}
      aria-modal="true"
      role="dialog"
      className="fixed inset-0 z-[80] grid place-items-center bg-black/80 px-3 py-4 backdrop-blur-md sm:px-6"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduced ? 0 : 0.16 }}
      onClick={onClose}
    >
      <motion.div
        className="flex max-h-[90dvh] w-full max-w-[min(90vw,860px)] flex-col overflow-hidden rounded-2xl border border-[var(--line-strong)] bg-ink-2 shadow-[var(--shadow-modal)]"
        initial={{ opacity: 0, y: reduced ? 0 : 14, scale: reduced ? 1 : 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={
          reduced
            ? { duration: 0 }
            : { type: "spring", stiffness: 380, damping: 32, mass: 0.9 }
        }
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="font-hud text-[10px] text-gold">{eyebrow}</p>
            <p className="font-display mt-0.5 truncate text-lg italic tracking-tight text-bone">
              {title}
            </p>
            {subtitle ? (
              <p className="truncate text-xs font-medium text-bone/50">{subtitle}</p>
            ) : null}
          </div>
          <button
            aria-label="Close preview"
            className="btn-ghost grid h-10 w-10 flex-none place-items-center rounded-xl"
            onClick={onClose}
            type="button"
          >
            <X size={16} />
          </button>
        </div>

        {/* Black media stage — the generated photo reads as the hero. */}
        <div className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-black p-3 sm:p-5">
          <img
            src={imageUrl}
            alt={title}
            className="max-h-[62dvh] max-w-full rounded-xl object-contain shadow-2xl"
          />
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] px-4 py-3 sm:flex sm:flex-wrap sm:items-center sm:justify-center sm:px-5">
          {onDownload && (
            <button
              className="btn-ghost inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold"
              onClick={onDownload}
              type="button"
            >
              <Download size={14} />
              Download
            </button>
          )}
          {onShare && (
            <button
              className="btn-ghost inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold"
              onClick={onShare}
              type="button"
            >
              <Share2 size={14} />
              Share
            </button>
          )}
          {onSaveOutfit && (
            <button
              className="btn-ghost inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold"
              onClick={onSaveOutfit}
              type="button"
            >
              <Bookmark size={14} />
              {saveOutfitLabel}
            </button>
          )}
          {onGenerate3D && (
            <button
              className="btn-gold inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-60"
              disabled={generate3DBusy}
              onClick={onGenerate3D}
              type="button"
            >
              <Box size={14} />
              {generate3DBusy ? "Generating 3D..." : "Generate 3D Model"}
            </button>
          )}
          <button
            className={`btn-ghost inline-flex min-h-11 items-center justify-center rounded-xl px-4 py-2.5 text-sm font-bold text-bone/70 ${
              closeSpansRow ? "col-span-2 sm:col-auto" : ""
            }`}
            onClick={onClose}
            type="button"
          >
            Close
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
