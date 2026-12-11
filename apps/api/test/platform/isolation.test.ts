import { randomUUID } from "node:crypto";
import type { ApiErrorBody, DocumentDetail, DocumentListResponse } from "@grounded/shared";
import type request from "supertest";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { EMBEDDING_DIMS } from "../../src/config";
import { prisma, toVector, withUser, type Tx } from "../../src/db/prisma";
import {
  client,
  countRows,
  inspectAsTwoPagePdf,
  markFailed,
  markReady,
  saveAnswer,
  signUp,
  upload,
  uploadDocument,
  type Account,
} from "./helpers";

vi.mock("../../src/lib/ingest/inspect", () => ({ inspectUpload: async () => inspectAsTwoPagePdf }));

const TENANT_TABLES = ["documents", "document_versions", "document_files", "pages", "chunks", "citations"] as const;

// to_jsonb because Prisma cannot deserialize tsvector or halfvec; `table` is always a constant above, never input.
function selectEverything(tx: Tx, table: string): Promise<unknown[]> {
  return tx.$queryRawUnsafe(`SELECT to_jsonb(t) AS row FROM ${table} AS t`);
}

// Prisma wraps the Postgres code (P2010 for raw queries, P2039 for the model API); assert the original one.
const postgresCode = (code: string) => ({ meta: { driverAdapterError: { cause: { originalCode: code } } } });

let alice: Account;
let bob: Account;
let alicesDocument: DocumentDetail;

beforeAll(async () => {
  alice = await signUp();
  bob = await signUp();
  alicesDocument = await uploadDocument(alice);
  await markReady(alice.user.id, alicesDocument.id, alicesDocument.current.id);
  await saveAnswer(alice.user.id, [alicesDocument]);
});

function expectNotFound(res: request.Response): void {
  expect(res.status).toBe(404);
  expect((res.body as ApiErrorBody).error.code).toBe("not_found");
  expect(JSON.stringify(res.body)).not.toContain(alicesDocument.title);
}

function everyRouteFor(account: Account, id: string): Record<string, () => Promise<request.Response>> {
  const as = client(account);
  return {
    "GET /:id": async () => as.get(`/api/documents/${id}`),
    "GET /:id/file": async () => as.get(`/api/documents/${id}/file`),
    "GET /:id/pages/1": async () => as.get(`/api/documents/${id}/pages/1`),
    "GET /:id/pages/1?version=1": async () => as.get(`/api/documents/${id}/pages/1?version=1`),
    "POST /:id/retry": async () => as.post(`/api/documents/${id}/retry`),
    "POST /:id/restore": async () => as.post(`/api/documents/${id}/restore`),
    "DELETE /:id": async () => as.delete(`/api/documents/${id}`),
  };
}

describe("another user's document through the API", () => {
  it("is readable by its owner (so the 404s below are not vacuous)", async () => {
    for (const [route, call] of Object.entries(everyRouteFor(alice, alicesDocument.id))) {
      if (route.startsWith("GET")) expect((await call()).status, route).toBe(200);
    }
  });

  it("is 404 not_found on every route, never 403 and never data", async () => {
    for (const [route, call] of Object.entries(everyRouteFor(bob, alicesDocument.id))) {
      const res = await call();
      expect(res.status, route).toBe(404);
      expectNotFound(res);
    }
  });

  it("cannot be given a new version", async () => {
    const res = await upload(bob, { documentId: alicesDocument.id, filename: "takeover.pdf" });
    expectNotFound(res);
  });

  it("cannot be retried or restored even when it is in a state that allows it", async () => {
    const carol = await signUp();
    const v1 = await uploadDocument(carol, { filename: "Policy.pdf" });
    await markReady(carol.user.id, v1.id, v1.current.id);
    const v2 = await uploadDocument(carol, { filename: "Policy.pdf", documentId: v1.id });
    await markFailed(carol.user.id, v2.current.id);

    expectNotFound(await client(bob).post(`/api/documents/${v1.id}/retry`));
    expectNotFound(await client(bob).post(`/api/documents/${v1.id}/restore`));
    expect(await countRows("document_versions", "document_id", v1.id)).toBe(2);
  });

  it("is untouched by all of the above", async () => {
    const res = await client(alice).get(`/api/documents/${alicesDocument.id}`);
    expect(res.status).toBe(200);
    expect(res.body.document).toMatchObject({
      id: alicesDocument.id,
      versionCount: 1,
      current: { id: alicesDocument.current.id, status: "ready", isCurrent: true },
    });
    expect(await countRows("chunks", "document_id", alicesDocument.id)).toBe(2);
  });

  it("does not appear in the other user's list", async () => {
    const res = await client(bob).get("/api/documents");
    expect(res.status).toBe(200);
    expect((res.body as DocumentListResponse).documents).toEqual([]);
  });

  it("does not make the other user's upload of the same name look like a new version", async () => {
    const dave = await signUp();
    const res = await upload(dave, { filename: "Master Agreement.pdf" });
    expect(res.status).toBe(201);
    expect(res.body.document.id).not.toBe(alicesDocument.id);
  });
});

describe("ids that cannot be a document", () => {
  it("an unknown uuid is 404 on every route", async () => {
    for (const [route, call] of Object.entries(everyRouteFor(alice, randomUUID()))) {
      expect((await call()).status, route).toBe(404);
    }
  });

  it("a malformed id is 404 on every route, not a database error", async () => {
    for (const id of ["not-a-uuid", "123", "00000000-0000-0000-0000-00000000000g"]) {
      for (const [route, call] of Object.entries(everyRouteFor(alice, id))) {
        const res = await call();
        expect(res.status, `${route} with ${id}`).toBe(404);
        expect((res.body as ApiErrorBody).error.code).toBe("not_found");
      }
      const newVersion = await upload(alice, { documentId: id });
      expect(newVersion.status, `POST / with documentId ${id}`).toBe(404);
      expect((newVersion.body as ApiErrorBody).error.code).toBe("not_found");
    }
  });

  it("a malformed page number is 404 and a malformed version is 400", async () => {
    const pages = `/api/documents/${alicesDocument.id}/pages`;
    for (const pageNo of ["0", "abc", "1.5", "-1", "99999999999"]) {
      expect((await client(alice).get(`${pages}/${pageNo}`)).status, pageNo).toBe(404);
    }
    expect((await client(alice).get(`${pages}/1?version=abc`)).status).toBe(400);
  });
});

describe("row-level security on its own", () => {
  it("shows Bob none of Alice's rows when the query has no WHERE clause", async () => {
    for (const table of TENANT_TABLES) {
      expect(await countRows(table, "user_id", alice.user.id), table).toBeGreaterThan(0);
      const seenByBob = await withUser(bob.user.id, (tx) => selectEverything(tx, table));
      expect(seenByBob, table).toEqual([]);
    }
  });

  it("makes Bob's unfiltered UPDATE and DELETE touch nothing of Alice's", async () => {
    const before = await countRows("chunks", "user_id", alice.user.id);

    const changed = await withUser(bob.user.id, async (tx) => {
      const updated = await tx.$executeRaw`UPDATE documents SET title = 'taken over'`;
      const deleted = await tx.$executeRaw`DELETE FROM chunks`;
      return updated + deleted;
    });

    expect(changed).toBe(0);
    expect(await countRows("chunks", "user_id", alice.user.id)).toBe(before);
    const rows = await prisma.document.findMany({ where: { id: alicesDocument.id }, select: { title: true } });
    expect(rows[0]?.title).toBe(alicesDocument.title);
  });

  it("rejects Bob inserting a passage under Alice's user id", async () => {
    const insertAsAlice = withUser(bob.user.id, (tx) =>
      tx.$executeRaw`
        INSERT INTO chunks
          (user_id, document_id, version_id, ordinal, kind, page_source, content, lines, embedding)
        VALUES (${alice.user.id}::uuid, ${alicesDocument.id}::uuid, ${alicesDocument.current.id}::uuid, 99, 'text',
                'plain', 'planted', '["planted"]', ${toVector(new Array<number>(EMBEDDING_DIMS).fill(0.1))}::halfvec)`,
    );

    await expect(insertAsAlice).rejects.toMatchObject({
      ...postgresCode("42501"),
      message: expect.stringContaining("row-level security"),
    });
    expect(await countRows("chunks", "document_id", alicesDocument.id)).toBe(2);
  });

  it("rejects Bob attaching his own passage to Alice's document", async () => {
    // The policy allows Bob's user id; only the composite foreign key (document_id, user_id) refuses the link.
    const crossLink = withUser(bob.user.id, (tx) =>
      tx.$executeRaw`
        INSERT INTO chunks
          (user_id, document_id, version_id, ordinal, kind, page_source, content, lines, embedding)
        VALUES (${bob.user.id}::uuid, ${alicesDocument.id}::uuid, ${alicesDocument.current.id}::uuid, 99, 'text',
                'plain', 'planted', '["planted"]', ${toVector(new Array<number>(EMBEDDING_DIMS).fill(0.1))}::halfvec)`,
    );

    await expect(crossLink).rejects.toMatchObject(postgresCode("23503"));
  });

  it("shows nothing to the tenant role when no user is set", async () => {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL ROLE grounded_app`;
      for (const table of TENANT_TABLES) {
        expect(await selectEverything(tx, table), table).toEqual([]);
      }
    });
  });

  it("keeps identity tables out of the tenant role's reach entirely", async () => {
    for (const table of ["users", "sessions"]) {
      const read = withUser(bob.user.id, (tx) => selectEverything(tx, table));
      await expect(read, table).rejects.toMatchObject(postgresCode("42501"));
    }
  });
});
