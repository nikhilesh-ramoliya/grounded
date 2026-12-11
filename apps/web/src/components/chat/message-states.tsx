import type { ChatMessage } from "@grounded/shared";
import { CloudOff, Eraser, RotateCcw, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SCANNED_PAGE_HINT, isFromScannedPage, numberCitations, type OpenSource } from "@/lib/citations";
import { formatCitationLocation } from "@/lib/format";

const NOT_FOUND_HEADING = "Not found in your documents";
const NOT_FOUND_EXPLANATION =
  "Nothing in your current documents supports an answer to this, so none was written.";

function restatesHeading(text: string): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z ]/g, "").trim();
  return normalize(text) === normalize(NOT_FOUND_HEADING);
}

interface NotFoundProps {
  message: ChatMessage;
  activeIndex: number | null;
  onOpenSource: (source: OpenSource) => void;
}

export function NotFoundMessage({ message, activeIndex, onOpenSource }: NotFoundProps) {
  const related = [...numberCitations(message.citations).values()];
  const serverText = message.content.trim();
  const explanation = serverText && !restatesHeading(serverText) ? serverText : NOT_FOUND_EXPLANATION;

  return (
    <article aria-label="Answer" className="rounded-lg border border-rule-strong bg-surface">
      <div className="flex gap-3 px-4 py-4">
        <SearchX aria-hidden="true" className="mt-1 size-4 shrink-0 text-ink-faint" />
        <div>
          <h4 className="font-serif text-[1.0625rem] leading-snug">{NOT_FOUND_HEADING}</h4>
          <p className="mt-1 text-sm leading-relaxed text-ink-soft">{explanation}</p>
        </div>
      </div>

      {related.length > 0 && (
        <section className="border-t border-rule px-4 py-3">
          <h5 className="eyebrow">Closest passages, not an answer</h5>
          <ul className="mt-2 space-y-2">
            {related.map((source) => (
              <li key={source.citation.index}>
                <button
                  type="button"
                  onClick={() => onOpenSource({ ...source, messageId: message.id })}
                  aria-pressed={source.citation.index === activeIndex}
                  className="block w-full rounded-md border border-rule px-3 py-2 text-left transition-colors hover:bg-sunken aria-pressed:bg-sunken"
                >
                  <span className="block text-xs text-ink-faint">
                    <span className="font-medium text-ink-soft">{source.citation.documentTitle}</span> ·{" "}
                    {formatCitationLocation(source.citation)}
                    {isFromScannedPage(source.citation) && <span className="text-warn"> · {SCANNED_PAGE_HINT}</span>}
                  </span>
                  <span className="mt-1 line-clamp-3 text-[0.8125rem] leading-relaxed break-words whitespace-pre-line text-ink-soft">
                    {source.citation.quote}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

// Worded so a provider failure cannot be mistaken for "your documents do not say".
export const AI_BUSY_TEXT = "The AI service is busy. Your documents are fine; try again in a moment.";

interface ErrorProps {
  text: string;
  onRetry: (() => void) | null;
}

export function ErrorMessage({ text, onRetry }: ErrorProps) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-4 py-3">
      <CloudOff aria-hidden="true" className="size-4 shrink-0 text-warn" />
      <p className="min-w-0 flex-1 basis-56 text-sm leading-relaxed text-ink">{text}</p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          <RotateCcw aria-hidden="true" className="size-3.5" />
          Try again
        </Button>
      )}
    </div>
  );
}

export function RedactedMessage() {
  return (
    <p className="flex items-center gap-2 text-sm text-ink-faint italic">
      <Eraser aria-hidden="true" className="size-4 shrink-0" />
      Removed: this answer quoted a document you deleted.
    </p>
  );
}
