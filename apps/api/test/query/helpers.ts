import { randomUUID } from "node:crypto";
import type { ChatStreamEvent, PageSource, VersionStatus } from "@grounded/shared";
import express, { type Express } from "express";
import request from "supertest";
import type { AiProvider, GenerateJsonOptions } from "../../src/ai";
import { EMBEDDING_DIMS } from "../../src/config";
import { prisma, toVector } from "../../src/db/prisma";
import { HttpError } from "../../src/errors";
import { errorHandler } from "../../src/middleware/error-handler";
import { conversationRoutes } from "../../src/routes/conversation.routes";

function bucket(word: string): number {
  let hash = 2166136261;
  for (let i = 0; i < word.length; i += 1) {
    hash = Math.imul(hash ^ word.charCodeAt(i), 16777619);
  }
  return (hash >>> 0) % EMBEDDING_DIMS;
}

export function embed(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? ["empty"]) {
    const index = bucket(word);
    vector[index] = (vector[index] ?? 0) + 1;
  }
  const norm = Math.hypot(...vector);
  return vector.map((value) => value / norm);
}

type Script = (options: GenerateJsonOptions) => unknown;

export class ScriptedAi implements AiProvider {
  readonly name = "fake";
  readonly jsonCalls: GenerateJsonOptions[] = [];
  readonly embeddedQueries: string[] = [];

  answer: Script = () => ({ answerable: false, sentences: [], conflict: false });
  rewrite: Script = (options) => ({ query: /Latest question: (.*)$/m.exec(options.user)?.[1] ?? "" });
  beforeEmbedQuery: () => Promise<void> = async () => {};

  async embedDocuments(inputs: { title: string; text: string }[]): Promise<number[][]> {
    return inputs.map((input) => embed(input.text));
  }

  async embedQuery(text: string): Promise<number[]> {
    this.embeddedQueries.push(text);
    await this.beforeEmbedQuery();
    return embed(text);
  }

  async transcribePages(): Promise<never[]> {
    return [];
  }

  async generateJson(options: GenerateJsonOptions): Promise<unknown> {
    this.jsonCalls.push(options);
    return options.role === "answer" ? this.answer(options) : this.rewrite(options);
  }

  get answerCalls(): GenerateJsonOptions[] {
    return this.jsonCalls.filter((call) => call.role === "answer");
  }

  get rewriteCalls(): GenerateJsonOptions[] {
    return this.jsonCalls.filter((call) => call.role === "utility");
  }

  get everythingSent(): string {
    return [...this.jsonCalls.flatMap((call) => [call.system, call.user]), ...this.embeddedQueries].join("\n");
  }
}

export function lineId(prompt: string, needle: string): string {
  for (const line of prompt.split("\n")) {
    const match = /^\[(S\d+\.\d+)\] /.exec(line);
    if (match?.[1] && line.includes(needle)) return match[1];
  }
  throw new Error(`no source line contains "${needle}"`);
}

export async function createUser(): Promise<string> {
  const user = await prisma.user.create({
    data: { email: `${randomUUID()}@example.test`, passwordHash: "not-a-real-hash" },
    select: { id: true },
  });
  return user.id;
}

export interface ChunkSeed {
  lines: string[];
  tableHeader?: string;
  headingPath?: string;
  page?: number;
  pageSource?: PageSource;
}

export interface VersionSeed {
  isCurrent?: boolean;
  status?: VersionStatus;
  chunks: ChunkSeed[];
}

export interface SeededDocument {
  documentId: string;
  versionIds: string[];
}

export async function insertVersion(
  userId: string,
  documentId: string,
  versionNo: number,
  version: VersionSeed,
): Promise<string> {
  const { id: versionId } = await prisma.documentVersion.create({
    data: {
      documentId,
      userId,
      versionNo,
      filename: "seed.txt",
      mime: "text/plain",
      sizeBytes: 1,
      sha256: randomUUID(),
      status: version.status ?? "ready",
      isCurrent: version.isCurrent ?? true,
    },
    select: { id: true },
  });

  for (const [ordinal, chunk] of version.chunks.entries()) {
    const headingPath = chunk.headingPath ?? "";
    const content = [chunk.tableHeader, ...chunk.lines].filter(Boolean).join("\n");
    const page = chunk.page ?? 1;
    // Raw only because the model API cannot write the halfvec embedding.
    await prisma.$executeRaw`
      INSERT INTO chunks (user_id, document_id, version_id, ordinal, kind, heading_path, page_start, page_end,
                          page_source, content, lines, table_header, embedding)
      VALUES (${userId}::uuid, ${documentId}::uuid, ${versionId}::uuid, ${ordinal}, ${chunk.tableHeader ? "table" : "text"},
              ${headingPath}, ${page}, ${page}, ${chunk.pageSource ?? "plain"}, ${content},
              ${JSON.stringify(chunk.lines)}::jsonb, ${chunk.tableHeader ?? null},
              ${toVector(embed(`${headingPath} ${content}`))}::halfvec)`;
  }
  return versionId;
}

export async function seedDocument(userId: string, title: string, versions: VersionSeed[]): Promise<SeededDocument> {
  const { id: documentId } = await prisma.document.create({ data: { userId, title }, select: { id: true } });
  const versionIds: string[] = [];
  for (const [index, version] of versions.entries()) {
    versionIds.push(await insertVersion(userId, documentId, index + 1, version));
  }
  return { documentId, versionIds };
}

export async function supersede(userId: string, documentId: string, next: VersionSeed): Promise<string> {
  const latest = await prisma.documentVersion.aggregate({ where: { documentId }, _max: { versionNo: true } });
  await prisma.documentVersion.updateMany({ where: { documentId }, data: { isCurrent: false } });
  return insertVersion(userId, documentId, (latest._max.versionNo ?? 0) + 1, next);
}

const TEST_USER_HEADER = "x-test-user";

export function testApp(): Express {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const id = req.header(TEST_USER_HEADER);
    if (!id) {
      next(new HttpError(401, "unauthenticated", "Sign in to continue."));
      return;
    }
    res.locals.user = { id, email: `${id}@example.test` };
    next();
  });
  app.use("/api/conversations", conversationRoutes);
  app.use(errorHandler);
  return app;
}

export function as(app: Express, userId: string) {
  const call = (method: "get" | "post" | "delete", path: string) =>
    request(app)[method](`/api/conversations${path}`).set(TEST_USER_HEADER, userId);
  return {
    get: (path: string) => call("get", path),
    post: (path: string, body?: object) => call("post", path).send(body),
    delete: (path: string) => call("delete", path),
  };
}

export async function createConversation(app: Express, userId: string, title?: string): Promise<string> {
  const response = await as(app, userId).post("/", title ? { title } : {});
  return response.body.conversation.id as string;
}

export function parseEvents(body: string): ChatStreamEvent[] {
  return body
    .split("\n\n")
    .filter((block) => block.startsWith("data: "))
    .map((block) => JSON.parse(block.slice("data: ".length)) as ChatStreamEvent);
}

export async function ask(
  app: Express,
  userId: string,
  conversationId: string,
  content: string,
  documentIds?: string[],
): Promise<ChatStreamEvent[]> {
  const response = await as(app, userId).post(`/${conversationId}/messages`, { content, documentIds });
  if (response.status !== 200) throw new Error(`expected an event stream, got HTTP ${response.status}`);
  return parseEvents(response.text);
}

export function eventOf<T extends ChatStreamEvent["type"]>(
  events: ChatStreamEvent[],
  type: T,
): Extract<ChatStreamEvent, { type: T }> {
  const event = events.find((candidate) => candidate.type === type);
  if (!event) throw new Error(`no "${type}" event in: ${events.map((e) => e.type).join(", ")}`);
  return event as Extract<ChatStreamEvent, { type: T }>;
}
