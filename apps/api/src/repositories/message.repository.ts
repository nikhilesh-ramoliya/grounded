import type { Prisma, Tx } from "../db/prisma";

const MESSAGE_SELECT = {
  id: true,
  role: true,
  status: true,
  content: true,
  sentences: true,
  notes: true,
  createdAt: true,
} satisfies Prisma.MessageSelect;

export type MessageRecord = Prisma.MessageGetPayload<{ select: typeof MESSAGE_SELECT }>;

interface NewMessage {
  conversationId: string;
  userId: string;
  role: string;
  status: string;
  content: string;
  sentences?: Prisma.InputJsonValue;
  notes?: Prisma.InputJsonValue;
}

export function insertMessage(tx: Tx, message: NewMessage): Promise<MessageRecord> {
  return tx.message.create({ data: message, select: MESSAGE_SELECT });
}

export async function listRecentUserQuestions(
  tx: Tx,
  userId: string,
  conversationId: string,
  limit: number,
): Promise<string[]> {
  const messages = await tx.message.findMany({
    where: { conversationId, userId, role: "user" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: { content: true },
  });
  return messages.map((message) => message.content);
}

export function listMessages(tx: Tx, userId: string, conversationId: string): Promise<MessageRecord[]> {
  return tx.message.findMany({
    where: { conversationId, userId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: MESSAGE_SELECT,
  });
}

export async function redactMessagesCitingDocument(tx: Tx, userId: string, documentId: string): Promise<string[]> {
  const messages = await tx.message.updateManyAndReturn({
    where: { userId, citations: { some: { documentId, userId } } },
    data: { status: "redacted", content: "", sentences: [], notes: [] },
    select: { id: true },
  });
  return messages.map((message) => message.id);
}
