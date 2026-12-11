import { describe, expect, it } from "vitest";
import { config } from "../../src/config";
import { UploadRejected } from "../../src/lib/ingest/errors";
import { inspectUpload } from "../../src/lib/ingest/inspect";
import { makePdf } from "../fixtures/pdf";

async function rejectionOf(bytes: Buffer, filename: string): Promise<string> {
  const err: unknown = await inspectUpload(bytes, filename).catch((caught: unknown) => caught);
  expect(err).toBeInstanceOf(UploadRejected);
  return (err as UploadRejected).code;
}

describe("inspectUpload", () => {
  it("reads the type and page count of a PDF, a .txt and a .md file", async () => {
    const pdf = await makePdf([{ paragraphs: ["One."] }, { paragraphs: ["Two."] }]);
    expect(await inspectUpload(pdf, "a.pdf")).toEqual({ mime: "application/pdf", pageCount: 2 });
    expect(await inspectUpload(Buffer.from("Notes"), "a.txt")).toEqual({ mime: "text/plain", pageCount: 1 });
    expect(await inspectUpload(Buffer.from("# Notes"), "a.md")).toEqual({ mime: "text/markdown", pageCount: 1 });
  });

  it("rejects a type it cannot process as unsupported_file", async () => {
    expect(await rejectionOf(Buffer.from("GIF89a"), "photo.gif")).toBe("unsupported_file");
  });

  it("rejects a damaged PDF, binary text and an empty file as unreadable_file", async () => {
    expect(await rejectionOf(Buffer.from("not a pdf"), "report.pdf")).toBe("unreadable_file");
    expect(await rejectionOf(Buffer.from([0x68, 0x00, 0x69]), "notes.txt")).toBe("unreadable_file");
    expect(await rejectionOf(Buffer.from("  \n"), "notes.md")).toBe("unreadable_file");
  });

  it("rejects a PDF over the page limit as too_many_pages", async () => {
    const pdf = await makePdf(Array.from({ length: config.MAX_PAGES + 1 }, () => ({ blank: true })));
    expect(await rejectionOf(pdf, "long.pdf")).toBe("too_many_pages");
  });
});
