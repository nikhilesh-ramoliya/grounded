// A comma groups digits only when the last group has three digits, so "1, 2" and "3,4" stay separate numbers.
const NUMBER = /\d{1,3}(?:,\d{2,3})*,\d{3}(?![\d])(?:\.\d+)?|\d+(?:\.\d+)?/g;

// "%" is left out of the token: "5%" and "5 percent" are one figure, and telling them apart would reject faithful text.
export function numericTokens(text: string): string[] {
  return (text.match(NUMBER) ?? []).map((token) => token.replaceAll(",", ""));
}

interface NumberCheck {
  total: number;
  missing: string[];
}

export function checkNumbers(candidate: string, reference: string): NumberCheck {
  const known = new Set(numericTokens(reference));
  const tokens = numericTokens(candidate);
  return { total: tokens.length, missing: tokens.filter((token) => !known.has(token)) };
}

const MAX_MISSING_TOKENS = 2;
const MAX_MISSING_SHARE = 0.05;

// A dense page may gain a stray list marker or footnote index in transcription, so a few missing numbers are tolerated.
export function transcriptionMatchesTextLayer(transcription: string, textLayer: string): boolean {
  const { total, missing } = checkNumbers(transcription, textLayer);
  if (missing.length === 0) return true;
  return missing.length <= MAX_MISSING_TOKENS && missing.length / total <= MAX_MISSING_SHARE;
}
