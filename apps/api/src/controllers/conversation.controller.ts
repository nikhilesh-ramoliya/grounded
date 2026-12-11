import {
  askSchema,
  type ConversationListResponse,
  type ConversationResponse,
  createConversationSchema,
} from "@grounded/shared";
import type { Request, Response } from "express";
import { z } from "zod";
import { notFound } from "../errors";
import { openEventStream } from "../lib/sse";
import { currentUser } from "../middleware/auth";
import * as answerService from "../services/answer.service";
import * as conversationService from "../services/conversation.service";

const conversationParamsSchema = z.object({ id: z.uuid() });

function parseConversationId(req: Request): string {
  const parsed = conversationParamsSchema.safeParse(req.params);
  if (!parsed.success) throw notFound("Conversation not found");
  return parsed.data.id;
}

export async function listConversations(_req: Request, res: Response): Promise<void> {
  const conversations = await conversationService.listConversations(currentUser(res).id);
  res.json({ conversations } satisfies ConversationListResponse);
}

export async function createConversation(req: Request, res: Response): Promise<void> {
  const { title } = createConversationSchema.parse(req.body ?? {});
  const conversation = await conversationService.createConversation(currentUser(res).id, title);
  res.status(201).json({ conversation } satisfies ConversationResponse);
}

export async function getConversation(req: Request, res: Response): Promise<void> {
  const conversation = await conversationService.getConversation(currentUser(res).id, parseConversationId(req));
  res.json({ conversation } satisfies ConversationResponse);
}

export async function deleteConversation(req: Request, res: Response): Promise<void> {
  await conversationService.deleteConversation(currentUser(res).id, parseConversationId(req));
  res.status(204).end();
}

export async function askQuestion(req: Request, res: Response): Promise<void> {
  const id = parseConversationId(req);
  const ask = askSchema.parse(req.body ?? {});
  await answerService.askQuestion(currentUser(res).id, id, ask, () => openEventStream(res));
}
