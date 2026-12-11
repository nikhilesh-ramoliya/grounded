import { visualRows, type Line, type PositionedText } from "./layout";

export type PageKind = "scanned" | "tabular" | "prose";

const MIN_TEXT_CHARS = 40;
const MIN_TABLE_ROWS = 4;
// Not 2: a two-column page layout also gives two cells per row.
const MIN_ROW_CELLS = 3;
const ALIGNMENT_TOLERANCE = 3;

const FIGURE = /^[^\p{L}]*\d[^\p{L}]*$/u;

export function classifyPage(items: PositionedText[]): PageKind {
  const textChars = items.reduce((count, item) => count + item.str.replace(/\s/g, "").length, 0);
  if (textChars < MIN_TEXT_CHARS) return "scanned";

  const rows = visualRows(items);
  const wideRows = rows.filter((row) => row.cells.length >= MIN_ROW_CELLS).length;
  if (wideRows >= MIN_TABLE_ROWS || hasColumnOfFigures(rows)) return "tabular";
  return "prose";
}

function hasColumnOfFigures(rows: Line[]): boolean {
  const figures = rows
    .filter((row) => row.cells.length >= 2)
    .map((row) => row.cells.at(-1)!)
    .filter((cell) => FIGURE.test(cell.text));
  const leftAligned = largestAlignedGroup(figures.map((cell) => cell.x));
  const rightAligned = largestAlignedGroup(figures.map((cell) => cell.end));
  return Math.max(leftAligned, rightAligned) >= MIN_TABLE_ROWS;
}

function largestAlignedGroup(edges: number[]): number {
  const sorted = [...edges].sort((a, b) => a - b);
  let best = 0;
  let start = 0;
  for (let end = 0; end < sorted.length; end++) {
    while (sorted[end]! - sorted[start]! > ALIGNMENT_TOLERANCE) start++;
    best = Math.max(best, end - start + 1);
  }
  return best;
}
