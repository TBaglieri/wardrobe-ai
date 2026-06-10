"use client";

/**
 * Wardrobe AI theme system — Midnight Atelier (dark) / Daylight Atelier
 * (light) / Auto.
 *
 * Auto follows the user's local clock: dark from 7 PM to 7 AM, light from
 * 7 AM to 7 PM, re-checked every minute while the app stays open.
 *
 * The resolved theme is applied as a `theme-light` class on <html> (dark is
 * the `:root` default). A tiny inline boot script in app/layout.tsx applies
 * the same class before first paint, so there is no flash and no hydration
 * mismatch (the <html> element carries suppressHydrationWarning).
 */

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Clock, Moon, Sun } from "lucide-react";

export type ThemePreference = "light" | "dark" | "auto";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "wardrobe-ai-theme";

/** Dark from 7 PM to 7 AM, light from 7 AM to 7 PM — local browser time. */
export function getAutoTheme(): ResolvedTheme {
  const hour = new Date().getHours();
  return hour >= 19 || hour < 7 ? "dark" : "light";
}

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  return preference === "auto" ? getAutoTheme() : preference;
}

function applyResolvedTheme(resolved: ResolvedTheme) {
  const root = document.documentElement;
  root.classList.toggle("theme-light", resolved === "light");
  // Keep the browser chrome (iOS Safari bar, Android address bar) in step.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", resolved === "light" ? "#f1ecdf" : "#0c0c10");
  }
}

type ThemeContextValue = {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  preference: "auto",
  resolved: "dark",
  setPreference: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Server render + first client render both use these defaults (no storage
  // read during render → no hydration mismatch); the effects below sync to the
  // stored preference immediately after mount. The page itself never flashes —
  // the layout boot script already set the html class pre-paint.
  const [preference, setPreferenceState] = useState<ThemePreference>("auto");
  const [resolved, setResolved] = useState<ResolvedTheme>("dark");

  // Load the persisted preference once on mount.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === "light" || stored === "dark" || stored === "auto") {
        setPreferenceState(stored);
      }
    } catch {
      /* storage unavailable — stay on auto */
    }
  }, []);

  // Apply + persist whenever the preference changes; in auto mode, re-check
  // the clock every minute so an open app crosses 7 AM / 7 PM correctly.
  useEffect(() => {
    const sync = () => {
      const next = resolveTheme(preference);
      setResolved(next);
      applyResolvedTheme(next);
    };
    sync();
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
    } catch {
      /* non-fatal */
    }
    if (preference !== "auto") return;
    const interval = window.setInterval(sync, 60_000);
    return () => window.clearInterval(interval);
  }, [preference]);

  return (
    <ThemeContext.Provider
      value={{ preference, resolved, setPreference: setPreferenceState }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  hint: string;
  icon: typeof Sun;
}> = [
  { value: "light", label: "Light", hint: "Daylight Atelier — always light", icon: Sun },
  { value: "dark", label: "Dark", hint: "Midnight Atelier — always dark", icon: Moon },
  { value: "auto", label: "Auto", hint: "Dark from 7 PM to 7 AM", icon: Clock },
];

/** Compact icon-only segmented control for the top bar. */
export function ThemeToggle() {
  const { preference, setPreference } = useTheme();
  const reduced = useReducedMotion();
  return (
    <div
      role="group"
      aria-label="Theme"
      className="flex items-center rounded-full border border-[var(--line)] bg-ink-3 p-0.5"
    >
      {THEME_OPTIONS.map(({ value, label, hint, icon: Icon }) => {
        const isActive = preference === value;
        return (
          <button
            key={value}
            className={`relative grid h-8 w-8 place-items-center rounded-full transition ${
              isActive ? "text-ink" : "text-bone/50 hover:text-bone"
            }`}
            onClick={() => setPreference(value)}
            type="button"
            aria-label={`${label} theme — ${hint}`}
            aria-pressed={isActive}
            title={`${label} · ${hint}`}
          >
            {isActive && (
              <motion.span
                layoutId="theme-toggle-pill"
                className="absolute inset-0 rounded-full bg-bone"
                transition={
                  reduced
                    ? { duration: 0 }
                    : { type: "spring", stiffness: 480, damping: 38 }
                }
              />
            )}
            <span className="relative z-10">
              <Icon size={13} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Labeled segmented control for the Settings page. */
export function ThemeSegmentedControl() {
  const { preference, resolved, setPreference } = useTheme();
  const reduced = useReducedMotion();
  return (
    <div>
      <div className="grid grid-cols-3 gap-1 rounded-2xl border border-[var(--line)] bg-ink-3 p-1">
        {THEME_OPTIONS.map(({ value, label, icon: Icon }) => {
          const isActive = preference === value;
          return (
            <button
              key={value}
              className={`relative rounded-xl px-2 py-3 transition ${
                isActive ? "text-ink" : "text-bone/55 hover:text-bone"
              }`}
              onClick={() => setPreference(value)}
              type="button"
              aria-pressed={isActive}
            >
              {isActive && (
                <motion.span
                  layoutId="theme-settings-pill"
                  className="absolute inset-0 rounded-xl bg-bone"
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 460, damping: 38 }
                  }
                />
              )}
              <span className="relative z-10 flex flex-col items-center gap-1.5">
                <Icon size={15} />
                <span className="text-xs font-bold">{label}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="font-hud mt-2 text-[8px] text-bone/40">
        Auto switches to dark from 7 PM–7 AM · Now:{" "}
        <span className="text-gold">
          {resolved === "dark" ? "Midnight Atelier" : "Daylight Atelier"}
        </span>
      </p>
    </div>
  );
}
