import { randomUUID } from "node:crypto";
import {
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  type AuthResponse,
  type DocumentDetail,
  type DocumentResponse,
  type User,
} from "@grounded/shared";
import request from "supertest";
import { afterAll } from "vitest";
import { createApp } from "../../src/app";
import { EMBEDDING_DIMS } from "../../src/config";
import { disconnect, prisma, toVector, withUser, type Tx } from "../../src/db/prisma";
import { agreementPages, makePdf } from "../fixtures/pdf";

export const app = createApp();

afterAll(() => disconnect());

// Test files that upload must mock src/lib/ingest/inspect themselves.
export const inspectAsTwoPagePdf = { mime: "application/pdf", pageCount: 2 } as const;

export interface Account {
  user: User;
  email: string;
  password: string;
  cookie: string;
}

export function sessionCookieOf(res: request.Response): string {
  const header = (res.headers["set-cookie"] as unknown as string[] | undefined)?.[0];
  if (!header) throw new Error("the response did not set a cookie");
  return header.split(";")[0]!;
}

export function client(account?: Account) {
  const signedIn = (req: request.Test) => (account ? req.set("Cookie", account.cookie) : req);
  return {
    get: (url: string) => signedIn(request(app).get(url)),
    post: (url: string) => signedIn(request(app).post(url)).set(CSRF_HEADER, CSRF_HEADER_VALUE),
    delete: (url: string) => signedIn(request(app).delete(url)).set(CSRF_HEADER, CSRF_HEADER_VALUE),
  };
}

export async function signUp(): Promise<Account> {
  const email = `user-${randomUUID()}@example.test`;
  const password = "correct horse battery";
  const res = await client().post("/api/auth/signup").send({ email, password }).expect(201);
  return { user: (res.body as AuthResponse).user, email, password, cookie: sessionCookieOf(res) };
}

interface UploadOptions {
  filename?: string;
  bytes?: Buffer;
  documentId?: string;
  intent?: "new";
}

let distinctPdfs = 0;

// Distinct bytes, so an upload never counts as a duplicate of another.
export function distinctPdf(): Promise<Buffer> {
  distinctPdfs += 1;
  return makePdf(agreementPages(`${distinctPdfs}%`));
}

export async function upload(account: Account, options: UploadOptions = {}): Promise<request.Response> {
  const bytes = options.bytes ?? (await distinctPdf());
  const req = client(account)
    .post("/api/documents")
    .attach("file", bytes, options.filename ?? "Master Agreement.pdf");
  if (options.documentId) req.field("documentId", options.documentId);
  if (options.intent) req.field("intent", options.intent);
  return req;
}

export async function uploadDocument(account: Account, options: UploadOptions = {}): Promise<DocumentDetail> {
  const res = await upload(account, options);
  if (res.status !== 201) throw new Error(`upload failed with ${res.status}`);
  return (res.body as DocumentResponse).document;
}

export async function markReady(userId: string, documentId: string, versionId: string): Promise<void> {
  const embedding = toVector(new Array<number>(EMBEDDING_DIMS).fill(0.1));
  await withUser(userId, async (tx) => {
    for (const pageNo of [1, 2]) {
      const text = `Text of page ${pageNo}.`;
      await tx.page.create({ data: { versionId, userId, pageNo, source: "text_layer", content: text } });
      // Raw only because the model API cannot write the halfvec embedding.
      await tx.$executeRaw`
        INSERT INTO chunks
          (user_id, document_id, version_id, ordinal, kind, page_start, page_end, page_source, content, lines, embedding)
        VALUES (${userId}::uuid, ${documentId}::uuid, ${versionId}::uuid, ${pageNo - 1}, 'text', ${pageNo}, ${pageNo},
                'text_layer', ${text}, ${JSON.stringify([text])}::jsonb, ${embedding}::halfvec)`;
    }
    await tx.documentVersion.updateMany({
      where: { id: versionId, userId },
      data: { status: "ready", readyAt: new Date(), pageCount: 2, pagesDone: 2 },
    });
  });
}

export async function markFailed(userId: string, versionId: string): Promise<void> {
  await withUser(userId, (tx) =>
    tx.documentVersion.updateMany({
      where: { id: versionId, userId },
      data: { status: "failed", attempts: 3, error: "No readable text was found in this file." },
    }),
  );
}

export function saveAnswer(
  userId: string,
  cited: DocumentDetail[],
  status: "answered" | "not_found" = "answered",
): Promise<string> {
  return withUser(userId, (tx) => insertAnswer(tx, userId, cited, status));
}

export async function insertAnswer(
  tx: Tx,
  userId: string,
  cited: DocumentDetail[],
  status: "answered" | "not_found" = "answered",
): Promise<string> {
  const conversation = await tx.conversation.create({ data: { userId, title: "Test chat" }, select: { id: true } });
  const message = await tx.message.create({
    data: {
      conversationId: conversation.id,
      userId,
      role: "assistant",
      status,
      content: "The fee is 2%.",
      sentences: [{ text: "The fee is 2%.", citations: [0] }],
      notes: ["sources_conflict"],
    },
    select: { id: true },
  });
  for (const [idx, document] of cited.entries()) {
    await tx.citation.create({
      data: {
        messageId: message.id,
        userId,
        idx,
        kind: status === "answered" ? "support" : "related",
        documentId: document.id,
        versionId: document.current.id,
        documentTitle: document.title,
        versionNo: document.current.versionNo,
        pageSource: "text_layer",
        quote: "a management fee of 2% of monthly revenue",
      },
    });
  }
  return message.id;
}

// As the owning role, so zero means gone rather than hidden by row-level security; table and column are test constants.
export async function countRows(table: string, column: string, value: string): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<{ count: number }[]>(
    `SELECT count(*)::int AS count FROM ${table} WHERE ${column} = $1::uuid`,
    value,
  );
  return rows[0]?.count ?? 0;
}
