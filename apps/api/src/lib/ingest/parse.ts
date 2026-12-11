import type { DocumentWarning, PageSource } from "@grounded/shared";
import { extractTextItems } from "unpdf";
import type { AiProvider } from "../../ai/provider";
import type { Config } from "../../config";
import type { ParsedPage } from "./chunk";
import { classifyPage, type PageKind } from "./classify";
import { IngestError, NO_READABLE_TEXT } from "./errors";
import type { PositionedText } from "./layout";
import { renderTextLayer } from "./text-layer";
import { transcribeChecked } from "./vision";

interface ParseResult {
  pages: ParsedPage[];
  warnings: DocumentWarning[];
}

interface ParseOptions {
  ai: AiProvider;
  mode: Config["PARSE_MODE"];
  onProgress: (pagesDone: number) => Promise<void>;
}

const HAS_ALPHANUMERIC = /[\p{L}\p{N}]/u;
// PDF text layers contain NUL, which Postgres text cannot hold.
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function cleanText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(CONTROL_CHARS, "").trim();
}

export async function parseUpload(bytes: Buffer, mime: string, options: ParseOptions): Promise<ParseResult> {
  const result = mime === "application/pdf" ? await parsePdf(bytes, options) : await parseText(bytes, options);
  if (!result.pages.some((page) => HAS_ALPHANUMERIC.test(page.content))) throw new IngestError(NO_READABLE_TEXT);
  return result;
}

async function parseText(bytes: Buffer, options: ParseOptions): Promise<ParseResult> {
  const content = cleanText(bytes.toString("utf8").replace(/^﻿/, ""));
  await options.onProgress(1);
  return { pages: [{ pageNo: 1, source: "plain", content }], warnings: [] };
}

async function readPositionedText(bytes: Buffer): Promise<PositionedText[][]> {
  try {
    // A copy: pdf.js detaches the buffer it is given.
    const { items } = await extractTextItems(Uint8Array.from(bytes));
    return items;
  } catch {
    throw new IngestError("This PDF is encrypted or damaged.");
  }
}

async function parsePdf(bytes: Buffer, { ai, mode, onProgress }: ParseOptions): Promise<ParseResult> {
  const positioned = await readPositionedText(bytes);
  const textLayers = renderTextLayer(positioned).map(cleanText);
  const kinds = positioned.map(classifyPage);

  const wantsVision = (kind: PageKind) => mode === "vision" || (mode === "auto" && kind !== "prose");
  const visionPages = kinds
    .map((kind, index) => ({ pageNo: index + 1, textLayer: textLayers[index]!, isScanned: kind === "scanned", kind }))
    .filter((page) => wantsVision(page.kind));

  let pagesDone = kinds.length - visionPages.length;
  await onProgress(pagesDone);
  const transcriptions = await transcribeChecked(bytes, visionPages, ai, async (pageCount) => {
    pagesDone += pageCount;
    await onProgress(pagesDone);
  });

  const pages: ParsedPage[] = [];
  const scanned: number[] = [];
  const degraded: number[] = [];
  const unreadable: number[] = [];

  kinds.forEach((kind, index) => {
    const pageNo = index + 1;
    const transcription = transcriptions.get(pageNo);
    if (transcription !== undefined) {
      const source: PageSource = kind === "scanned" ? "vision_unverified" : "vision";
      if (kind === "scanned") scanned.push(pageNo);
      pages.push({ pageNo, source, content: cleanText(transcription) });
      return;
    }
    if (kind === "scanned") unreadable.push(pageNo);
    else if (kind === "tabular" || wantsVision(kind)) degraded.push(pageNo);
    pages.push({ pageNo, source: "text_layer", content: textLayers[index]! });
  });

  return { pages, warnings: pageWarnings({ unreadable, scanned, degraded }) };
}

function pageWarnings(pages: { unreadable: number[]; scanned: number[]; degraded: number[] }): DocumentWarning[] {
  const warnings: Required<DocumentWarning>[] = [
    {
      code: "unreadable_pages",
      message: "No text could be read from some pages, so they cannot be searched.",
      pages: pages.unreadable,
    },
    {
      code: "scanned_pages",
      message: "Some pages are scans. Their text was transcribed by AI and could not be checked against the file.",
      pages: pages.scanned,
    },
    {
      code: "degraded_tables",
      message: "Tables on some pages could not be reconstructed. Their figures are exact, but the layout is flattened.",
      pages: pages.degraded,
    },
  ];
  return warnings.filter((warning) => warning.pages.length > 0);
}
