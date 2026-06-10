"use client";

import { useEffect } from "react";
import { Check, Info, X } from "lucide-react";

export type ToastType = "success" | "error" | "info";

export type ToastState = {
  visible: boolean;
  message: string;
  subtext?: string;
  type: ToastType;
};

export const EMPTY_TOAST: ToastState = {
  visible: false,
  message: "",
  subtext: "",
  type: "success",
};

/**
 * Global, centered toast/notification overlay. Rendered once at the app root so
 * it floats above all page content (2D Studio, 3D Studio, etc.) and never lives
 * inside a side panel. Reusable for any future notification via showToast().
 */
export function CenterToast({
  toast,
  onDismiss,
  duration = 2000,
}: {
  toast: ToastState;
  onDismiss: () => void;
  duration?: number;
}) {
  useEffect(() => {
    if (!toast.visible) return;
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
    // Re-arm whenever a new toast is shown (message/subtext identify it).
  }, [toast.visible, toast.message, toast.subtext, duration, onDismiss]);

  if (!toast.visible) return null;

  const isError = toast.type === "error";
  const isInfo = toast.type === "info";
  const accent = isError ? "bg-danger text-bone" : "bg-gold text-ink";
  const Icon = isError ? X : isInfo ? Info : Check;

  return (
    // Fixed full-viewport overlay that does not capture clicks or shift layout.
    <div
      aria-live="polite"
      role="status"
      className="pointer-events-none fixed inset-0 z-[120] flex items-center justify-center p-4"
    >
      <div className="center-toast pointer-events-auto flex max-w-[90vw] items-center gap-3 rounded-2xl border border-[var(--line-strong)] bg-ink-3/95 px-5 py-4 shadow-[var(--shadow-modal)] backdrop-blur-md">
        <span
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${accent}`}
        >
          <Icon size={18} strokeWidth={3} />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-bone">{toast.message}</p>
          {toast.subtext ? (
            <p className="mt-0.5 text-xs font-medium text-bone/55">{toast.subtext}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
