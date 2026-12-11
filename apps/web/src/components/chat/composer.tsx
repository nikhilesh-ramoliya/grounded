"use client";

import { LIMITS } from "@grounded/shared";
import { ArrowUp, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

interface Props {
  isBusy: boolean;
  scopeCount: number;
  onClearScope: () => void;
  onSend: (question: string) => void;
}

const COUNTER_FROM = LIMITS.questionMax - 200;

export function Composer({ isBusy, scopeCount, onClearScope, onSend }: Props) {
  const [draft, setDraft] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const question = draft.trim();
  const canSend = !isBusy && question.length > 0;

  // Grow with the text; the CSS max-height turns further growth into scrolling.
  useEffect(() => {
    const element = textarea.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [draft]);

  const send = () => {
    if (!canSend) return;
    onSend(question);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter while an input method is composing confirms the composition; it is not a send.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      className="@container rounded-xl border border-rule-strong bg-surface transition-colors focus-within:border-accent"
    >
      <textarea
        ref={textarea}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        rows={1}
        maxLength={LIMITS.questionMax}
        placeholder="Ask a question about your documents"
        aria-label="Your question"
        className="block max-h-48 w-full resize-none bg-transparent px-4 pt-3 pb-1 text-[0.9375rem] leading-relaxed text-ink outline-none placeholder:text-ink-faint"
      />
      <div className="flex items-center gap-2 py-2 pr-2 pl-4">
        <p className="flex min-w-0 flex-1 items-center gap-1 text-xs text-ink-faint">
          {scopeCount === 0 ? (
            "Searching all documents"
          ) : (
            <>
              <span className="truncate font-medium text-accent">
                Searching only {scopeCount === 1 ? "1 ticked document" : `${scopeCount} ticked documents`}
              </span>
              <button
                type="button"
                onClick={onClearScope}
                aria-label="Search all documents instead"
                title="Search all documents instead"
                className="inline-flex size-5 shrink-0 items-center justify-center rounded hover:bg-sunken hover:text-ink"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </>
          )}
        </p>
        {draft.length >= COUNTER_FROM && (
          <span className="font-mono text-xs text-ink-faint" aria-live="polite">
            {LIMITS.questionMax - draft.length} left
          </span>
        )}
        <span className="hidden text-xs text-ink-faint @lg:inline">Enter to send · Shift+Enter for a new line</span>
        <button
          type="submit"
          disabled={!canSend}
          aria-label="Send question"
          title="Send question"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-contrast transition-opacity hover:opacity-90 disabled:opacity-35"
        >
          <ArrowUp aria-hidden="true" className="size-4" />
        </button>
      </div>
    </form>
  );
}
