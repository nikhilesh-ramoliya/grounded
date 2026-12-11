import type { ChatMessage, MessageNote } from "@grounded/shared";
import clsx from "clsx";
import { Info, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SCANNED_PAGE_HINT,
  isFromScannedPage,
  numberCitations,
  type NumberedCitation,
  type OpenSource,
} from "@/lib/citations";
import { formatCitationLocation } from "@/lib/format";
import { CitationChip } from "./citation-chip";

const NOTE_TEXT: Record<MessageNote, string> = {
  sentences_withheld: "Some statements were withheld because they could not be verified against your documents.",
  sources_conflict: "Your documents disagree on this.",
};

interface Props {
  message: ChatMessage;
  activeIndex: number | null;
  onOpenSource: (source: OpenSource) => void;
  onAskAgain: (() => void) | null;
}

function StaleBanner({ titles, onAskAgain }: { titles: string[]; onAskAgain: (() => void) | null }) {
  const list = new Intl.ListFormat("en", { type: "conjunction" }).format(titles.map((title) => `“${title}”`));
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-warn-soft px-3 py-2 text-[0.8125rem] leading-snug text-warn">
      <p className="min-w-0 flex-1 basis-56">
        Based on an earlier version of {list}. Ask again for an answer from the current version.
      </p>
      {onAskAgain && (
        <Button size="sm" onClick={onAskAgain}>
          <RotateCcw aria-hidden="true" className="size-3.5" />
          Ask again
        </Button>
      )}
    </div>
  );
}

function SourceRow({ source, isActive, onOpen }: { source: NumberedCitation; isActive: boolean; onOpen: () => void }) {
  const { citation, number } = source;
  return (
    <li className="border-b border-rule">
      <button
        type="button"
        onClick={onOpen}
        aria-pressed={isActive}
        className={clsx(
          "flex w-full items-baseline gap-3 px-1 py-2 text-left text-[0.8125rem] leading-snug transition-colors hover:bg-sunken",
          isActive && "bg-sunken",
        )}
      >
        <span className="w-5 shrink-0 text-right font-mono text-xs font-semibold text-accent">{number}</span>
        <span className="min-w-0 flex-1">
          <span className="font-medium break-words text-ink">{citation.documentTitle}</span>
          <span className="text-ink-faint"> · {formatCitationLocation(citation)}</span>
          {citation.stale && <span className="text-warn"> · earlier version</span>}
          {citation.headingPath && <span className="block truncate text-xs text-ink-faint">{citation.headingPath}</span>}
          {isFromScannedPage(citation) && <span className="block text-xs text-warn">{SCANNED_PAGE_HINT}</span>}
        </span>
      </button>
    </li>
  );
}

export function AnsweredMessage({ message, activeIndex, onOpenSource, onAskAgain }: Props) {
  const numbered = numberCitations(message.citations);
  const sources = [...numbered.values()];
  // A sentence whose citations cannot be resolved is not rendered, so text never appears without a chip.
  const sentences = message.sentences
    .map((sentence) => ({
      text: sentence.text,
      sources: sentence.citations.flatMap((index) => numbered.get(index) ?? []),
    }))
    .filter((sentence) => sentence.sources.length > 0);

  const notes = new Set(message.notes);
  if (sentences.length < message.sentences.length) notes.add("sentences_withheld");
  const staleTitles = [...new Set(sources.filter((s) => s.citation.stale).map((s) => s.citation.documentTitle))];

  const open = (source: NumberedCitation) => onOpenSource({ ...source, messageId: message.id });

  return (
    <article aria-label="Answer">
      {staleTitles.length > 0 && <StaleBanner titles={staleTitles} onAskAgain={onAskAgain} />}

      {sentences.length > 0 && (
        <p className="font-serif text-[1.0625rem] leading-[1.75] break-words text-ink">
          {sentences.map((sentence, position) => (
            <span key={position}>
              {sentence.text}
              {/* No-break space: a chip never wraps onto a line away from its sentence. */}
              {"\u00A0"}
              {sentence.sources.map((source) => (
                <CitationChip
                  key={source.citation.index}
                  source={source}
                  isActive={source.citation.index === activeIndex}
                  onOpen={() => open(source)}
                />
              ))}{" "}
            </span>
          ))}
        </p>
      )}

      {[...notes].map((note) => (
        <p key={note} className="mt-3 flex gap-2 text-[0.8125rem] leading-snug text-ink-soft">
          <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {NOTE_TEXT[note]}
        </p>
      ))}

      {sources.length > 0 && (
        <section className="mt-5">
          <h4 className="eyebrow">Sources</h4>
          <ol className="mt-1.5 border-t border-rule">
            {sources.map((source) => (
              <SourceRow
                key={source.citation.index}
                source={source}
                isActive={source.citation.index === activeIndex}
                onOpen={() => open(source)}
              />
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
