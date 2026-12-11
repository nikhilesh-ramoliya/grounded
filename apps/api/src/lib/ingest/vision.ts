import { PDFDocument } from "pdf-lib";
import { AiError, type AiProvider } from "../../ai/provider";
import { errorKind, log } from "../../logger";
import { transcriptionMatchesTextLayer } from "./numbers";

interface VisionPage {
  pageNo: number;
  textLayer: string;
  isScanned: boolean;
}

// Small enough that the reply stays well inside the model's output limit.
const BATCH_PAGES = 8;

const HAS_ALPHANUMERIC = /[\p{L}\p{N}]/u;

function isAcceptable(page: VisionPage, markdown: string): boolean {
  if (!HAS_ALPHANUMERIC.test(markdown)) return false;
  return page.isScanned || transcriptionMatchesTextLayer(markdown, page.textLayer);
}

export async function transcribeChecked(
  pdf: Uint8Array,
  pages: VisionPage[],
  ai: AiProvider,
  onBatchDone: (pageCount: number) => Promise<void>,
): Promise<Map<number, string>> {
  const accepted = new Map<number, string>();
  if (pages.length === 0) return accepted;

  // Once the model is down, the remaining pages keep their text layer instead of waiting out a backoff each.
  let available = true;
  const unavailable = (err: unknown): undefined => {
    available = false;
    log.warn("vision_unavailable", { kind: errorKind(err) });
  };

  // pdf-lib can fail on a file pdf.js read; that is treated like an outage.
  const source = await PDFDocument.load(pdf).catch(unavailable);

  const transcribe = async (pageNos: number[]): Promise<Map<number, string> | undefined> => {
    if (!available || !source) return undefined;
    const subset = await extractPages(source, pageNos).catch(unavailable);
    if (!subset) return undefined;
    try {
      const transcribed = await ai.transcribePages(subset, pageNos);
      return new Map(transcribed.map((page) => [page.page, page.markdown]));
    } catch (err) {
      if (!(err instanceof AiError)) throw err;
      if (err.kind === "rate_limited" || err.kind === "unavailable") unavailable(err);
      // blocked and bad_output concern these pages only, so the caller retries them one by one.
      return undefined;
    }
  };

  for (let start = 0; start < pages.length; start += BATCH_PAGES) {
    const batch = pages.slice(start, start + BATCH_PAGES);
    const together = await transcribe(batch.map((page) => page.pageNo));
    for (const page of batch) {
      let markdown = together?.get(page.pageNo);
      // An empty reply for a scan is a blank page, not a failure, so it is not retried.
      const retry = markdown === undefined || (!page.isScanned && !isAcceptable(page, markdown));
      if (retry) markdown = (await transcribe([page.pageNo]))?.get(page.pageNo);
      if (markdown !== undefined && isAcceptable(page, markdown)) accepted.set(page.pageNo, markdown);
    }
    await onBatchDone(batch.length);
  }
  return accepted;
}

async function extractPages(source: PDFDocument, pageNos: number[]): Promise<Uint8Array> {
  const subset = await PDFDocument.create();
  const copied = await subset.copyPages(
    source,
    pageNos.map((pageNo) => pageNo - 1),
  );
  for (const page of copied) subset.addPage(page);
  return subset.save();
}
