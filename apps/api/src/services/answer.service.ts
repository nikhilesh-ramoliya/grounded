import { type AskBody, type ChatMessage, type ChatStreamEvent, LIMITS } from "@grounded/shared";
import { z } from "zod";
import { AiError, type AiProvider, getAi } from "../ai";
import { type Tx, withUser } from "../db/prisma";
import { draftReply, errorDraft, noDocumentsDraft, notFoundDraft, type ReplyDraft } from "../lib/answer/draft";
import {
  ANSWER_SCHEMA,
  ANSWER_SYSTEM,
  answerPrompt,
  labelSources,
  REWRITE_SCHEMA,
  REWRITE_SYSTEM,
  rewritePrompt,
  type Source,
} from "../lib/answer/prompt";
import type { EventStream } from "../lib/sse";
import { errorKind, log } from "../logger";
import * as conversationService from "./conversation.service";
import * as messageService from "./message.service";
import * as retrievalService from "./retrieval.service";
import * as usageService from "./usage.service";

const EARLIER_QUESTIONS = 6;
const REWRITE_MAX_OUTPUT_TOKENS = 512;
const ANSWER_MAX_OUTPUT_TOKENS = 4096;

const AI_UNAVAILABLE_MESSAGE = "The AI service is busy. Your documents are fine; try again in a moment.";
const INTERNAL_MESSAGE = "Something went wrong while answering. Please try again.";

const rewriteReplySchema = z.object({ query: z.string().trim().min(1).max(LIMITS.questionMax) });

interface Turn {
  userId: string;
  conversationId: string;
  question: string;
  documentIds: string[];
  userMessage: ChatMessage;
  earlierQuestions: string[];
  hasReadyDocuments: boolean;
}

interface Composed {
  draft: ReplyDraft;
  sources: Source[];
  reply: unknown;
}

class ClientDisconnected extends Error {
  override name = "ClientDisconnected";
}

export async function askQuestion(
  userId: string,
  conversationId: string,
  ask: AskBody,
  openStream: () => EventStream,
): Promise<void> {
  const turn = await beginTurn(userId, conversationId, ask);
  // Every failure with a status code (404, 429) happens above; from here on the response is 200 and failures are events.
  const stream = openStream();
  try {
    stream.send({ type: "user_message", message: turn.userMessage });
    await answerTurn(turn, stream);
  } finally {
    stream.end();
  }
}

function beginTurn(userId: string, conversationId: string, ask: AskBody): Promise<Turn> {
  return withUser(userId, async (tx) => {
    await conversationService.lockConversation(tx, userId, conversationId);
    await usageService.consumeQuota(tx, userId, "questions", 1);

    const earlierQuestions = await messageService.recentUserQuestions(tx, userId, conversationId, EARLIER_QUESTIONS);
    const userMessage = await messageService.insertUserMessage(tx, userId, conversationId, ask.content);
    if (earlierQuestions.length === 0) {
      await conversationService.titleFromFirstQuestion(tx, userId, conversationId, ask.content);
    }

    return {
      userId,
      conversationId,
      question: ask.content,
      documentIds: ask.documentIds ?? [],
      userMessage,
      earlierQuestions,
      hasReadyDocuments: await retrievalService.hasReadyDocuments(tx, userId),
    };
  });
}

async function answerTurn(turn: Turn, stream: EventStream): Promise<void> {
  const startedAt = Date.now();
  try {
    const composed = await compose(turn, stream);
    const message = await withUser(turn.userId, (tx) => saveReply(tx, turn, composed));
    stream.send({ type: "assistant_message", message });
    log.info("answer", {
      conversationId: turn.conversationId,
      status: message.status,
      passages: composed.sources.length,
      citations: message.citations.length,
      ms: Date.now() - startedAt,
    });
  } catch (err) {
    logFailure(turn, err);
    await recordFailure(turn);
    stream.send(toFailureEvent(err));
  }
}

async function compose(turn: Turn, stream: EventStream): Promise<Composed> {
  if (!turn.hasReadyDocuments) return draftWithoutModel(noDocumentsDraft());
  const ai = getAi();

  const question = await standaloneQuestion(ai, turn, stream);
  continueOnlyIfOpen(stream);

  stream.send({ type: "status", stage: "searching" });
  const embedding = await ai.embedQuery(question);
  continueOnlyIfOpen(stream);
  const chunks = await withUser(turn.userId, (tx) =>
    retrievalService.retrieve(tx, turn.userId, { query: question, embedding, documentIds: turn.documentIds }),
  );
  if (chunks.length === 0) return draftWithoutModel(notFoundDraft([]));
  const sources = labelSources(chunks);

  stream.send({ type: "status", stage: "reading", detail: describePassages(sources) });
  const reply = await ai.generateJson({
    role: "answer",
    system: ANSWER_SYSTEM,
    user: answerPrompt(question, sources),
    schema: ANSWER_SCHEMA,
    maxOutputTokens: ANSWER_MAX_OUTPUT_TOKENS,
  });
  continueOnlyIfOpen(stream);

  stream.send({ type: "status", stage: "verifying" });
  return { draft: draftReply(reply, sources), sources, reply };
}

function draftWithoutModel(draft: ReplyDraft): Composed {
  return { draft, sources: [], reply: undefined };
}

async function standaloneQuestion(ai: AiProvider, turn: Turn, stream: EventStream): Promise<string> {
  if (turn.earlierQuestions.length === 0) return turn.question;
  stream.send({ type: "status", stage: "understanding" });
  try {
    const reply = await ai.generateJson({
      role: "utility",
      system: REWRITE_SYSTEM,
      user: rewritePrompt(turn.earlierQuestions, turn.question),
      schema: REWRITE_SCHEMA,
      maxOutputTokens: REWRITE_MAX_OUTPUT_TOKENS,
    });
    return rewriteReplySchema.parse(reply).query;
  } catch (err) {
    // The rewrite only improves the search, so a failed one falls back to the question as typed.
    log.warn("rewrite_failed", { conversationId: turn.conversationId, kind: errorKind(err) });
    return turn.question;
  }
}

function describePassages(sources: readonly Source[]): string {
  const documents = new Set(sources.map((source) => source.documentId)).size;
  const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;
  return `${count(sources.length, "passage")} from ${count(documents, "document")}`;
}

function continueOnlyIfOpen(stream: EventStream): void {
  if (!stream.isOpen) throw new ClientDisconnected();
}

async function saveReply(tx: Tx, turn: Turn, composed: Composed): Promise<ChatMessage> {
  // A cited version may have been replaced or deleted while the model worked; verify again against what is left.
  const current = await retrievalService.filterStillCurrent(tx, turn.userId, composed.sources);
  const draft = current.length === composed.sources.length ? composed.draft : draftReply(composed.reply, current);
  const message = await messageService.insertAssistantMessage(tx, turn.userId, turn.conversationId, draft);
  await conversationService.touchConversation(tx, turn.userId, turn.conversationId);
  return message;
}

function logFailure(turn: Turn, err: unknown): void {
  if (err instanceof ClientDisconnected) {
    log.warn("answer_abandoned", { conversationId: turn.conversationId });
    return;
  }
  log.error("answer_failed", {
    conversationId: turn.conversationId,
    kind: errorKind(err),
    aiKind: err instanceof AiError ? err.kind : undefined,
  });
}

async function recordFailure(turn: Turn): Promise<void> {
  try {
    await withUser(turn.userId, async (tx) => {
      await messageService.insertAssistantMessage(tx, turn.userId, turn.conversationId, errorDraft());
      await conversationService.touchConversation(tx, turn.userId, turn.conversationId);
    });
  } catch (err) {
    // For example the conversation was deleted while the answer was in flight.
    log.error("answer_failure_not_recorded", { conversationId: turn.conversationId, kind: errorKind(err) });
  }
}

function toFailureEvent(err: unknown): ChatStreamEvent {
  return err instanceof AiError
    ? { type: "error", code: "ai_unavailable", message: AI_UNAVAILABLE_MESSAGE }
    : { type: "error", code: "internal", message: INTERNAL_MESSAGE };
}
