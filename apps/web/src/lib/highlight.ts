const MIN_SHARED = 0.7;
const MIN_SHARED_WORDS = 3;

function toWordSet(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}

function sharesMostWords(line: Set<string>, block: Set<string>): boolean {
  let shared = 0;
  for (const word of block) if (line.has(word)) shared += 1;
  // Measured against the smaller set: a sentence sits inside a paragraph, a table row is shorter than its quoted line.
  return shared >= Math.min(MIN_SHARED_WORDS, line.size) && shared / Math.min(line.size, block.size) >= MIN_SHARED;
}

// Word sets, not substrings: quoted table rows are rewritten as "Header: value" and prose lines are cut from paragraphs.
export function createQuotedBlockMatcher(quote: string): (blockText: string) => boolean {
  const lines = quote
    .split("\n")
    .map(toWordSet)
    .filter((line) => line.size > 0);

  return (blockText) => {
    const block = toWordSet(blockText);
    return block.size > 0 && lines.some((line) => sharesMostWords(line, block));
  };
}
