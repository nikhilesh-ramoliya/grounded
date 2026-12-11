import { lineText, readingLines, type Line, type PositionedText } from "./layout";

const HEADING_RATIO = 1.15;
const HEADING_MAX_CHARS = 120;
const MAX_HEADING_LEVEL = 3;
const PARAGRAPH_GAP = 1.3;
// Most gaps are the small ones inside a paragraph; a low percentile finds them while skipping a few freak tight lines.
const USUAL_SPACING_PERCENTILE = 0.1;

type HeadingLevelOf = (line: Line) => number | undefined;

export function renderTextLayer(pages: PositionedText[][]): string[] {
  const pageLines = pages.map(readingLines);
  const levelOf = headingLevels(pageLines.flat());
  const spacing = usualLineSpacing(pageLines);
  return pageLines.map((lines) => renderPage(lines, levelOf, spacing));
}

function roundedSize(line: Line): number {
  return Math.round(line.fontSize * 2) / 2;
}

function mostCommon(weights: Map<number, number>): number | undefined {
  let best: number | undefined;
  for (const [value, weight] of weights) {
    const bestWeight = best === undefined ? -1 : weights.get(best)!;
    if (weight > bestWeight || (weight === bestWeight && value < best!)) best = value;
  }
  return best;
}

function headingLevels(lines: Line[]): HeadingLevelOf {
  const charsBySize = new Map<number, number>();
  for (const line of lines) {
    const size = roundedSize(line);
    charsBySize.set(size, (charsBySize.get(size) ?? 0) + lineText(line).length);
  }
  const bodySize = mostCommon(charsBySize);
  if (bodySize === undefined) return () => undefined;

  const isHeading = (line: Line) =>
    roundedSize(line) >= bodySize * HEADING_RATIO && lineText(line).length <= HEADING_MAX_CHARS;
  const sizes = [...new Set(lines.filter(isHeading).map(roundedSize))].sort((a, b) => b - a);
  return (line) => (isHeading(line) ? Math.min(sizes.indexOf(roundedSize(line)) + 1, MAX_HEADING_LEVEL) : undefined);
}

function relativeDrop(previous: Line, line: Line): number {
  return (previous.y - line.y) / Math.max(line.fontSize, 1);
}

// Document-wide, so a page of two-line paragraphs does not mistake its paragraph gaps for line spacing.
function usualLineSpacing(pageLines: Line[][]): number {
  const drops = pageLines
    .flatMap((lines) => lines.slice(1).map((line, i) => relativeDrop(lines[i]!, line)))
    .filter((drop) => drop > 0)
    .sort((a, b) => a - b);
  return drops[Math.floor(drops.length * USUAL_SPACING_PERCENTILE)] ?? Number.POSITIVE_INFINITY;
}

function renderPage(lines: Line[], levelOf: HeadingLevelOf, spacing: number): string {
  const blocks: string[][] = [];
  let previous: Line | undefined;
  let previousStandsAlone = false;

  for (const line of lines) {
    const level = levelOf(line);
    const standsAlone = level !== undefined || line.cells.length > 1;
    const drop = previous ? relativeDrop(previous, line) : 0;
    // A drop of zero or less means the text jumped back up the page: a new column or region.
    const startsBlock =
      !previous || standsAlone || previousStandsAlone || drop <= 0 || drop > PARAGRAPH_GAP * spacing;

    const text = level === undefined ? lineText(line) : `${"#".repeat(level)} ${lineText(line)}`;
    if (startsBlock) blocks.push([text]);
    else blocks.at(-1)!.push(text);

    previous = line;
    previousStandsAlone = standsAlone;
  }
  return blocks.map((block) => block.join("\n")).join("\n\n");
}
