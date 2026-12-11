"use client";

import type { ChatMessage, ChatStreamEvent, ConversationSummary } from "@grounded/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, describeError } from "@/lib/api";
import { streamAnswer } from "@/lib/sse";

export type AnswerStage = Extract<ChatStreamEvent, { type: "status" }>["stage"];

export interface PendingTurn {
  question: string;
  isStored: boolean;
  isFollowUp: boolean;
  stage: AnswerStage | null;
  detail: string | null;
}

export interface TurnFailure {
  question: string;
  isStored: boolean;
  message: string;
}

// The server stores an error reply but streams only the `error` event, so the same message is added locally.
function createLocalErrorMessage(): ChatMessage {
  return {
    id: `local-${crypto.randomUUID()}`,
    role: "assistant",
    status: "error",
    content: "",
    sentences: [],
    citations: [],
    notes: [],
    createdAt: new Date().toISOString(),
  };
}

function redact(message: ChatMessage): ChatMessage {
  return { ...message, status: "redacted", content: "", sentences: [], citations: [], notes: [] };
}

export function useChat(onTurnEnd: () => void) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [failure, setFailure] = useState<TurnFailure | null>(null);

  // Bumped whenever the transcript on screen is swapped, so a reply for the previous one is dropped.
  const view = useRef(0);
  const stream = useRef<AbortController | null>(null);

  const leaveView = useCallback(() => {
    stream.current?.abort();
    stream.current = null;
    view.current += 1;
    setPending(null);
    setFailure(null);
    setLoadError(null);
    return view.current;
  }, []);

  const refreshList = useCallback(async () => {
    try {
      const response = await api.listConversations();
      setConversations(response.conversations);
      return response.conversations;
    } catch {
      // The list is navigation only; the open transcript keeps working without it.
      return null;
    }
  }, []);

  const open = useCallback(
    async (conversationId: string) => {
      const token = leaveView();
      setActiveId(conversationId);
      setMessages([]);
      setIsLoading(true);
      try {
        const { conversation } = await api.getConversation(conversationId);
        if (view.current === token) setMessages(conversation.messages);
      } catch (cause) {
        if (view.current === token) setLoadError(describeError(cause));
      } finally {
        if (view.current === token) setIsLoading(false);
      }
    },
    [leaveView],
  );

  // The conversation is created on the server with its first question.
  const startNew = useCallback(() => {
    leaveView();
    setActiveId(null);
    setMessages([]);
    setIsLoading(false);
  }, [leaveView]);

  useEffect(() => {
    void refreshList().then((list) => {
      const latest = list?.[0];
      if (latest) void open(latest.id);
      else setIsLoading(false);
    });
  }, [refreshList, open]);

  const remove = useCallback(
    async (conversationId: string) => {
      await api.deleteConversation(conversationId);
      setConversations((list) => list.filter((conversation) => conversation.id !== conversationId));
      if (conversationId === activeId) startNew();
    },
    [activeId, startNew],
  );

  const ask = useCallback(
    async (question: string, documentIds: string[]) => {
      if (stream.current) return;
      const controller = new AbortController();
      stream.current = controller;
      const token = view.current;
      const isOnScreen = () => view.current === token;

      setFailure(null);
      setPending({
        question,
        isStored: false,
        isFollowUp: messages.some((message) => message.role === "user"),
        stage: null,
        detail: null,
      });

      let isStored = false;
      let hasConcluded = false;
      const onEvent = (event: ChatStreamEvent) => {
        if (!isOnScreen()) return;
        switch (event.type) {
          case "user_message":
            isStored = true;
            setMessages((list) => [...list, event.message]);
            setPending((turn) => turn && { ...turn, isStored: true });
            break;
          case "status":
            setPending((turn) => turn && { ...turn, stage: event.stage, detail: event.detail ?? null });
            break;
          case "assistant_message":
            hasConcluded = true;
            setMessages((list) => [...list, event.message]);
            break;
          case "error":
            hasConcluded = true;
            setMessages((list) => [...list, createLocalErrorMessage()]);
            break;
          case "done":
            break;
        }
      };

      try {
        let conversationId = activeId;
        if (!conversationId) {
          const { conversation } = await api.createConversation();
          if (!isOnScreen()) return;
          conversationId = conversation.id;
          setActiveId(conversationId);
        }
        const scope = documentIds.length > 0 ? documentIds : undefined;
        await streamAnswer(conversationId, { content: question, documentIds: scope }, onEvent, controller.signal);
        if (!hasConcluded) {
          throw new ApiError(0, "internal", "The connection dropped before an answer arrived. Try again.");
        }
      } catch (cause) {
        // Leaving the view aborts the request; that is not a failure to report.
        if (isOnScreen()) setFailure({ question, isStored, message: describeError(cause) });
      } finally {
        if (stream.current === controller) stream.current = null;
        if (isOnScreen()) setPending(null);
        void refreshList();
        // Every question spends quota, answered or not.
        onTurnEnd();
      }
    },
    [activeId, messages, refreshList, onTurnEnd],
  );

  const redactAnswersQuoting = useCallback((documentId: string) => {
    setMessages((list) =>
      list.map((message) =>
        message.citations.some((citation) => citation.documentId === documentId) ? redact(message) : message,
      ),
    );
  }, []);

  return {
    conversations,
    activeId,
    messages,
    isLoading,
    loadError,
    pending,
    failure,
    open,
    startNew,
    remove,
    ask,
    redactAnswersQuoting,
  };
}
