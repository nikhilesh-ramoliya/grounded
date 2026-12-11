"use client";

import type { ChatMessage } from "@grounded/shared";
import { useEffect, useRef } from "react";
import type { PendingTurn, TurnFailure } from "@/hooks/use-chat";
import type { OpenSource } from "@/lib/citations";
import { AnsweredMessage } from "./answer";
import { AI_BUSY_TEXT, ErrorMessage, NotFoundMessage, RedactedMessage } from "./message-states";
import { StatusStages } from "./status-stages";

interface Props {
  messages: ChatMessage[];
  pending: PendingTurn | null;
  failure: TurnFailure | null;
  openSource: OpenSource | null;
  onOpenSource: (source: OpenSource) => void;
  onAsk: (question: string) => void;
}

function Question({ text }: { text: string }) {
  return (
    <div className="mt-4 border-t border-rule pt-8 first:mt-0 first:border-t-0 first:pt-0">
      <p className="eyebrow">You asked</p>
      <p className="mt-1 text-[1.0625rem] leading-snug font-semibold break-words whitespace-pre-wrap">{text}</p>
    </div>
  );
}

function findQuestionBefore(messages: ChatMessage[], position: number): string | null {
  for (let at = position - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message?.role === "user") return message.content;
  }
  return null;
}

export function MessageList({ messages, pending, failure, openSource, onOpenSource, onAsk }: Props) {
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.stage, pending?.isStored, failure]);

  const renderReply = (message: ChatMessage, position: number) => {
    const question = findQuestionBefore(messages, position);
    // No second question may be sent while one is in flight.
    const askAgain = question !== null && !pending ? () => onAsk(question) : null;
    const activeIndex = openSource?.messageId === message.id ? openSource.citation.index : null;

    switch (message.status) {
      case "answered":
        return (
          <AnsweredMessage
            message={message}
            activeIndex={activeIndex}
            onOpenSource={onOpenSource}
            onAskAgain={askAgain}
          />
        );
      case "not_found":
        return <NotFoundMessage message={message} activeIndex={activeIndex} onOpenSource={onOpenSource} />;
      case "error":
        return <ErrorMessage text={AI_BUSY_TEXT} onRetry={askAgain} />;
      case "redacted":
        return <RedactedMessage />;
      case "ok":
        // "ok" is the status of user messages; an assistant message never carries it.
        return null;
    }
  };

  return (
    <div role="log" aria-label="Conversation" className="flex flex-col gap-4">
      {messages.map((message, position) =>
        message.role === "user" ? (
          <Question key={message.id} text={message.content} />
        ) : (
          <div key={message.id}>{renderReply(message, position)}</div>
        ),
      )}

      {pending && !pending.isStored && <Question text={pending.question} />}
      {pending && <StatusStages turn={pending} />}

      {failure && !failure.isStored && <Question text={failure.question} />}
      {failure && <ErrorMessage text={failure.message} onRetry={() => onAsk(failure.question)} />}

      <div ref={end} />
    </div>
  );
}
