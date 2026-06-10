"use client";

/**
 * Midnight Atelier layout shell components.
 *
 * Presentational only — they receive state/handlers as props so all business
 * logic stays in app/page.tsx. These define the app's new skeleton:
 *
 *   ModeRail          — floating icon rail (desktop left / mobile bottom dock)
 *   WorkspaceShell    — wardrobe / fitting-room / inspector 3-pane grid
 *   StepBar           — mobile guided-flow segmented control
 *   PremiumEmptyState — cinematic empty placeholders
 *   UsageBadge        — compact plan counters
 *   InspectorSection  — labeled group inside the right inspector
 */

import type { ComponentType, ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";

export type ModeDef<Id extends string = string> = {
  id: Id;
  label: string;
  icon: ComponentType<{ size?: number | string; className?: string }>;
};

/**
 * Floating mode switcher. Desktop: a vertical glass rail pinned to the left
 * edge of the workspace. Mobile: a bottom dock with safe-area padding. The
 * active halo slides between modes via a shared layoutId per variant.
 */
export function ModeRail<Id extends string>({
  modes,
  active,
  onSelect,
  badges,
  variant,
}: {
  modes: Array<ModeDef<Id>>;
  active: Id;
  onSelect: (id: Id) => void;
  /** Optional count badge per mode id (e.g. unread finished 3D renders). */
  badges?: Partial<Record<Id, number>>;
  variant: "desktop" | "mobile";
}) {
  const reduced = useReducedMotion();

  if (variant === "desktop") {
    return (
      <nav
        aria-label="Studio modes"
        className="rail-glass sticky top-[76px] hidden w-[92px] shrink-0 flex-col items-stretch gap-1 self-start rounded-2xl p-2 lg:flex"
      >
        {modes.map(({ id, label, icon: Icon }) => {
          const isActive = active === id;
          const badge = badges?.[id] || 0;
          return (
            <button
              key={id}
              className={`relative flex flex-col items-center gap-1.5 rounded-xl px-1 py-3 transition ${
                isActive ? "text-ink" : "text-bone/55 hover:text-bone"
              }`}
              onClick={() => onSelect(id)}
              type="button"
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
            >
              {isActive && (
                <motion.span
                  layoutId="mode-rail-halo"
                  className="glow-gold absolute inset-0 rounded-xl bg-gold"
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 450, damping: 38 }
                  }
                />
              )}
              <span className="relative z-10">
                <Icon size={18} />
              </span>
              <span className="font-hud relative z-10 text-center text-[8px] leading-tight">
                {label}
              </span>
              {badge > 0 && (
                <span className="font-hud absolute right-1.5 top-1.5 z-20 grid h-4 min-w-4 place-items-center rounded-full bg-lav px-1 text-[8px] text-ink">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    );
  }

  return (
    <nav
      aria-label="Studio modes"
      className="rail-glass pb-safe fixed inset-x-3 bottom-3 z-40 rounded-2xl lg:hidden"
    >
      <div className="flex items-stretch justify-between px-1 py-1.5">
        {modes.map(({ id, label, icon: Icon }) => {
          const isActive = active === id;
          const badge = badges?.[id] || 0;
          return (
            <button
              key={id}
              className={`relative flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl px-0.5 py-2 transition ${
                isActive ? "text-ink" : "text-bone/55"
              }`}
              onClick={() => onSelect(id)}
              type="button"
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
            >
              {isActive && (
                <motion.span
                  layoutId="mode-dock-halo"
                  className="absolute inset-0 rounded-xl bg-gold"
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 450, damping: 38 }
                  }
                />
              )}
              <span className="relative z-10">
                <Icon size={17} />
              </span>
              <span className="font-hud relative z-10 max-w-full truncate text-[7px] leading-none">
                {label}
              </span>
              {badge > 0 && (
                <span className="font-hud absolute right-1 top-0.5 z-20 grid h-4 min-w-4 place-items-center rounded-full bg-lav px-1 text-[8px] text-ink">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * The desktop fitting-room grid: wardrobe drawer / dominant center stage /
 * styling inspector. Hidden below lg — mobile uses the guided StepBar flow.
 */
export function WorkspaceShell({
  wardrobe,
  stage,
  inspector,
}: {
  wardrobe: ReactNode;
  stage: ReactNode;
  inspector: ReactNode;
}) {
  return (
    <div className="hidden gap-4 lg:grid lg:grid-cols-[290px_minmax(0,1fr)_310px] xl:grid-cols-[320px_minmax(0,1fr)_344px]">
      <div className="min-w-0 lg:sticky lg:top-[76px] lg:max-h-[calc(100dvh-96px)] lg:self-start lg:overflow-y-auto lg:pr-0.5">
        {wardrobe}
      </div>
      <div className="min-w-0">{stage}</div>
      <div className="min-w-0 lg:sticky lg:top-[76px] lg:max-h-[calc(100dvh-96px)] lg:self-start lg:overflow-y-auto lg:pr-0.5">
        {inspector}
      </div>
    </div>
  );
}

/** Mobile guided flow: segmented step control with a sliding active pill. */
export function StepBar({
  steps,
  active,
  onSelect,
}: {
  steps: string[];
  active: number;
  onSelect: (index: number) => void;
}) {
  const reduced = useReducedMotion();
  return (
    <div
      className="rail-glass grid gap-1 rounded-2xl p-1"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map((step, index) => {
        const isActive = index === active;
        return (
          <button
            key={step}
            className={`relative rounded-xl px-1 py-2.5 transition ${
              isActive ? "text-ink" : "text-bone/55"
            }`}
            onClick={() => onSelect(index)}
            type="button"
            aria-current={isActive ? "step" : undefined}
          >
            {isActive && (
              <motion.span
                layoutId="fitting-step-pill"
                className="absolute inset-0 rounded-xl bg-gold"
                transition={
                  reduced
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 460, damping: 38 }
                }
              />
            )}
            <span className="font-hud relative z-10 block text-[8px] leading-none">
              Step {index + 1}
            </span>
            <span className="relative z-10 mt-1 block text-[11px] font-bold leading-none">
              {step}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Cinematic empty state — a lit, waiting dressing room instead of plain
 * "nothing here yet" text.
 */
export function PremiumEmptyState({
  icon,
  eyebrow,
  title,
  sub,
  children,
  className = "",
}: {
  icon?: ReactNode;
  eyebrow?: string;
  title: string;
  sub?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`relative grid place-items-center overflow-hidden px-6 py-10 text-center ${className}`}
    >
      <div className="absolute inset-0 studio-grid opacity-40" aria-hidden />
      <div
        className="pointer-events-none absolute left-1/2 top-0 h-56 w-72 -translate-x-1/2 rounded-full bg-lav/[0.07] blur-3xl"
        aria-hidden
      />
      <div className="relative max-w-sm">
        {icon && <div className="mx-auto mb-3 w-fit text-gold">{icon}</div>}
        {eyebrow && <p className="font-hud text-[9px] text-lav">{eyebrow}</p>}
        <p className="font-display mt-2 text-2xl italic leading-tight text-bone">
          {title}
        </p>
        {sub && (
          <p className="mt-2 text-sm font-medium leading-6 text-bone/50">{sub}</p>
        )}
        {children && <div className="mt-4">{children}</div>}
      </div>
    </div>
  );
}

/** Compact plan counter chip for the wardrobe drawer / inspector. */
export function UsageBadge({
  label,
  value,
  accent = false,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className="well flex items-center justify-between gap-2 px-3 py-2">
      <span className="font-hud text-[8px] text-bone/45">{label}</span>
      <span
        className={`font-hud text-[9px] ${accent ? "text-gold" : "text-bone/75"}`}
      >
        {value}
      </span>
    </div>
  );
}

/** Labeled group inside the right styling inspector. */
export function InspectorSection({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border-b border-[var(--line)] px-4 py-4 last:border-b-0 sm:px-5">
      <div className="flex items-center justify-between gap-2">
        <p className="font-hud text-[9px] text-bone/50">{title}</p>
        {action}
      </div>
      {hint && (
        <p className="mt-1 text-[11px] font-medium leading-4 text-bone/40">{hint}</p>
      )}
      <div className="mt-3">{children}</div>
    </section>
  );
}
