import type {
  AnswerSentence,
  ChatMessage,
  Citation,
  MessageNote,
  MessageRole,
  MessageStatus,
  PageSource,
} from "@grounded/shared";
import type { Tx } from "../db/prisma";
import type { CitationDraft, ReplyDraft } from "../lib/answer/draft";
import * as citationRepository from "../repositories/citation.repository";
import * as messageRepository from "../repositories/message.repository";

export async function insertUserMessage(
  tx: Tx,
  userId: string,
  conversationId: string,
  content: string,
): Promise<ChatMessage> {
  const message = await messageRepository.insertMessage(tx, {
    conversationId,
    userId,
    role: "user",
    status: "ok",
    content,
  });
  return toChatMessage(message, []);
}

export async function insertAssistantMessage(
  tx: Tx,
  userId: string,
  conversationId: string,
  draft: ReplyDraft,
): Promise<ChatMessage> {
  const message = await messageRepository.insertMessage(tx, {
    conversationId,
    userId,
    role: "assistant",
    status: draft.status,
    content: draft.content,
    sentences: draft.sentences.map(({ text, citations }) => ({ text, citations })),
    notes: draft.notes,
  });

  // Deleting a document finds the answers to blank through these rows, so every shown quote needs one.
  if (draft.citations.length > 0) {
    await citationRepository.insertCitations(tx, userId, message.id, draft.citations.map(toCitationRecord));
  }

  return toChatMessage(message, draft.citations.map(toFreshCitation));
}

// Only the user's own questions: an earlier answer is never sent back to a model.
export async function recentUserQuestions(
  tx: Tx,
  userId: string,
  conversationId: string,
  limit: number,
): Promise<string[]> {
  const newestFirst = await messageRepository.listRecentUserQuestions(tx, userId, conversationId, limit);
  return newestFirst.reverse();
}

export async function listMessages(tx: Tx, userId: string, conversationId: string): Promise<ChatMessage[]> {
  const messages = await messageRepository.listMessages(tx, userId, conversationId);
  const citations = await citationRepository.listCitationsOfConversation(tx, userId, conversationId);

  const byMessage = new Map<string, Citation[]>();
  for (const row of citations) {
    const list = byMessage.get(row.messageId) ?? [];
    list.push(toCitation(row));
    byMessage.set(row.messageId, list);
  }
  return messages.map((row) => toChatMessage(row, byMessage.get(row.id) ?? []));
}

function toCitationRecord(citation: CitationDraft): citationRepository.NewCitation {
  const { source } = citation;
  return {
    idx: citation.index,
    kind: citation.kind,
    documentId: source.documentId,
    versionId: source.versionId,
    documentTitle: source.documentTitle,
    versionNo: source.versionNo,
    pageStart: source.pageStart,
    pageEnd: source.pageEnd,
    headingPath: source.headingPath,
    pageSource: source.pageSource,
    quote: citation.quote,
  };
}

function toFreshCitation(citation: CitationDraft): Citation {
  const { source } = citation;
  return {
    index: citation.index,
    kind: citation.kind,
    documentId: source.documentId,
    documentTitle: source.documentTitle,
    versionNo: source.versionNo,
    pageStart: source.pageStart,
    pageEnd: source.pageEnd,
    headingPath: source.headingPath,
    quote: citation.quote,
    pageSource: source.pageSource,
    // The cited versions were confirmed current in this same transaction.
    stale: false,
  };
}

function toCitation(row: citationRepository.CitationRecord): Citation {
  return {
    index: row.idx,
    kind: row.kind as Citation["kind"],
    documentId: row.documentId,
    documentTitle: row.documentTitle,
    versionNo: row.versionNo,
    pageStart: row.pageStart,
    pageEnd: row.pageEnd,
    headingPath: row.headingPath,
    quote: row.quote,
    pageSource: row.pageSource as PageSource,
    stale: !row.version.isCurrent,
  };
}

function toChatMessage(row: messageRepository.MessageRecord, citations: Citation[]): ChatMessage {
  // A redacted row leaves the server empty whatever it still holds.
  const isRedacted = row.status === "redacted";
  return {
    id: row.id,
    role: row.role as MessageRole,
    status: row.status as MessageStatus,
    content: isRedacted ? "" : row.content,
    sentences: isRedacted ? [] : (row.sentences as unknown as AnswerSentence[]),
    citations: isRedacted ? [] : citations,
    notes: isRedacted ? [] : (row.notes as unknown as MessageNote[]),
    createdAt: row.createdAt.toISOString(),
  };
}
