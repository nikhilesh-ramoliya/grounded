import type { UsageResponse } from "@grounded/shared";
import clsx from "clsx";

const NEARLY_SPENT = 0.9;

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const share = limit > 0 ? Math.min(1, used / limit) : 0;
  return (
    <div className="min-w-24">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-ink-faint">{label}</span>
        <span className="font-mono text-ink-soft">
          {used.toLocaleString()}/{limit.toLocaleString()}
        </span>
      </div>
      <div
        role="meter"
        aria-label={`${label} used today`}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
        className="mt-1 h-0.5 overflow-hidden rounded-full bg-rule"
      >
        <div
          className={clsx("h-full rounded-full", share >= NEARLY_SPENT ? "bg-warn" : "bg-ink-faint")}
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

export function UsageIndicator({ usage, className }: { usage: UsageResponse; className?: string }) {
  return (
    <div className={clsx("flex gap-5", className)} title="Daily limits. They reset at midnight UTC.">
      <Meter label="Questions" used={usage.questions.used} limit={usage.questions.limit} />
      <Meter label="Pages" used={usage.pages.used} limit={usage.pages.limit} />
    </div>
  );
}
