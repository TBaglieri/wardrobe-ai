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
      <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200">
        <div
          className={`h-full rounded-full transition-all ${full ? "bg-zinc-900" : "bg-emerald-500"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-1 text-[11px] font-bold text-zinc-500">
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
    <div className="rounded-3xl border border-zinc-200 bg-[#fbfcf9] p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-black uppercase tracking-[0.22em] text-zinc-500">
          {planTag} plan
        </p>
        <span
          className={`rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-[0.16em] ${
            isPro
              ? "bg-emerald-100 text-emerald-700"
              : "bg-zinc-100 text-zinc-600"
          }`}
        >
          {isPro ? "Pro" : "Free"}
        </span>
      </div>

      {headlineStat && (
        <p className="mt-3 text-2xl font-black tracking-tight text-zinc-900">{headlineStat}</p>
      )}
      {supportLine && (
        <p className="mt-1 text-sm font-bold text-emerald-700">{supportLine}</p>
      )}

      {rows && rows.length > 0 && (
        <div className="mt-4 space-y-3">
          {rows.map((row) => (
            <div key={row.label}>
              <div className="flex items-center justify-between text-xs font-black text-zinc-600">
                <span>{row.label}</span>
                <span className="text-zinc-400">
                  {row.used}
                  {row.unit ? ` ${row.unit}` : ""} / {row.limit}
                  {row.unit ? ` ${row.unit}` : ""}
                </span>
              </div>
              <div className="mt-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200">
                  <div
                    className={`h-full rounded-full transition-all ${
                      clampPct(row.used, row.limit) >= 100 ? "bg-zinc-900" : "bg-emerald-500"
                    }`}
                    style={{ width: `${clampPct(row.used, row.limit)}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {note && <p className="mt-3 text-xs font-semibold leading-5 text-zinc-500">{note}</p>}

      {isPro ? (
        onManagePlan && (
          <button
            type="button"
            onClick={onManagePlan}
            className="mt-4 w-full rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm font-black text-zinc-800 shadow-sm transition hover:border-zinc-300 active:translate-y-px"
          >
            Manage plan
          </button>
        )
      ) : (
        <button
          type="button"
          onClick={onUpgrade}
          className="button-sheen mt-4 w-full rounded-xl bg-zinc-950 px-4 py-3 text-sm font-black text-white shadow-lg shadow-zinc-950/10 transition hover:bg-zinc-800 active:translate-y-px"
        >
          {ctaLabel}
        </button>
      )}
    </div>
  );
}
