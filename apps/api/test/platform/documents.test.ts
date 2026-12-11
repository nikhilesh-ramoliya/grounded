import { createHash } from "node:crypto";
import type {
  ApiErrorBody,
  DocumentDetail,
  DocumentListResponse,
  DocumentResponse,
  PageResponse,
  UsageResponse,
} from "@grounded/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { config } from "../../src/config";
import { prisma, withUser } from "../../src/db/prisma";
import { UploadRejected } from "../../src/lib/ingest/errors";
import { inspectUpload } from "../../src/lib/ingest/inspect";
import {
  client,
  countRows,
  distinctPdf,
  inspectAsTwoPagePdf,
  markFailed,
  markReady,
  signUp,
  upload,
  uploadDocument,
  type Account,
} from "./helpers";

vi.mock("../../src/lib/ingest/inspect", () => ({ inspectUpload: vi.fn() }));

const errorOf = (res: { body: unknown }) => (res.body as ApiErrorBody).error;

async function getDocument(account: Account, id: string): Promise<DocumentDetail> {
  const res = await client(account).get(`/api/documents/${id}`).expect(200);
  return (res.body as DocumentResponse).document;
}

async function listDocuments(account: Account): Promise<DocumentListResponse["documents"]> {
  const res = await client(account).get("/api/documents").expect(200);
  return (res.body as DocumentListResponse).documents;
}

async function pagesUsed(account: Account): Promise<number> {
  const res = await client(account).get("/api/usage").expect(200);
  return (res.body as UsageResponse).pages.used;
}

let alice: Account;

beforeEach(async () => {
  vi.mocked(inspectUpload).mockReset().mockResolvedValue(inspectAsTwoPagePdf);
  alice = await signUp();
});

describe("uploading a new document", () => {
  it("stores it as version 1, queued for processing, and charges its pages", async () => {
    const bytes = await distinctPdf();

    const res = await upload(alice, { bytes, filename: "Master Agreement.pdf" });

    expect(res.status).toBe(201);
    const document = (res.body as DocumentResponse).document;
    expect(document).toMatchObject({
      title: "Master Agreement",
      versionCount: 1,
      canRestorePrevious: false,
      summary: null,
      suggestedQuestions: [],
      warnings: [],
      current: {
        versionNo: 1,
        filename: "Master Agreement.pdf",
        mime: "application/pdf",
        sizeBytes: bytes.length,
        status: "queued",
        isCurrent: true,
        pageCount: 2,
        pagesDone: 0,
        error: null,
        hasContent: true,
        readyAt: null,
      },
    });
    expect(document.versions).toEqual([document.current]);
    expect(new Date(document.createdAt).toISOString()).toBe(document.createdAt);
    expect(await pagesUsed(alice)).toBe(2);
  });

  it("hands the bytes and the file name to inspectUpload before storing anything", async () => {
    const bytes = await distinctPdf();
    await upload(alice, { bytes, filename: "Master Agreement.pdf" });
    expect(inspectUpload).toHaveBeenCalledWith(bytes, "Master Agreement.pdf");
  });

  it("stores nothing when inspection rejects the file", async () => {
    vi.mocked(inspectUpload).mockRejectedValue(new UploadRejected("unsupported_file", "Unsupported file type."));

    const res = await upload(alice, { filename: "photo.png" });

    expect(res.status).toBe(415);
    expect(errorOf(res).code).toBe("unsupported_file");
    expect(await listDocuments(alice)).toEqual([]);
    expect(await pagesUsed(alice)).toBe(0);
  });

  it("is 400 bad_request without a file, with a second file, or with an unknown intent", async () => {
    const noFile = await client(alice).post("/api/documents").field("intent", "new");
    const twoFiles = await client(alice)
      .post("/api/documents")
      .attach("file", await distinctPdf(), "a.pdf")
      .attach("file", await distinctPdf(), "b.pdf");
    const badIntent = await client(alice)
      .post("/api/documents")
      .attach("file", await distinctPdf(), "a.pdf")
      .field("intent", "replace");

    for (const res of [noFile, twoFiles, badIntent]) {
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe("bad_request");
    }
    expect(await listDocuments(alice)).toEqual([]);
  });

  it("keeps a non-ASCII file name and strips control characters from it", async () => {
    const document = await uploadDocument(alice, { filename: "Bericht\n für März.pdf" });
    expect(document.current.filename).toBe("Bericht für März.pdf");
    expect(document.title).toBe("Bericht für März");
  });

  it("is 400 bad_request, not a server error, when the multipart body cannot be parsed", async () => {
    // A raw control character in a part header is rejected by the parser itself.
    const res = await upload(alice, { filename: "bell\u0007.pdf" });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe("bad_request");
  });

  it("lists documents newest first", async () => {
    const first = await uploadDocument(alice, { filename: "First.pdf" });
    const second = await uploadDocument(alice, { filename: "Second.pdf" });

    const documents = await listDocuments(alice);

    expect(documents.map((d) => d.id)).toEqual([second.id, first.id]);
    expect(documents[0]).not.toHaveProperty("versions");
  });
});

describe("versioning", () => {
  it("makes the old version not current in the same request that uploads the new one", async () => {
    const v1 = await uploadDocument(alice, { filename: "Master Agreement.pdf" });
    await markReady(alice.user.id, v1.id, v1.current.id);

    const res = await upload(alice, { documentId: v1.id, filename: "Master Agreement (signed).pdf" });

    expect(res.status).toBe(201);
    const v2 = (res.body as DocumentResponse).document;
    expect(v2.id).toBe(v1.id);
    expect(v2.title).toBe("Master Agreement");
    expect(v2.versionCount).toBe(2);
    expect(v2.current).toMatchObject({ versionNo: 2, status: "queued", isCurrent: true });
    expect(v2.versions.map((v) => [v.versionNo, v.isCurrent, v.status])).toEqual([
      [2, true, "queued"],
      [1, false, "ready"],
    ]);

    // Retrieval's filter: nothing current and ready, although the new version is not processed yet.
    const answerable = await prisma.documentVersion.count({
      where: { documentId: v1.id, isCurrent: true, status: "ready" },
    });
    expect(answerable).toBe(0);
    expect(new Date(v2.updatedAt).getTime()).toBeGreaterThan(new Date(v1.updatedAt).getTime());
  });

  it("refuses a file identical to the current version with 409 duplicate_version", async () => {
    const bytes = await distinctPdf();
    const v1 = await uploadDocument(alice, { bytes });

    const res = await upload(alice, { bytes, documentId: v1.id });

    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe("duplicate_version");
    const after = await getDocument(alice, v1.id);
    expect(after.versionCount).toBe(1);
    expect(after.current).toMatchObject({ id: v1.current.id, isCurrent: true });
    expect(await pagesUsed(alice)).toBe(2);
  });

  it("asks before treating a same-named upload as a new document: 409 possible_version", async () => {
    const existing = await uploadDocument(alice, { filename: "Master Agreement.pdf" });

    const res = await upload(alice, { filename: "MASTER AGREEMENT.PDF" });

    expect(res.status).toBe(409);
    expect(errorOf(res)).toMatchObject({
      code: "possible_version",
      document: { id: existing.id, title: "Master Agreement" },
    });
    expect(await listDocuments(alice)).toHaveLength(1);
    expect(await countRows("document_versions", "user_id", alice.user.id)).toBe(1);
    expect(await pagesUsed(alice)).toBe(2);
  });

  it("creates a second document of the same name when intent is new", async () => {
    const existing = await uploadDocument(alice, { filename: "Master Agreement.pdf" });

    const res = await upload(alice, { filename: "Master Agreement.pdf", intent: "new" });

    expect(res.status).toBe(201);
    const separate = (res.body as DocumentResponse).document;
    expect(separate.id).not.toBe(existing.id);
    expect(separate).toMatchObject({ title: "Master Agreement", versionCount: 1, current: { versionNo: 1 } });
    expect(await listDocuments(alice)).toHaveLength(2);
    expect((await getDocument(alice, existing.id)).versionCount).toBe(1);
  });
});

describe("retry", () => {
  it("requeues a failed current version with a clean slate", async () => {
    const document = await uploadDocument(alice);
    await markFailed(alice.user.id, document.current.id);
    expect((await getDocument(alice, document.id)).current).toMatchObject({
      status: "failed",
      error: "No readable text was found in this file.",
    });

    const res = await client(alice).post(`/api/documents/${document.id}/retry`);

    expect(res.status).toBe(200);
    expect((res.body as DocumentResponse).document.current).toMatchObject({ status: "queued", error: null });
    const rows = await prisma.$queryRaw`
      SELECT attempts, locked_at, run_after <= now() AS due FROM document_versions WHERE id = ${document.current.id}::uuid`;
    expect(rows).toEqual([{ attempts: 0, locked_at: null, due: true }]);
  });

  it("is 409 conflict when the current version has not failed", async () => {
    const document = await uploadDocument(alice);
    const res = await client(alice).post(`/api/documents/${document.id}/retry`);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe("conflict");
  });
});

describe("restore", () => {
  async function documentWithFailedSecondVersion(): Promise<DocumentDetail> {
    const v1 = await uploadDocument(alice);
    await markReady(alice.user.id, v1.id, v1.current.id);
    const v2 = await uploadDocument(alice, { documentId: v1.id });
    await markFailed(alice.user.id, v2.current.id);
    return getDocument(alice, v1.id);
  }

  it("deletes the failed version and makes the previous one current again", async () => {
    const broken = await documentWithFailedSecondVersion();
    expect(broken.canRestorePrevious).toBe(true);
    const [failed, previous] = broken.versions;

    const res = await client(alice).post(`/api/documents/${broken.id}/restore`);

    expect(res.status).toBe(200);
    const restored = (res.body as DocumentResponse).document;
    expect(restored.canRestorePrevious).toBe(false);
    expect(restored.versionCount).toBe(1);
    expect(restored.current).toMatchObject({ id: previous!.id, versionNo: 1, status: "ready", isCurrent: true });
    expect(await countRows("document_versions", "id", failed!.id)).toBe(0);
    expect(await countRows("document_files", "version_id", failed!.id)).toBe(0);
    expect((await client(alice).get(`/api/documents/${broken.id}/pages/1`)).status).toBe(200);
  });

  it("is not offered, and is 409 conflict, once the previous version's content was purged", async () => {
    const broken = await documentWithFailedSecondVersion();
    const previous = broken.versions[1]!;
    await withUser(alice.user.id, (tx) =>
      tx.documentVersion.updateMany({ where: { id: previous.id }, data: { hasContent: false } }),
    );

    expect((await getDocument(alice, broken.id)).canRestorePrevious).toBe(false);
    const res = await client(alice).post(`/api/documents/${broken.id}/restore`);

    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe("conflict");
    expect((await getDocument(alice, broken.id)).versionCount).toBe(2);
  });

  it("is 409 conflict when the current version has not failed", async () => {
    const v1 = await uploadDocument(alice);
    await markReady(alice.user.id, v1.id, v1.current.id);
    await uploadDocument(alice, { documentId: v1.id });

    const res = await client(alice).post(`/api/documents/${v1.id}/restore`);

    expect(res.status).toBe(409);
    expect((await getDocument(alice, v1.id)).current.versionNo).toBe(2);
  });
});

describe("GET /:id/file", () => {
  it("returns the current version's exact bytes with safe headers", async () => {
    const bytes = await distinctPdf();
    const document = await uploadDocument(alice, { bytes, filename: "Q3 report (final).pdf" });

    const res = await client(alice).get(`/api/documents/${document.id}/file`).responseType("blob");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe("inline; filename*=UTF-8''Q3%20report%20%28final%29.pdf");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(sha256(res.body as Buffer)).toBe(sha256(bytes));
  });

  it("serves the new version's bytes once one is uploaded", async () => {
    const v1 = await uploadDocument(alice);
    const newer = await distinctPdf();
    await uploadDocument(alice, { bytes: newer, documentId: v1.id });

    const res = await client(alice).get(`/api/documents/${v1.id}/file`).responseType("blob");

    expect(sha256(res.body as Buffer)).toBe(sha256(newer));
  });

  it("serves text and markdown as plain text, never as a type a browser would render", async () => {
    vi.mocked(inspectUpload).mockResolvedValue({ mime: "text/markdown", pageCount: 1 });
    const markdown = Buffer.from("# Notes\n\n<script>alert(1)</script>\n");
    const document = await uploadDocument(alice, { bytes: markdown, filename: "notes.md" });

    const res = await client(alice).get(`/api/documents/${document.id}/file`);

    expect(res.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.text).toBe(markdown.toString());
  });
});

describe("GET /:id/pages/:pageNo", () => {
  it("returns the parsed page of the current version", async () => {
    const document = await uploadDocument(alice);
    await markReady(alice.user.id, document.id, document.current.id);

    const res = await client(alice).get(`/api/documents/${document.id}/pages/2`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      documentId: document.id,
      versionNo: 1,
      pageNo: 2,
      pageCount: 2,
      source: "text_layer",
      content: "Text of page 2.",
    } satisfies PageResponse);
  });

  it("is 404 for a page past the end, or before the version is processed", async () => {
    const document = await uploadDocument(alice);
    expect((await client(alice).get(`/api/documents/${document.id}/pages/1`)).status).toBe(404);

    await markReady(alice.user.id, document.id, document.current.id);
    expect((await client(alice).get(`/api/documents/${document.id}/pages/3`)).status).toBe(404);
  });

  it("reads an earlier version with ?version= while its content is still stored", async () => {
    const v1 = await uploadDocument(alice);
    await markReady(alice.user.id, v1.id, v1.current.id);
    await uploadDocument(alice, { documentId: v1.id });
    const page = `/api/documents/${v1.id}/pages/1`;

    // The current version (2) is not processed yet; version 1 still has its text.
    expect((await client(alice).get(page)).status).toBe(404);
    const earlier = await client(alice).get(`${page}?version=1`);
    expect(earlier.status).toBe(200);
    expect((earlier.body as PageResponse).versionNo).toBe(1);

    await withUser(alice.user.id, (tx) =>
      tx.documentVersion.updateMany({ where: { id: v1.current.id }, data: { hasContent: false } }),
    );
    expect((await client(alice).get(`${page}?version=1`)).status).toBe(404);
  });
});

describe("daily page quota", () => {
  it("refuses an upload that would exceed it with 429 and stores nothing", async () => {
    await withUser(alice.user.id, (tx) =>
      tx.$executeRaw`INSERT INTO usage_daily (user_id, day, pages)
                     VALUES (${alice.user.id}::uuid, current_date, ${config.DAILY_PAGE_QUOTA - 1})`,
    );

    const res = await upload(alice);

    expect(res.status).toBe(429);
    expect(errorOf(res).code).toBe("quota_exceeded");
    expect(await listDocuments(alice)).toEqual([]);
    expect(await countRows("document_files", "user_id", alice.user.id)).toBe(0);
    expect(await pagesUsed(alice)).toBe(config.DAILY_PAGE_QUOTA - 1);
  });

  it("allows an upload that lands exactly on the limit", async () => {
    await withUser(alice.user.id, (tx) =>
      tx.$executeRaw`INSERT INTO usage_daily (user_id, day, pages)
                     VALUES (${alice.user.id}::uuid, current_date, ${config.DAILY_PAGE_QUOTA - 2})`,
    );

    expect((await upload(alice)).status).toBe(201);
    expect(await pagesUsed(alice)).toBe(config.DAILY_PAGE_QUOTA);
  });
});

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
