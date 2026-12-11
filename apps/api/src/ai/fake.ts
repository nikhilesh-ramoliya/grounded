import { EMBEDDING_DIMS } from "../config";
import type { AiProvider, GenerateJsonOptions, TranscribedPage } from "./provider";

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function fnv1a(token: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function embed(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMS).fill(0);
  const tokens = words(text);
  tokens.forEach((token, i) => {
    vector[fnv1a(token) % EMBEDDING_DIMS]! += 1;
    const next = tokens[i + 1];
    if (next !== undefined) vector[fnv1a(`${token} ${next}`) % EMBEDDING_DIMS]! += 1;
  });
  // A zero vector has no cosine distance, so wordless text still gets a direction.
  if (tokens.length === 0) vector[0] = 1;
  const norm = Math.hypot(...vector);
  return vector.map((value) => value / norm);
}

const STOP_WORDS = new Set(
  `a about after all also an and any are as at be been but by can could did do does each for from had has have how
   if in into is it its may more must no not of on only or other shall should so some such than that the their them
   then there these they this those to under upon was were what when where which who whom why will with would you your`
    .split(/\s+/)
    .filter(Boolean),
);

function contentWords(text: string): Set<string> {
  const kept = words(text)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word))
    .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word));
  return new Set(kept);
}

const MIN_SHARED_WORDS = 2;
const MAX_SENTENCES = 3;
const SOURCE_LINE = /^\[(S\d+\.\d+)\]\s?(.*)$/gm;

function answer(user: string): unknown {
  const sourcesStart = user.indexOf("<source");
  const preamble = sourcesStart === -1 ? user : user.slice(0, sourcesStart);
  const question = contentWords(preamble.replace(/^\s*question\s*:/i, "").replace(/\bsources\s*:\s*$/i, ""));

  const scored = [...user.slice(preamble.length).matchAll(SOURCE_LINE)].map(([, id, text]) => ({
    id: id!,
    text: text!.trim(),
    shared: [...contentWords(text!)].filter((word) => question.has(word)).length,
  }));
  const best = Math.max(0, ...scored.map((line) => line.shared));
  if (best < MIN_SHARED_WORDS) return { answerable: false, sentences: [], conflict: false };

  const sentences = scored
    .filter((line) => line.shared === best)
    .slice(0, MAX_SENTENCES)
    .map((line) => ({ text: line.text, cites: [line.id] }));
  return { answerable: true, sentences, conflict: false };
}

const SUMMARY = {
  summary: "This document was processed by the offline test provider, which does not write summaries.",
  questions: ["What is this document about?", "Who are the parties involved?", "What are the key figures?"],
};

function rewrite(user: string, properties: Record<string, unknown>): unknown {
  const lastLine = user.trim().split("\n").at(-1) ?? "";
  const latestQuestion = lastLine.replace(/^[^:\n]*question\s*:\s*/i, "").trim();
  const property = Object.keys(properties)[0] ?? "query";
  return { [property]: latestQuestion };
}

// Requests are told apart by the reply schema, because the prompts belong to other modules.
function generateJson({ user, schema }: GenerateJsonOptions): unknown {
  const properties = (schema.properties ?? {}) as Record<string, unknown>;
  if ("sentences" in properties) return answer(user);
  if ("summary" in properties) return SUMMARY;
  return rewrite(user, properties);
}

export function createFakeProvider(): AiProvider {
  return {
    name: "fake",

    async embedDocuments(inputs) {
      return inputs.map(({ title, text }) => embed(`${title} ${text}`));
    },

    async embedQuery(text) {
      return embed(text);
    },

    // Deliberately empty, so ingestion falls back to each page's own text layer.
    async transcribePages(_pdf, pageNumbers): Promise<TranscribedPage[]> {
      return pageNumbers.map((page) => ({ page, markdown: "" }));
    },

    async generateJson(options) {
      return generateJson(options);
    },
  };
}
