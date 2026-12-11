import type { ApiErrorBody, DeleteDocumentResponse, DocumentDetail } from "@grounded/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma, withUser } from "../../src/db/prisma";
import { lockDocument } from "../../src/repositories/document.repository";
import { deleteDocumentInTransaction } from "../../src/services/document.service";
import { filterStillCurrent } from "../../src/services/retrieval.service";
import {
  client,
  countRows,
  insertAnswer,
  inspectAsTwoPagePdf,
  markReady,
  saveAnswer,
  signUp,
  uploadDocument,
  type Account,
} from "./helpers";

vi.mock("../../src/lib/ingest/inspect", () => ({ inspectUpload: async () => inspectAsTwoPagePdf }));

interface StoredMessage {
  status: string;
  content: string;
  sentences: unknown[];
  notes: unknown[];
  citations: number;
}

async function readMessage(messageId: string): Promise<StoredMessage> {
  const message = await prisma.message.findUniqueOrThrow({
    where: { id: messageId },
    select: { status: true, content: true, sentences: true, notes: true, _count: { select: { citations: true } } },
  });
  const { _count, ...stored } = message;
  return { ...stored, sentences: stored.sentences as unknown[], notes: stored.notes as unknown[], citations: _count.citations };
}

const REDACTED: StoredMessage = { status: "redacted", content: "", sentences: [], notes: [], citations: 0 };

async function countLockWaitsOnSourceCheck(): Promise<number> {
  const rows = await prisma.$queryRaw<{ waiting: number }[]>`
    SELECT count(*)::int AS waiting FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FOR SHARE%'`;
  return rows[0]?.waiting ?? 0;
}

async function readyDocument(account: Account, filename: string): Promise<DocumentDetail> {
  const document = await uploadDocument(account, { filename });
  await markReady(account.user.id, document.id, document.current.id);
  return document;
}

let alice: Account;
let contract: DocumentDetail;
let contractVersionIds: string[];
let handbook: DocumentDetail;

beforeEach(async () => {
  alice = await signUp();
  const v1 = await readyDocument(alice, "Contract.pdf");
  const v2 = await uploadDocument(alice, { filename: "Contract.pdf", documentId: v1.id });
  await markReady(alice.user.id, v2.id, v2.current.id);
  contract = v2;
  contractVersionIds = v2.versions.map((v) => v.id);
  handbook = await readyDocument(alice, "Handbook.pdf");
});

describe("DELETE /api/documents/:id", () => {
  it("removes the document's rows from every table", async () => {
    await saveAnswer(alice.user.id, [contract]);

    const res = await client(alice).delete(`/api/documents/${contract.id}`);

    expect(res.status).toBe(200);
    expect(await countRows("documents", "id", contract.id)).toBe(0);
    expect(await countRows("document_versions", "document_id", contract.id)).toBe(0);
    expect(await countRows("chunks", "document_id", contract.id)).toBe(0);
    expect(await countRows("citations", "document_id", contract.id)).toBe(0);
    for (const versionId of contractVersionIds) {
      expect(await countRows("document_files", "version_id", versionId)).toBe(0);
      expect(await countRows("pages", "version_id", versionId)).toBe(0);
    }
    expect((await client(alice).get(`/api/documents/${contract.id}`)).status).toBe(404);
    expect((await client(alice).get(`/api/documents/${contract.id}/file`)).status).toBe(404);
  });

  it("reports what was deleted", async () => {
    await saveAnswer(alice.user.id, [contract]);
    await saveAnswer(alice.user.id, [contract, handbook]);
    await saveAnswer(alice.user.id, [handbook]);

    const res = await client(alice).delete(`/api/documents/${contract.id}`);

    expect(res.body).toEqual({
      // Both versions were marked ready with two passages each.
      deleted: { versions: 2, passages: 4, answersRedacted: 2 },
    } satisfies DeleteDocumentResponse);
  });

  it("blanks an answer that quoted the document and deletes its citations", async () => {
    const answer = await saveAnswer(alice.user.id, [contract]);
    expect(await readMessage(answer)).toMatchObject({ status: "answered", content: "The fee is 2%.", citations: 1 });

    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);

    expect(await readMessage(answer)).toEqual(REDACTED);
  });

  it("blanks an answer that quoted several documents as a whole", async () => {
    const answer = await saveAnswer(alice.user.id, [handbook, contract]);

    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);

    // Its citation of the surviving document goes too: nothing may point at text that is gone.
    expect(await readMessage(answer)).toEqual(REDACTED);
    expect(await countRows("citations", "document_id", handbook.id)).toBe(0);
  });

  it("blanks a not-found reply that listed the document's passages as related", async () => {
    const reply = await saveAnswer(alice.user.id, [contract], "not_found");

    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);

    expect(await readMessage(reply)).toEqual(REDACTED);
  });

  it("blanks an answer that quoted an earlier version of the document", async () => {
    const earlier = { ...contract, current: contract.versions[1]! };
    const answer = await saveAnswer(alice.user.id, [earlier]);

    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);

    expect(await readMessage(answer)).toEqual(REDACTED);
  });

  it("leaves an answer that quoted only another document untouched", async () => {
    const answer = await saveAnswer(alice.user.id, [handbook]);
    const before = await readMessage(answer);

    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);

    expect(await readMessage(answer)).toEqual(before);
    expect(before).toMatchObject({ status: "answered", content: "The fee is 2%.", citations: 1 });
  });

  it("leaves the user's other documents intact", async () => {
    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);

    const res = await client(alice).get(`/api/documents/${handbook.id}`).expect(200);
    expect(res.body.document.current).toMatchObject({ status: "ready", isCurrent: true });
    expect(await countRows("chunks", "document_id", handbook.id)).toBe(2);
    expect(await countRows("pages", "version_id", handbook.current.id)).toBe(2);
    expect((await client(alice).get(`/api/documents/${handbook.id}/file`)).status).toBe(200);
  });

  it("leaves another user's answers alone", async () => {
    const bob = await signUp();
    const bobsDocument = await readyDocument(bob, "Contract.pdf");
    const bobsAnswer = await saveAnswer(bob.user.id, [bobsDocument]);

    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);

    expect(await readMessage(bobsAnswer)).toMatchObject({ status: "answered", citations: 1 });
  });

  it("is 404 the second time", async () => {
    await client(alice).delete(`/api/documents/${contract.id}`).expect(200);
    const res = await client(alice).delete(`/api/documents/${contract.id}`);
    expect(res.status).toBe(404);
    expect((res.body as ApiErrorBody).error.code).toBe("not_found");
  });

  it("waits for an answer that is being saved, then blanks it too", async () => {
    // The answer is written but not committed when the delete arrives; the delete must not miss it.
    let commitAnswer!: () => void;
    const mayCommit = new Promise<void>((resolve) => (commitAnswer = resolve));
    let answerWritten!: (messageId: string) => void;
    const written = new Promise<string>((resolve) => (answerWritten = resolve));
    const saving = withUser(alice.user.id, async (tx) => {
      answerWritten(await insertAnswer(tx, alice.user.id, [contract]));
      await mayCommit;
    });
    const answer = await written;

    let deleteFinished = false;
    const deleting = client(alice)
      .delete(`/api/documents/${contract.id}`)
      .then((res) => {
        deleteFinished = true;
        return res;
      });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(deleteFinished).toBe(false);

    commitAnswer();
    await saving;
    const res = await deleting;

    expect(res.status).toBe(200);
    expect((res.body as DeleteDocumentResponse).deleted.answersRedacted).toBe(1);
    expect(await readMessage(answer)).toEqual(REDACTED);
  });

  it("makes an answer that re-checks its sources mid-delete wait for it, without a deadlock", async () => {
    const userId = alice.user.id;
    let checking: Promise<{ versionId: string }[]> | undefined;

    const deleted = await withUser(userId, async (tx) => {
      await lockDocument(tx, userId, contract.id);
      checking = withUser(userId, (answerTx) => filterStillCurrent(answerTx, userId, [{ versionId: contract.current.id }]));
      await expect.poll(countLockWaitsOnSourceCheck).toBe(1);
      return deleteDocumentInTransaction(tx, userId, contract.id);
    });

    expect(deleted.versions).toBe(2);
    await expect(checking).resolves.toEqual([]);
  });

  it("changes nothing at all when the delete cannot complete", async () => {
    const answer = await saveAnswer(alice.user.id, [contract]);

    const aborted = withUser(alice.user.id, async (tx) => {
      await deleteDocumentInTransaction(tx, alice.user.id, contract.id);
      throw new Error("connection lost before commit");
    });

    await expect(aborted).rejects.toThrow("connection lost before commit");
    expect(await readMessage(answer)).toMatchObject({ status: "answered", content: "The fee is 2%.", citations: 1 });
    expect(await countRows("chunks", "document_id", contract.id)).toBe(4);
    expect((await client(alice).get(`/api/documents/${contract.id}`)).status).toBe(200);
  });
});
