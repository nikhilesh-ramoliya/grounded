"use client";

import type { DocumentSummary, PageResponse, PageSource } from "@grounded/shared";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { useEffect, useState } from "react";
import { IconButton } from "@/components/ui/button";
import { ApiError, api, buildOriginalFileUrl, describeError } from "@/lib/api";
import { SCANNED_PAGE_HINT, isFromScannedPage, type OpenSource } from "@/lib/citations";
import { formatPages } from "@/lib/format";
import { ParsedPage } from "./parsed-page";

const PAGE_SOURCE_TEXT: Record<PageSource, string> = {
  text_layer: "Read from the PDF's own text layer.",
  vision: "Transcribed by the AI and checked against the PDF's text layer.",
  vision_unverified: "Transcribed by the AI from a scanned page, with nothing to check it against.",
  plain: "The text of the file as uploaded.",
};

type PageState =
  | { status: "loading" }
  | { status: "ready"; page: PageResponse }
  /** A 404 for a cited page means the version's text was purged or deleted, not that something failed. */
  | { status: "gone" }
  | { status: "error"; message: string };

function useParsedPage(documentId: string, versionNo: number, pageNo: number): PageState {
  const [state, setState] = useState<PageState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    api.getPage(documentId, pageNo, versionNo, controller.signal).then(
      (page) => setState({ status: "ready", page }),
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        const isGone = cause instanceof ApiError && cause.code === "not_found";
        setState(isGone ? { status: "gone" } : { status: "error", message: describeError(cause) });
      },
    );
    return () => controller.abort();
  }, [documentId, versionNo, pageNo]);

  return state;
}

interface Props {
  source: OpenSource;
  document: DocumentSummary | undefined;
  onClose: () => void;
}

export function SourcePanel({ source, document, onClose }: Props) {
  const { citation, number } = source;
  const [pageNo, setPageNo] = useState(citation.pageStart ?? 1);
  const page = useParsedPage(citation.documentId, citation.versionNo, pageNo);
  const pageCount = page.status === "ready" ? page.page.pageCount : null;

  const pages = formatPages(citation.pageStart, citation.pageEnd);
  const isSupport = citation.kind === "support";
  // The stored original is the current version's file, so it is offered only when that is the version quoted.
  const canOpenOriginal =
    document !== undefined &&
    document.current.mime === "application/pdf" &&
    document.current.versionNo === citation.versionNo &&
    !citation.stale;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-rule pr-2 pl-4">
        <h2 className="eyebrow">{isSupport ? `Source ${number}` : "Closest passage, not an answer"}</h2>
        <IconButton label="Close source panel" onClick={onClose}>
          <X aria-hidden="true" className="size-4" />
        </IconButton>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5">
        <h3 className="font-serif text-xl leading-snug break-words">{citation.documentTitle}</h3>
        <p className="mt-1 text-[0.8125rem] text-ink-soft">
          Version {citation.versionNo}
          {pages && ` · ${pages}`}
        </p>
        {citation.headingPath && (
          <p className="mt-0.5 text-[0.8125rem] break-words text-ink-faint">{citation.headingPath}</p>
        )}

        {citation.stale && (
          <p className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-[0.8125rem] leading-snug text-warn">
            This is an earlier version. The document has since been replaced, and new answers come only from the current
            version.
          </p>
        )}
        {isFromScannedPage(citation) && (
          <p className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-[0.8125rem] leading-snug text-warn">
            {SCANNED_PAGE_HINT}.
          </p>
        )}

        <section className="mt-6">
          <h4 className="eyebrow">Quoted lines</h4>
          <blockquote className="mt-2 space-y-1.5 border-l-2 border-accent bg-accent-soft py-3 pr-3 pl-4 font-serif text-[0.9375rem] leading-relaxed break-words text-ink">
            {citation.quote.split("\n").map((line, position) => (
              <p key={position}>{line}</p>
            ))}
          </blockquote>
          <p className="mt-2 text-xs leading-relaxed text-ink-faint">
            {isSupport
              ? "Copied word for word from the stored document. The AI pointed to these lines; it did not write them."
              : "The nearest lines the search found. They were not used to answer."}
          </p>
        </section>

        <section className="mt-7">
          <div className="flex items-center justify-between gap-2">
            <h4 className="eyebrow">
              Page {pageNo}
              {pageCount !== null && ` of ${pageCount}`}, as read
            </h4>
            <div className="flex">
              <IconButton label="Previous page" disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)}>
                <ChevronLeft aria-hidden="true" className="size-4" />
              </IconButton>
              <IconButton
                label="Next page"
                disabled={pageCount === null || pageNo >= pageCount}
                onClick={() => setPageNo(pageNo + 1)}
              >
                <ChevronRight aria-hidden="true" className="size-4" />
              </IconButton>
            </div>
          </div>

          <div className="mt-2 rounded-md border border-rule bg-surface px-4 py-3">
            {page.status === "loading" && <p className="text-sm text-ink-faint">Loading page…</p>}
            {page.status === "gone" && (
              <p className="text-sm leading-relaxed text-ink-soft">
                The text of this version is no longer stored. The quoted lines above are the record of what was cited.
              </p>
            )}
            {page.status === "error" && <p className="text-sm text-danger">{page.message}</p>}
            {page.status === "ready" && <ParsedPage content={page.page.content} quote={citation.quote} />}
          </div>

          {page.status === "ready" && (
            <p className="mt-2 text-xs leading-relaxed text-ink-faint">
              {PAGE_SOURCE_TEXT[page.page.source]} Highlighted passages are where the quoted lines appear to come from.
            </p>
          )}
        </section>

        {canOpenOriginal && (
          <a
            href={buildOriginalFileUrl(citation.documentId, pageNo)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-md border border-rule-strong bg-surface px-3.5 text-sm font-medium text-ink transition-colors hover:bg-sunken"
          >
            <ExternalLink aria-hidden="true" className="size-4" />
            Open original at page {pageNo}
          </a>
        )}
      </div>
    </div>
  );
}
