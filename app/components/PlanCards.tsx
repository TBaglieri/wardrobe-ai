"use client";

/**
 * Reusable plan / upgrade UI for the 2D Studio, 3D Studio and Closet pages.
 * Presentational only — all usage numbers are computed by the caller so these
 * cards stay in sync with the existing gating logic (lib/plan-limits).
 */

export type UsageRow = {
  label: string;
  used: number;
  limit: number;
  /** Optional explicit unit suffix, e.g. "MB". Defaults to count semantics. */
  unit?: string;
};

function clampPct(used: number, limit: number) {
  if (limit <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}

export function UsageMeter({ used, limit, unit }: UsageRow) {
  const pct = clampPct(used, limit);
  const full = pct >= 100;

  return (
    <div className="w-full">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-4">
        <div
          className={`h-full rounded-full transition-all ${full ? "bg-bone/40" : "bg-gold"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="font-hud mt-1.5 text-[10px] text-bone/45">
        {used}
        {unit ? ` ${unit}` : ""} / {limit}
        {unit ? ` ${unit}` : ""}
      </p>
    </div>
  );
}

export type PlanUsageCardProps = {
  page: "2d" | "3d" | "closet";
  plan: "free" | "pro";
  /** Big headline stat, e.g. "1 / 3 2D looks used today". */
  headlineStat?: string;
  /** Short supporting line, e.g. "2 free looks remaining today". */
  supportLine?: string;
  /** Optional usage rows rendered as labeled meters (used by closet/storage). */
  rows?: UsageRow[];
  /** Extra fine print, e.g. reset time or storage cap reminders. */
  note?: string;
  ctaLabel: string;
  onUpgrade: () => void;
  onManagePlan?: () => void;
};

export function PlanUsageCard({
  page,
  plan,
  headlineStat,
  supportLine,
  rows,
  note,
  ctaLabel,
  onUpgrade,
  onManagePlan,
}: PlanUsageCardProps) {
  const isPro = plan === "pro";
  const planTag = page === "2d" ? "2D Studio" : page === "3d" ? "3D Studio" : "Closet";

  return (
    <div className="panel p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="font-hud text-[10px] text-bone/50">{planTag} · Plan</p>
        <span
          className={`font-hud rounded-full border px-2.5 py-1 text-[10px] ${
            isPro
              ? "border-gold/40 bg-gold/15 text-gold"
              : "border-[var(--line)] bg-ink-4 text-bone/60"
          }`}
        >
          {isPro ? "Pro" : "Free"}
        </span>
      </div>

      {headlineStat && (
        <p className="font-display mt-3 text-2xl italic tracking-tight text-bone">
          {headlineStat}
        </p>
      )}
      {supportLine && (
        <p className="mt-1 text-sm font-semibold text-gold/90">{supportLine}</p>
      )}

      {rows && rows.length > 0 && (
        <div className="mt-4 space-y-3">
          {rows.map((row) => (
            <div key={row.label}>
              <div className="flex items-center justify-between text-xs font-bold text-bone/70">
                <span>{row.label}</span>
                <span className="font-hud text-[10px] text-bone/40">
                  {row.used}
                  {row.unit ? ` ${row.unit}` : ""} / {row.limit}
                  {row.unit ? ` ${row.unit}` : ""}
                </span>
              </div>
              <div className="mt-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-4">
                  <div
                    className={`h-full rounded-full transition-all ${
                      clampPct(row.used, row.limit) >= 100 ? "bg-bone/40" : "bg-gold"
                    }`}
                    style={{ width: `${clampPct(row.used, row.limit)}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {note && (
        <p className="mt-3 text-xs font-medium leading-5 text-bone/45">{note}</p>
      )}

      {isPro ? (
        onManagePlan && (
          <button
            type="button"
            onClick={onManagePlan}
            className="btn-ghost mt-4 w-full rounded-xl px-4 py-3 text-sm font-bold"
          >
            Manage plan
          </button>
        )
      ) : (
        <button
          type="button"
          onClick={onUpgrade}
          className="btn-gold button-sheen mt-4 w-full rounded-xl px-4 py-3 text-sm font-bold"
        >
          {ctaLabel}
        </button>
      )}
    </div>
  );
}
