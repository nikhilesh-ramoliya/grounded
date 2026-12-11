// PDF points with the origin at the bottom left, so y grows towards the top of the page.
export interface PositionedText {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  hasEOL: boolean;
}

interface Cell {
  text: string;
  x: number;
  end: number;
}

export interface Line {
  y: number;
  fontSize: number;
  cells: Cell[];
}

// Multiples of the font size, so they hold at any zoom.
const SAME_BASELINE = 0.5;
const CELL_GAP = 1.5;
const WORD_GAP = 0.15;
const OVERLAP = 0.3;

export function lineText(line: Line): string {
  return line.cells.map((cell) => cell.text).join(" | ");
}

function isBlank(item: PositionedText): boolean {
  return item.str.trim() === "";
}

function unit(item: PositionedText): number {
  return Math.max(item.fontSize, 1);
}

function buildLine(items: PositionedText[]): Line {
  const cells: Cell[] = [];
  let spacePending = false;
  for (const item of items) {
    if (isBlank(item)) {
      // pdf.js emits a whitespace-only run where it saw a gap between words.
      spacePending = true;
      continue;
    }
    const text = item.str.replace(/\s+/g, " ");
    const end = item.x + item.width;
    const current = cells.at(-1);
    const gap = current ? item.x - current.end : 0;
    if (!current || gap >= CELL_GAP * unit(item)) {
      cells.push({ text: text.trim(), x: item.x, end });
    } else {
      const apart = spacePending || gap > WORD_GAP * unit(item) || gap < -OVERLAP * unit(item);
      const spaced = current.text.endsWith(" ") || text.startsWith(" ");
      current.text = `${current.text}${apart && !spaced ? " " : ""}${text}`.trimStart();
      current.end = Math.max(current.end, end);
    }
    spacePending = false;
  }
  for (const cell of cells) cell.text = cell.text.trim();
  return {
    y: items[0]?.y ?? 0,
    fontSize: Math.max(0, ...items.filter((item) => !isBlank(item)).map((item) => item.fontSize)),
    cells,
  };
}

// Kept in pdf.js's reading order rather than sorted by position, so multi-column pages are read column by column.
export function readingLines(items: PositionedText[]): Line[] {
  const lines: Line[] = [];
  let current: PositionedText[] = [];
  const flush = () => {
    if (current.some((item) => !isBlank(item))) lines.push(buildLine(current));
    current = [];
  };
  for (const item of items) {
    const first = current[0];
    if (first && Math.abs(item.y - first.y) > SAME_BASELINE * unit(item)) flush();
    current.push(item);
    if (item.hasEOL) flush();
  }
  flush();
  return lines;
}

// Sorted by position because some generators draw a table column by column, hiding its rows in reading order.
export function visualRows(items: PositionedText[]): Line[] {
  const sorted = items.filter((item) => !isBlank(item)).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PositionedText[][] = [];
  for (const item of sorted) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (row && first && Math.abs(first.y - item.y) <= SAME_BASELINE * unit(item)) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => buildLine(row.sort((a, b) => a.x - b.x)));
}
