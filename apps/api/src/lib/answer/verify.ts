import type { MessageNote } from "@grounded/shared";
import { z } from "zod";
import { AiError } from "../../ai/provider";
import { numericTokens } from "../ingest/numbers";

export interface CitableSource {
  label: string;
  lines: string[];
  tableHeader: string | null;
}

interface LineRef<S extends CitableSource> {
  source: S;
  lineIndex: number;
}

export interface VerifiedSentence<S extends CitableSource> {
  text: string;
  cites: LineRef<S>[];
}

type Verdict<S extends CitableSource> =
  | { status: "answered"; sentences: VerifiedSentence<S>[]; notes: MessageNote[] }
  | { status: "not_found" };

const replySchema = z.object({
  answerable: z.boolean(),
  sentences: z.array(z.object({ text: z.string(), cites: z.array(z.string()) })),
  conflict: z.boolean(),
});

const LINE_ID = /^\[?\s*S(\d+)\.(\d+)\s*\]?$/i;
const INLINE_LINE_IDS = /\s*\[\s*S\d+\.\d+(?:\s*,\s*S\d+\.\d+)*\s*\]/gi;

export function verifyAnswer<S extends CitableSource>(reply: unknown, sources: readonly S[]): Verdict<S> {
  const parsed = replySchema.safeParse(reply);
  if (!parsed.success) {
    // A malformed reply is a provider failure, never "not found".
    throw new AiError("bad_output", "The answer model returned a reply that does not match its schema.");
  }
  const { answerable, sentences, conflict } = parsed.data;
  if (!answerable) return { status: "not_found" };

  const byLabel = new Map(sources.map((source) => [source.label, source]));
  const kept: VerifiedSentence<S>[] = [];
  for (const sentence of sentences) {
    const verified = verifySentence(sentence, byLabel);
    if (verified) kept.push(verified);
  }
  if (kept.length === 0) return { status: "not_found" };

  const notes: MessageNote[] = [];
  if (kept.length < sentences.length) notes.push("sentences_withheld");
  if (conflict) notes.push("sources_conflict");
  return { status: "answered", sentences: kept, notes };
}

function verifySentence<S extends CitableSource>(
  sentence: { text: string; cites: string[] },
  byLabel: ReadonlyMap<string, S>,
): VerifiedSentence<S> | null {
  const text = plainSentence(sentence.text);
  if (text === "") return null;
  const cites = resolveCites(sentence.cites, byLabel);
  if (cites.length === 0) return null;
  if (!numbersAreCited(text, cites)) return null;
  return { text, cites };
}

// Ids left in the text would otherwise be shown to the reader and their digits checked as figures.
function plainSentence(text: string): string {
  return text
    .replace(INLINE_LINE_IDS, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCites<S extends CitableSource>(ids: string[], byLabel: ReadonlyMap<string, S>): LineRef<S>[] {
  const seen = new Set<string>();
  const refs: LineRef<S>[] = [];
  for (const id of ids) {
    const match = LINE_ID.exec(id.trim());
    if (!match) continue;
    const source = byLabel.get(`S${Number(match[1])}`);
    const lineIndex = Number(match[2]) - 1;
    if (!source || source.lines[lineIndex] === undefined) continue;
    const key = `${source.label}.${lineIndex}`;
    if (seen.has(key)) continue;
    seen.add(key);
    refs.push({ source, lineIndex });
  }
  return refs;
}

function numbersAreCited<S extends CitableSource>(text: string, cites: LineRef<S>[]): boolean {
  const cited = new Set<string>();
  for (const { source, lineIndex } of cites) {
    for (const token of numericTokens(source.lines[lineIndex] ?? "")) cited.add(token);
    // A table row is read with its header, where the year or unit of a column lives.
    for (const token of numericTokens(source.tableHeader ?? "")) cited.add(token);
  }
  return numericTokens(text).every((token) => cited.has(token));
}
