import type { ConversationDetail, ConversationSummary } from "@grounded/shared";
import { type Tx, withUser } from "../db/prisma";
import { notFound } from "../errors";
import * as conversationRepository from "../repositories/conversation.repository";
import * as messageService from "./message.service";

const DEFAULT_TITLE = "New chat";
const TITLE_FROM_QUESTION_MAX_CHARS = 80;
const NOT_FOUND_MESSAGE = "Conversation not found";

export function listConversations(userId: string): Promise<ConversationSummary[]> {
  return withUser(userId, async (tx) => {
    const rows = await conversationRepository.listConversations(tx, userId);
    return rows.map(toSummary);
  });
}

export function createConversation(userId: string, title: string | undefined): Promise<ConversationDetail> {
  return withUser(userId, async (tx) => {
    const row = await conversationRepository.insertConversation(tx, userId, title ?? DEFAULT_TITLE);
    return { ...toSummary(row), messages: [] };
  });
}

export async function getConversation(userId: string, id: string): Promise<ConversationDetail> {
  const conversation = await withUser(userId, async (tx) => {
    const row = await conversationRepository.findConversation(tx, userId, id);
    return row && { ...toSummary(row), messages: await messageService.listMessages(tx, userId, id) };
  });
  if (!conversation) throw notFound(NOT_FOUND_MESSAGE);
  return conversation;
}

export async function deleteConversation(userId: string, id: string): Promise<void> {
  const deleted = await withUser(userId, (tx) => conversationRepository.deleteConversation(tx, userId, id));
  if (deleted === 0) throw notFound(NOT_FOUND_MESSAGE);
}

// Holds the row so two questions sent at once are recorded in turn and each sees the right earlier questions.
export async function lockConversation(tx: Tx, userId: string, id: string): Promise<void> {
  if (!(await conversationRepository.lockConversation(tx, userId, id))) throw notFound(NOT_FOUND_MESSAGE);
}

export async function titleFromFirstQuestion(tx: Tx, userId: string, id: string, question: string): Promise<void> {
  const title = [...question.replace(/\s+/g, " ")].slice(0, TITLE_FROM_QUESTION_MAX_CHARS).join("");
  await conversationRepository.renameConversation(tx, userId, id, DEFAULT_TITLE, title);
}

export async function touchConversation(tx: Tx, userId: string, id: string): Promise<void> {
  await conversationRepository.touchConversation(tx, userId, id);
}

function toSummary(row: conversationRepository.ConversationRecord): ConversationSummary {
  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
