import type { Prisma, Tx } from "../db/prisma";

const CONVERSATION_SELECT = {
  id: true,
  title: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ConversationSelect;

export type ConversationRecord = Prisma.ConversationGetPayload<{ select: typeof CONVERSATION_SELECT }>;

export function listConversations(tx: Tx, userId: string): Promise<ConversationRecord[]> {
  return tx.conversation.findMany({
    where: { userId },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    select: CONVERSATION_SELECT,
  });
}

export function insertConversation(tx: Tx, userId: string, title: string): Promise<ConversationRecord> {
  return tx.conversation.create({ data: { userId, title }, select: CONVERSATION_SELECT });
}

export function findConversation(tx: Tx, userId: string, id: string): Promise<ConversationRecord | null> {
  return tx.conversation.findFirst({ where: { id, userId }, select: CONVERSATION_SELECT });
}

export async function lockConversation(tx: Tx, userId: string, id: string): Promise<ConversationRecord | null> {
  const rows = await tx.$queryRaw<ConversationRecord[]>`
    SELECT id, title, created_at AS "createdAt", updated_at AS "updatedAt"
    FROM conversations
    WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
    FOR UPDATE`;
  return rows[0] ?? null;
}

export async function deleteConversation(tx: Tx, userId: string, id: string): Promise<number> {
  const { count } = await tx.conversation.deleteMany({ where: { id, userId } });
  return count;
}

export async function renameConversation(
  tx: Tx,
  userId: string,
  id: string,
  currentTitle: string,
  title: string,
): Promise<void> {
  await tx.conversation.updateMany({ where: { id, userId, title: currentTitle }, data: { title } });
}

export async function touchConversation(tx: Tx, userId: string, id: string): Promise<void> {
  // Raw so that updated_at comes from the database clock like every other timestamp.
  await tx.$executeRaw`
    UPDATE conversations SET updated_at = now() WHERE id = ${id}::uuid AND user_id = ${userId}::uuid`;
}
