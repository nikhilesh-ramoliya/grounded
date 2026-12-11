import path from "node:path";
import { getDocumentProxy } from "unpdf";
import { config } from "../../config";
import { UploadRejected } from "./errors";

type UploadMime = "application/pdf" | "text/plain" | "text/markdown";

interface UploadInspection {
  mime: UploadMime;
  pageCount: number;
}

const PDF_MAGIC = Buffer.from("%PDF-");

const TEXT_MIME: Record<string, UploadMime> = {
  ".txt": "text/plain",
  ".md": "text/markdown",
};

function unreadable(message: string): UploadRejected {
  return new UploadRejected("unreadable_file", message);
}

export async function inspectUpload(bytes: Buffer, filename: string): Promise<UploadInspection> {
  const extension = path.extname(filename).toLowerCase();

  if (bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    return { mime: "application/pdf", pageCount: await countPdfPages(bytes) };
  }
  // A .pdf without a PDF header is a damaged file, not an unsupported type.
  if (extension === ".pdf") throw unreadable("This PDF is encrypted or damaged.");

  const textMime = TEXT_MIME[extension];
  if (textMime) {
    assertReadableText(bytes);
    return { mime: textMime, pageCount: 1 };
  }
  throw new UploadRejected("unsupported_file", "Only PDF, .txt and .md files can be uploaded.");
}

async function countPdfPages(bytes: Buffer): Promise<number> {
  let pageCount: number;
  try {
    // A copy: pdf.js detaches the buffer it is given, and the caller still has to hash and store these bytes.
    const pdf = await getDocumentProxy(Uint8Array.from(bytes));
    pageCount = pdf.numPages;
    await pdf.loadingTask.destroy();
  } catch {
    throw unreadable("This PDF is encrypted or damaged.");
  }
  if (pageCount < 1) throw unreadable("This PDF has no pages.");
  if (pageCount > config.MAX_PAGES) {
    throw new UploadRejected(
      "too_many_pages",
      `This PDF has ${pageCount} pages. The limit is ${config.MAX_PAGES} pages per document.`,
    );
  }
  return pageCount;
}

function assertReadableText(bytes: Buffer): void {
  // A NUL byte means binary or UTF-16 data, and Postgres text cannot hold it.
  if (bytes.includes(0)) throw unreadable("This file is not plain text. Save it as UTF-8 text and try again.");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw unreadable("This file is not plain text. Save it as UTF-8 text and try again.");
  }
  if (text.trim() === "") throw unreadable("This file is empty.");
}
