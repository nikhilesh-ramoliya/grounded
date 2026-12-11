import type { PageSource } from "@grounded/shared";

export interface ParsedPage {
  pageNo: number;
  source: PageSource;
  content: string;
}

export interface Chunk {
  kind: "text" | "table";
  headingPath: string;
  pageStart: number;
  pageEnd: number;
  pageSource: PageSource;
  content: string;
  lines: string[];
  tableHeader: string | null;
}

const TEXT_TARGET_CHARS = 1600;
const TABLE_MAX_CHARS = 3000;
const MIN_LINE_CHARS = 25;
const MAX_LINE_CHARS = 600;
const CAPTION_MAX_CHARS = 200;

const LEAST_TRUSTED_FIRST: PageSource[] = ["vision_unverified", "vision", "text_layer", "plain"];

function leastTrusted(sources: PageSource[]): PageSource {
  return LEAST_TRUSTED_FIRST.find((source) => sources.includes(source)) ?? "plain";
}

interface Origin {
  pageNo: number;
  source: PageSource;
}

interface Heading extends Origin {
  type: "heading";
  level: number;
  text: string;
}

interface Paragraph extends Origin {
  type: "paragraph";
  lines: string[];
}

interface TableRow extends Origin {
  cells: string[];
}

interface Table {
  type: "table";
  header: string[];
  rows: TableRow[];
  caption?: string;
  startsPage: boolean;
}

type Block = Heading | Paragraph | Table;

const HEADING = /^(#{1,6})\s+(.*?)\s*#*$/;
const LIST_ITEM = /^(?:[-*+•]|\d+[.)])\s+/;
const SEPARATOR_CELL = /^:?-+:?$/;

function isTableLine(line: string): boolean {
  return line.startsWith("|");
}

function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim());
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => SEPARATOR_CELL.test(cell));
}

function parsePage(page: ParsedPage): Block[] {
  const origin: Origin = { pageNo: page.pageNo, source: page.source };
  const blocks: Block[] = [];
  const lines = page.content.split("\n").map((line) => line.trim());

  let paragraph: string[] = [];
  const endParagraph = () => {
    const sentences = paragraphLines(paragraph);
    if (sentences.length > 0) blocks.push({ type: "paragraph", lines: sentences, ...origin });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    if (line === "") {
      endParagraph();
    } else if (heading) {
      endParagraph();
      blocks.push({ type: "heading", level: heading[1]!.length, text: heading[2]!, ...origin });
    } else if (isTableLine(line)) {
      endParagraph();
      let end = i;
      while (end + 1 < lines.length && isTableLine(lines[end + 1]!)) end++;
      blocks.push(parseTable(lines.slice(i, end + 1), origin, blocks.length === 0));
      i = end;
    } else {
      paragraph.push(line);
    }
  }
  endParagraph();
  return blocks;
}

function parseTable(lines: string[], origin: Origin, startsPage: boolean): Table {
  const rows = lines.map(splitRow);
  const hasHeader = rows.length >= 2 && isSeparatorRow(rows[1]!);
  const header = hasHeader ? rows[0]! : [];
  const data = (hasHeader ? rows.slice(2) : rows).filter((cells) => !isSeparatorRow(cells));
  return {
    type: "table",
    header: header.some((cell) => cell !== "") ? header : [],
    rows: data.map((cells) => ({ cells, ...origin })),
    startsPage,
  };
}

function paragraphLines(physicalLines: string[]): string[] {
  const units: string[] = [];
  for (const line of physicalLines) {
    if (units.length === 0 || LIST_ITEM.test(line)) units.push(line);
    else units[units.length - 1] += ` ${line}`;
  }
  return units.flatMap(splitSentences);
}

// Never before a lower-case letter, so an abbreviation like "approx. five" does not end a sentence.
const SENTENCE_BOUNDARY = /(?<=[.!?。।]["')\]]*)\s+(?![a-z])/;

function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const piece of text.split(SENTENCE_BOUNDARY).flatMap(splitLongLine)) {
    const last = sentences.at(-1);
    if (last !== undefined && last.length < MIN_LINE_CHARS) sentences[sentences.length - 1] = `${last} ${piece}`;
    else sentences.push(piece);
  }
  if (sentences.length > 1 && sentences.at(-1)!.length < MIN_LINE_CHARS) {
    const tail = sentences.pop()!;
    sentences[sentences.length - 1] += ` ${tail}`;
  }
  return sentences.map((sentence) => sentence.trim()).filter((sentence) => sentence !== "");
}

function splitLongLine(text: string): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > MAX_LINE_CHARS) {
    const space = rest.lastIndexOf(" ", MAX_LINE_CHARS);
    const cut = space > 0 ? space : MAX_LINE_CHARS;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  pieces.push(rest);
  return pieces;
}

function columnCount(table: Table): number {
  return Math.max(table.header.length, ...table.rows.map((row) => row.cells.length));
}

function sameHeader(a: string[], b: string[]): boolean {
  const normalise = (cells: string[]) => cells.map((cell) => cell.toLowerCase()).join("|");
  return normalise(a) === normalise(b);
}

function continues(previous: Block | undefined, table: Table): previous is Table {
  if (previous?.type !== "table" || !table.startsPage) return false;
  const lastRow = previous.rows.at(-1);
  const firstRow = table.rows[0];
  if (!lastRow || !firstRow || firstRow.pageNo !== lastRow.pageNo + 1) return false;
  if (columnCount(previous) !== columnCount(table)) return false;
  return table.header.length === 0 || sameHeader(previous.header, table.header);
}

function stitchTables(blocks: Block[]): Block[] {
  const stitched: Block[] = [];
  for (const block of blocks) {
    const previous = stitched.at(-1);
    if (block.type === "table" && continues(previous, block)) previous.rows.push(...block.rows);
    else stitched.push(block);
  }
  return stitched;
}

const CAPTION = /^[*_]*(?:table|tab\.|figure|fig\.|schedule|exhibit|annex|appendix)\b/i;

function isCaption(block: Block | undefined, table: Table): block is Paragraph {
  if (block?.type !== "paragraph" || block.lines.length !== 1) return false;
  const text = block.lines[0]!;
  if (text.length > CAPTION_MAX_CHARS || block.pageNo !== table.rows[0]?.pageNo) return false;
  return CAPTION.test(text) || text.endsWith(":");
}

function attachCaptions(blocks: Block[]): Block[] {
  const result: Block[] = [];
  for (const block of blocks) {
    const previous = result.at(-1);
    if (block.type === "table" && isCaption(previous, block)) {
      result.pop();
      result.push({ ...block, caption: previous.lines[0]! });
    } else {
      result.push(block);
    }
  }
  return result;
}

function headerlessTableAsParagraphs(table: Table): Paragraph[] {
  return table.rows.map((row) => ({
    type: "paragraph",
    lines: [row.cells.filter((cell) => cell !== "").join(" | ")],
    pageNo: row.pageNo,
    source: row.source,
  }));
}

function markdownRow(cells: string[], width: number): string {
  const padded = Array.from({ length: width }, (_, i) => cells[i] ?? "");
  return `| ${padded.join(" | ")} |`;
}

function labelledRow(header: string[], cells: string[]): string {
  return cells
    .map((cell, i) => ({ label: header[i] || `Column ${i + 1}`, value: cell.replaceAll("\\|", "|") }))
    .filter(({ value }) => value !== "")
    .map(({ label, value }) => `${label}: ${value}`)
    .join(" | ");
}

function tableChunks(table: Table, headingPath: string, lastHeading: string): Chunk[] {
  const width = columnCount(table);
  const tableHeader = `${markdownRow(table.header, width)}\n${markdownRow(Array(width).fill("---"), width)}`;
  const title = table.caption ?? lastHeading;
  const prefix = title ? `${title}\n\n${tableHeader}` : tableHeader;

  const pieces: TableRow[][] = [[]];
  let size = prefix.length;
  for (const row of table.rows) {
    const rowSize = markdownRow(row.cells, width).length + 1;
    if (size + rowSize > TABLE_MAX_CHARS && pieces.at(-1)!.length > 0) {
      pieces.push([]);
      size = prefix.length;
    }
    pieces.at(-1)!.push(row);
    size += rowSize;
  }

  return pieces
    .filter((rows) => rows.length > 0)
    .map((rows) => ({
      kind: "table" as const,
      headingPath,
      pageStart: Math.min(...rows.map((row) => row.pageNo)),
      pageEnd: Math.max(...rows.map((row) => row.pageNo)),
      pageSource: leastTrusted(rows.map((row) => row.source)),
      content: [prefix, ...rows.map((row) => markdownRow(row.cells, width))].join("\n"),
      lines: rows.map((row) => labelledRow(table.header, row.cells)).filter((line) => line !== ""),
      tableHeader,
    }));
}

class TextPacker {
  private paragraphs: Paragraph[] = [];
  private size = 0;

  constructor(private readonly emit: (chunk: Chunk) => void) {}

  add(paragraph: Paragraph, headingPath: string): void {
    const paragraphSize = paragraph.lines.reduce((total, line) => total + line.length + 1, 0);
    if (this.size > 0 && this.size + paragraphSize > TEXT_TARGET_CHARS) this.flush(headingPath);

    // Reached only by a paragraph longer than the target on its own, which is then split between sentences.
    let open: Paragraph = { ...paragraph, lines: [] };
    this.paragraphs.push(open);
    for (const line of paragraph.lines) {
      if (this.size > 0 && this.size + line.length > TEXT_TARGET_CHARS) {
        this.flush(headingPath);
        open = { ...paragraph, lines: [] };
        this.paragraphs.push(open);
      }
      open.lines.push(line);
      this.size += line.length + 1;
    }
  }

  flush(headingPath: string): void {
    const paragraphs = this.paragraphs.filter((paragraph) => paragraph.lines.length > 0);
    this.paragraphs = [];
    this.size = 0;
    if (paragraphs.length === 0) return;
    this.emit({
      kind: "text",
      headingPath,
      pageStart: Math.min(...paragraphs.map((paragraph) => paragraph.pageNo)),
      pageEnd: Math.max(...paragraphs.map((paragraph) => paragraph.pageNo)),
      pageSource: leastTrusted(paragraphs.map((paragraph) => paragraph.source)),
      content: paragraphs.map((paragraph) => paragraph.lines.join(" ")).join("\n\n"),
      lines: paragraphs.flatMap((paragraph) => paragraph.lines),
      tableHeader: null,
    });
  }
}

const HAS_ALPHANUMERIC = /[\p{L}\p{N}]/u;

export function chunkPages(pages: ParsedPage[]): Chunk[] {
  const blocks = attachCaptions(stitchTables(pages.flatMap(parsePage)));

  const chunks: Chunk[] = [];
  const packer = new TextPacker((chunk) => chunks.push(chunk));
  const headings: (string | undefined)[] = [];
  const path = () => headings.filter((heading) => heading).join(" > ");

  for (const block of blocks) {
    if (block.type === "heading") {
      packer.flush(path());
      headings.length = block.level - 1;
      headings[block.level - 1] = block.text;
    } else if (block.type === "paragraph") {
      packer.add(block, path());
    } else if (block.header.length === 0) {
      for (const paragraph of headerlessTableAsParagraphs(block)) packer.add(paragraph, path());
    } else {
      packer.flush(path());
      chunks.push(...tableChunks(block, path(), headings.findLast((heading) => heading) ?? ""));
    }
  }
  packer.flush(path());

  return chunks.filter((chunk) => chunk.lines.length > 0 && HAS_ALPHANUMERIC.test(chunk.content));
}
