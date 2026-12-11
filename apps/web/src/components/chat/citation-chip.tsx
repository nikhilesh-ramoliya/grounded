import clsx from "clsx";
import { SCANNED_PAGE_HINT, isFromScannedPage, type NumberedCitation } from "@/lib/citations";
import { formatCitationLocation } from "@/lib/format";

interface Props {
  source: NumberedCitation;
  isActive: boolean;
  onOpen: () => void;
}

export function CitationChip({ source, isActive, onOpen }: Props) {
  const { citation, number } = source;
  const scanned = isFromScannedPage(citation) ? `. ${SCANNED_PAGE_HINT}` : "";
  const description = `Source ${number}: ${citation.documentTitle}, ${formatCitationLocation(citation)}${scanned}`;

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={description}
      aria-pressed={isActive}
      title={description}
      className={clsx(
        "mx-px inline-flex h-[1.2rem] min-w-[1.2rem] items-center justify-center rounded px-1 align-[0.12em] font-mono text-[0.6875rem] leading-none font-semibold transition-colors",
        isActive ? "bg-accent text-accent-contrast" : "bg-accent-soft text-accent hover:bg-accent hover:text-accent-contrast",
      )}
    >
      {number}
    </button>
  );
}
