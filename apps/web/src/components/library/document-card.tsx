"use client";

import { ACCEPTED_UPLOADS, type DocumentSummary } from "@grounded/shared";
import { CornerDownRight, ExternalLink, FileUp, LoaderCircle, RotateCcw, Trash, Undo2 } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { api, buildOriginalFileUrl, describeError } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { WarningBadges } from "./warning-badges";

interface Props {
  document: DocumentSummary;
  isInScope: boolean;
  onToggleScope: () => void;
  onAsk: (question: string) => void;
  onUploadVersion: (file: File) => void;
  onDelete: () => void;
  onChanged: () => void;
}

function StatusLine({ document }: { document: DocumentSummary }) {
  const { status, pageCount, pagesDone, error } = document.current;

  if (status === "ready") {
    return <p className="mt-0.5 text-xs text-ink-faint">{formatCount(pageCount, "page")} · ready to answer from</p>;
  }
  if (status === "failed") {
    return (
      <p className="mt-1 text-[0.8125rem] leading-snug text-danger">{error ?? "This file could not be processed."}</p>
    );
  }

  const isProgressKnown = status === "processing" && pageCount > 0;
  return (
    <div className="mt-1.5">
      <p className="flex items-center gap-1.5 text-xs text-ink-soft">
        <LoaderCircle aria-hidden="true" className="size-3 motion-safe:animate-spin" />
        {isProgressKnown ? `Reading: ${pagesDone} of ${formatCount(pageCount, "page")}` : "Waiting to be read"}
      </p>
      <div
        role="progressbar"
        aria-label="Pages read"
        aria-valuemin={0}
        aria-valuemax={isProgressKnown ? pageCount : undefined}
        aria-valuenow={isProgressKnown ? pagesDone : undefined}
        className="mt-1.5 h-1 overflow-hidden rounded-full bg-rule"
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-500"
          style={{ width: isProgressKnown ? `${Math.min(100, (pagesDone / pageCount) * 100)}%` : "0%" }}
        />
      </div>
    </div>
  );
}

export function DocumentCard({ document, isInScope, onToggleScope, onAsk, onUploadVersion, onDelete, onChanged }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [isRecovering, setIsRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const { current } = document;
  const isReady = current.status === "ready";

  const recover = async (action: (documentId: string) => Promise<unknown>) => {
    setIsRecovering(true);
    setRecoverError(null);
    try {
      await action(document.id);
      onChanged();
    } catch (cause) {
      setRecoverError(describeError(cause));
    } finally {
      setIsRecovering(false);
    }
  };

  const pickVersionFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onUploadVersion(file);
    // Clear the input so choosing the same file again still fires a change.
    event.target.value = "";
  };

  return (
    <li className="border-b border-rule px-4 py-4">
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={isInScope}
          // An unread document has nothing to search, but an existing tick can always be removed.
          disabled={!isReady && !isInScope}
          onChange={onToggleScope}
          aria-label={`Limit questions to “${document.title}”`}
          className="mt-1 size-4 shrink-0 accent-accent"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 font-serif text-[1.0625rem] leading-snug break-words">{document.title}</h3>
            <span
              title={`Version ${current.versionNo}. Only the current version is answered from.`}
              className="mt-0.5 shrink-0 rounded border border-rule-strong px-1.5 font-mono text-[0.6875rem] leading-5 text-ink-soft"
            >
              v{current.versionNo}
            </span>
          </div>

          <StatusLine document={document} />

          {current.status === "failed" && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" disabled={isRecovering} onClick={() => recover(api.retryDocument)}>
                <RotateCcw aria-hidden="true" className="size-3.5" />
                Retry
              </Button>
              {document.canRestorePrevious && (
                <Button size="sm" disabled={isRecovering} onClick={() => recover(api.restoreDocument)}>
                  <Undo2 aria-hidden="true" className="size-3.5" />
                  Restore previous version
                </Button>
              )}
            </div>
          )}
          {recoverError && (
            <p role="alert" className="mt-2 text-xs text-danger">
              {recoverError}
            </p>
          )}

          <WarningBadges warnings={document.warnings} />

          {isReady && document.summary && (
            <p className="mt-2.5 text-[0.8125rem] leading-relaxed text-ink-soft">{document.summary}</p>
          )}

          {isReady && document.suggestedQuestions.length > 0 && (
            <ul className="mt-2.5 space-y-1">
              {document.suggestedQuestions.map((question, index) => (
                <li key={index}>
                  <button
                    type="button"
                    onClick={() => onAsk(question)}
                    className="flex gap-1.5 rounded text-left text-[0.8125rem] leading-snug text-ink-soft hover:text-accent"
                  >
                    <CornerDownRight aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-ink-faint" />
                    {question}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-2 -ml-2 flex items-center">
            <IconButton label="Upload a new version" onClick={() => fileInput.current?.click()}>
              <FileUp aria-hidden="true" className="size-4" />
            </IconButton>
            <a
              href={buildOriginalFileUrl(document.id)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open the original file in a new tab"
              title="Open the original file"
              className="inline-flex size-8 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-sunken hover:text-ink"
            >
              <ExternalLink aria-hidden="true" className="size-4" />
            </a>
            <IconButton label="Delete this document" className="hover:text-danger" onClick={onDelete}>
              <Trash aria-hidden="true" className="size-4" />
            </IconButton>
          </div>
        </div>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept={ACCEPTED_UPLOADS.extensions.join(",")}
        onChange={pickVersionFile}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />
    </li>
  );
}
