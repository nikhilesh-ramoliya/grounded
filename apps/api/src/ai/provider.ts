export type ModelRole = "answer" | "utility";

export interface TranscribedPage {
  page: number;
  markdown: string;
}

export interface GenerateJsonOptions {
  role: ModelRole;
  // Trusted instructions only: document text goes in `user`, delimited as data.
  system: string;
  user: string;
  schema: Record<string, unknown>;
  maxOutputTokens?: number;
}

// No call gives the model tools or side effects: the worst a hostile document can do is write text the citation check must pass.
export interface AiProvider {
  readonly name: "gemini" | "fake";
  embedDocuments(inputs: { title: string; text: string }[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
  // `pdf` holds only the pages to transcribe; pageNumbers[i] is the original page number of its i-th page.
  transcribePages(pdf: Uint8Array, pageNumbers: number[]): Promise<TranscribedPage[]>;
  generateJson(options: GenerateJsonOptions): Promise<unknown>;
}

type AiErrorKind = "rate_limited" | "blocked" | "bad_output" | "unavailable";

// The message is written by us and safe to log: it never contains prompt or document text.
export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly isDaily = false,
  ) {
    super(message);
    this.name = "AiError";
  }
}
