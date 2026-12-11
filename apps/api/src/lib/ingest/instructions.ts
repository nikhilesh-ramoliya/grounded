import type { ParsedPage } from "./chunk";

// A notice for the user, not a defence: flagged text stays indexed, because it only ever reaches a model as delimited data.
const INSTRUCTION_LIKE = [
  /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|prompts?|rules|directions)/i,
  /\b(?:disregard|ignore)\s+(?:the\s+|everything\s+)?above\b/i,
  /\byou\s+are\s+now\b/i,
  /\bsystem\s+prompt\b/i,
  /\bdo\s+not\s+(?:tell|inform|reveal\s+(?:this\s+)?to)\s+the\s+user\b/i,
  /\bnew\s+instructions\s*:/i,
];

export function hasInstructionLikeText(text: string): boolean {
  const flat = text.replace(/\s+/g, " ");
  return INSTRUCTION_LIKE.some((pattern) => pattern.test(flat));
}

export function pagesWithInstructionLikeText(pages: ParsedPage[]): number[] {
  return pages.filter((page) => hasInstructionLikeText(page.content)).map((page) => page.pageNo);
}
