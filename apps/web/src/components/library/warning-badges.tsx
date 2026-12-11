import type { DocumentWarning, DocumentWarningCode } from "@grounded/shared";
import { TriangleExclamationPoint } from "lucide-react";
import { useId } from "react";

const WARNINGS: Record<DocumentWarningCode, { label: string; meaning: string }> = {
  instruction_like_text: {
    label: "Instruction-like text",
    meaning:
      "Part of this document reads like instructions to an AI. It is treated as text to quote, never as something to obey.",
  },
  unreadable_pages: {
    label: "Unreadable pages",
    meaning: "No usable text could be read from these pages, so answers cannot draw on them.",
  },
  scanned_pages: {
    label: "Scanned pages",
    meaning:
      "These pages are images. Their text was transcribed by the AI with nothing to check it against, so compare any quote from them with the original.",
  },
  degraded_tables: {
    label: "Tables simplified",
    meaning:
      "Tables on these pages could not be transcribed reliably, so their plain text is used instead. The figures are exact, but rows and columns may run together.",
  },
};

const MAX_PAGES_LISTED = 12;

function formatPageList(pages: number[]): string {
  const listed = pages.slice(0, MAX_PAGES_LISTED).join(", ");
  const more = pages.length - MAX_PAGES_LISTED;
  return `${pages.length === 1 ? "Page" : "Pages"} ${listed}${more > 0 ? ` and ${more} more` : ""}.`;
}

function WarningBadge({ warning }: { warning: DocumentWarning }) {
  const tooltipId = useId();
  const { label, meaning } = WARNINGS[warning.code];

  return (
    // Not positioned itself, so the tooltip spans the whole badge row and cannot overflow the column.
    <span className="group">
      <button
        type="button"
        aria-describedby={tooltipId}
        className="inline-flex cursor-help items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn"
      >
        <TriangleExclamationPoint aria-hidden="true" className="size-3" />
        {label}
      </button>
      <span
        id={tooltipId}
        role="tooltip"
        className="pointer-events-none absolute inset-x-0 top-full z-10 mt-1.5 hidden rounded-md border border-rule-strong bg-surface p-3 text-xs leading-relaxed text-ink-soft shadow-md group-focus-within:block group-hover:block"
      >
        {meaning}
        {warning.pages && warning.pages.length > 0 && (
          <span className="mt-1 block font-medium text-ink">{formatPageList(warning.pages)}</span>
        )}
      </span>
    </span>
  );
}

export function WarningBadges({ warnings }: { warnings: DocumentWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="relative mt-2 flex flex-wrap gap-1.5">
      {warnings.map((warning) => (
        <WarningBadge key={warning.code} warning={warning} />
      ))}
    </div>
  );
}
