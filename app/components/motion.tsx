"use client";

/**
 * Shared Framer Motion primitives for the Dark Atelier UI.
 *
 * Every primitive respects `prefers-reduced-motion` (durations and distances
 * collapse to zero — content still appears, nothing is hidden behind motion).
 * Transitions stick to transform/opacity so mobile stays smooth.
 */

import { useEffect, type ReactNode } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";

/** Central motion settings, zeroed out under reduced motion. */
export function useAtelierMotion() {
  const reduced = useReducedMotion();
  return {
    reduced: Boolean(reduced),
    rise: reduced ? 0 : 14,
    pageDuration: reduced ? 0 : 0.3,
    exitDuration: reduced ? 0 : 0.16,
    stagger: reduced ? 0 : 0.055,
  };
}

/**
 * Studio page/tab transition wrapper. Used inside an <AnimatePresence
 * mode="wait"> keyed by the active page so sections cross-fade + rise instead
 * of snapping.
 */
export function AnimatedPage({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const m = useAtelierMotion();
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: m.rise, scale: m.reduced ? 1 : 0.995 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{
        opacity: 0,
        y: m.reduced ? 0 : -8,
        transition: { duration: m.exitDuration, ease: "easeIn" },
      }}
      transition={{ duration: m.pageDuration, ease: [0.22, 0.61, 0.21, 1] }}
    >
      {children}
    </motion.div>
  );
}

/** Index-staggered entrance for cards and content blocks. */
export function Reveal({
  children,
  index = 0,
  className,
  delayBase = 0.05,
}: {
  children: ReactNode;
  index?: number;
  className?: string;
  delayBase?: number;
}) {
  const m = useAtelierMotion();
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: m.rise }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: m.reduced ? 0 : 0.42,
        delay: m.reduced ? 0 : delayBase + index * m.stagger,
        ease: [0.22, 0.61, 0.21, 1],
      }}
    >
      {children}
    </motion.div>
  );
}

/** Interactive card lift: subtle rise on hover, press feedback on tap. */
export function HoverCard({
  children,
  className,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const m = useAtelierMotion();
  return (
    <motion.div
      className={className}
      onClick={onClick}
      whileHover={m.reduced ? undefined : { y: -4 }}
      whileTap={m.reduced ? undefined : { scale: 0.985 }}
      transition={{ type: "spring", stiffness: 420, damping: 32 }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Modal shell: backdrop fade + panel spring. Render inside an
 * <AnimatePresence> in the caller so the close animation plays.
 *
 * `onDismiss` (backdrop click / Escape) is optional — modals that must only
 * close through their own buttons simply omit it, matching the previous
 * behavior of the auth and upgrade modals.
 */
export function ModalShell({
  children,
  ariaLabel,
  onDismiss,
  panelClassName,
  zIndexClassName = "z-50",
}: {
  children: ReactNode;
  ariaLabel: string;
  onDismiss?: () => void;
  panelClassName: string;
  zIndexClassName?: string;
}) {
  const m = useAtelierMotion();

  // Lock page scroll while open; restore previous value on close (iOS-safe —
  // same pattern the 2D lightbox has always used).
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && onDismiss) onDismiss();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onDismiss]);

  return (
    <motion.div
      aria-label={ariaLabel}
      aria-modal="true"
      role="dialog"
      className={`fixed inset-0 ${zIndexClassName} grid place-items-center overflow-y-auto bg-black/70 px-4 py-6 backdrop-blur-md`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: m.reduced ? 0 : 0.18 }}
      onClick={onDismiss}
    >
      <motion.div
        className={panelClassName}
        initial={{ opacity: 0, y: m.reduced ? 0 : 16, scale: m.reduced ? 1 : 0.965 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: m.reduced ? 0 : 10, scale: m.reduced ? 1 : 0.97 }}
        transition={
          m.reduced
            ? { duration: 0 }
            : { type: "spring", stiffness: 360, damping: 30, mass: 0.9 }
        }
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

/** Cross-fading text swap, keyed by id (rotating fit inspiration lines). */
export function FitRotator({
  id,
  text,
  className,
}: {
  id: number | string;
  text: string;
  className?: string;
}) {
  const m = useAtelierMotion();
  return (
    <span className={`relative inline-block overflow-hidden align-bottom ${className || ""}`}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={id}
          className="inline-block"
          initial={{ opacity: 0, y: m.reduced ? 0 : 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: m.reduced ? 0 : -8 }}
          transition={{ duration: m.reduced ? 0 : 0.32, ease: "easeOut" }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Animated status chip for 3D jobs — pulsing dot while work is in flight. */
export function StatusChip({
  status,
}: {
  status: "queued" | "generating" | "texturing" | "completed" | "failed";
}) {
  const labelMap = {
    completed: "Ready",
    failed: "Failed",
    generating: "Generating",
    queued: "Queued",
    texturing: "Texturing",
  } as const;
  const active =
    status === "queued" || status === "generating" || status === "texturing";
  const tone =
    status === "completed"
      ? "border-volt/40 bg-volt/15 text-volt"
      : status === "failed"
        ? "border-danger/40 bg-danger/10 text-danger"
        : "border-[var(--line)] bg-ink-4 text-bone/80";

  return (
    <span
      className={`font-hud inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] ${tone}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          status === "completed"
            ? "bg-volt"
            : status === "failed"
              ? "bg-danger"
              : "pulse-dot bg-bone/70"
        }`}
      />
      {labelMap[status]}
      {active ? "…" : ""}
    </span>
  );
}

/**
 * Fashion-studio loading panel for generation states — shimmer stage with a
 * volt scanline and a HUD readout. Replaces plain "loading…" text.
 */
export function GeneratingPanel({
  eyebrow,
  title,
  lines,
  aspectClassName = "aspect-[4/5]",
}: {
  eyebrow: string;
  title: string;
  lines?: string[];
  aspectClassName?: string;
}) {
  return (
    <div className="panel overflow-hidden">
      <div className={`shimmer relative ${aspectClassName} w-full`}>
        <div className="scanline" />
        <div className="absolute inset-0 grid place-items-center px-6 text-center">
          <div>
            <p className="font-hud text-[10px] text-volt">{eyebrow}</p>
            <p className="font-display mt-2 text-xl italic text-bone">{title}</p>
          </div>
        </div>
      </div>
      {lines && lines.length > 0 && (
        <div className="space-y-1 border-t border-[var(--line)] p-4">
          {lines.map((line) => (
            <p key={line} className="font-hud text-[10px] text-bone/50">
              {line}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Runway ticker — content duplicated for a seamless CSS loop. */
export function Ticker({ items }: { items: string[] }) {
  const row = items.join("  ·  ");
  return (
    <div className="marquee w-full" aria-hidden>
      <div className="marquee-track gap-12">
        {[0, 1].map((copy) => (
          <span
            key={copy}
            className="font-hud whitespace-nowrap text-[10px] text-bone/35"
          >
            {row} · {row}
          </span>
        ))}
      </div>
    </div>
  );
}
