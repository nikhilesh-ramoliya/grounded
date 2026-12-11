import type { AnswerSentence, MessageNote } from "@grounded/shared";
import type { Source } from "./prompt";
import { type VerifiedSentence, verifyAnswer } from "./verify";

const RELATED_PASSAGES = 3;
const RELATED_QUOTE_MAX_CHARS = 400;

const NOT_FOUND_CONTENT = "Not found in your documents.";
const NO_DOCUMENTS_CONTENT = "You have no processed documents yet.";
const ERROR_CONTENT = "This answer could not be completed. Your documents are fine; please ask again.";

export interface CitationDraft {
  index: number;
  kind: "support" | "related";
  source: Source;
  quote: string;
}

export interface ReplyDraft {
  status: "answered" | "not_found" | "error";
  content: string;
  sentences: AnswerSentence[];
  notes: MessageNote[];
  citations: CitationDraft[];
}

export function draftReply(reply: unknown, sources: readonly Source[]): ReplyDraft {
  const verdict = verifyAnswer(reply, sources);
  return verdict.status === "answered"
    ? answeredDraft(verdict.sentences, verdict.notes)
    : notFoundDraft(sources);
}

export function notFoundDraft(sources: readonly Source[]): ReplyDraft {
  const citations = sources
    .slice(0, RELATED_PASSAGES)
    .map((source) => ({ source, quote: openingLines(source.lines) }))
    .filter(({ quote }) => quote !== "")
    .map(({ source, quote }, index): CitationDraft => ({ index, kind: "related", source, quote }));
  return { status: "not_found", content: NOT_FOUND_CONTENT, sentences: [], notes: [], citations };
}

export function noDocumentsDraft(): ReplyDraft {
  return { status: "not_found", content: NO_DOCUMENTS_CONTENT, sentences: [], notes: [], citations: [] };
}

export function errorDraft(): ReplyDraft {
  return { status: "error", content: ERROR_CONTENT, sentences: [], notes: [], citations: [] };
}

function answeredDraft(sentences: VerifiedSentence<Source>[], notes: MessageNote[]): ReplyDraft {
  const citedLines = new Map<Source, Set<number>>();
  for (const { cites } of sentences) {
    for (const { source, lineIndex } of cites) {
      const lines = citedLines.get(source) ?? new Set<number>();
      citedLines.set(source, lines.add(lineIndex));
    }
  }
  const cited = [...citedLines.keys()];

  return {
    status: "answered",
    content: sentences.map((sentence) => sentence.text).join(" "),
    sentences: sentences.map((sentence) => ({
      text: sentence.text,
      citations: [...new Set(sentence.cites.map((cite) => cited.indexOf(cite.source)))],
    })),
    notes,
    citations: cited.map((source, index) => ({
      index,
      kind: "support",
      source,
      quote: supportQuote(source, citedLines.get(source) ?? new Set()),
    })),
  };
}

function supportQuote(source: Source, lineIndexes: ReadonlySet<number>): string {
  const lines = [...lineIndexes].sort((a, b) => a - b).map((index) => source.lines[index] ?? "");
  return (source.tableHeader === null ? lines : [source.tableHeader, ...lines]).join("\n");
}

function openingLines(lines: readonly string[]): string {
  let quote = "";
  for (const line of lines) {
    const extended = quote === "" ? line : `${quote}\n${line}`;
    if (extended.length > RELATED_QUOTE_MAX_CHARS) break;
    quote = extended;
  }
  return quote === "" ? (lines[0] ?? "").slice(0, RELATED_QUOTE_MAX_CHARS) : quote;
}
