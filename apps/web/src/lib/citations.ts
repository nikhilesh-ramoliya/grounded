import type { Citation } from "@grounded/shared";

export interface NumberedCitation {
  citation: Citation;
  number: number;
}

export interface OpenSource extends NumberedCitation {
  messageId: string;
}

// Keyed by `Citation.index`, which sentences refer to; chips are numbered by position.
export function numberCitations(citations: Citation[]): Map<number, NumberedCitation> {
  return new Map(citations.map((citation, position) => [citation.index, { citation, number: position + 1 }]));
}

export const isFromScannedPage = (citation: Citation) => citation.pageSource === "vision_unverified";

export const SCANNED_PAGE_HINT = "From a scanned page, check the original";
