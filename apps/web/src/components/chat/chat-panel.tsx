"use client";

import type { ChatMessage, ConversationSummary, DocumentSummary } from "@grounded/shared";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PendingTurn, TurnFailure } from "@/hooks/use-chat";
import type { OpenSource } from "@/lib/citations";
import { Composer } from "./composer";
import { ConversationMenu } from "./conversation-menu";
import { MessageList } from "./message-list";

interface Props {
  conversations: ConversationSummary[];
  activeId: string | null;
  messages: ChatMessage[];
  isLoading: boolean;
  loadError: string | null;
  pending: PendingTurn | null;
  failure: TurnFailure | null;
  documents: DocumentSummary[] | null;
  scopeCount: number;
  openSource: OpenSource | null;
  onOpenSource: (source: OpenSource) => void;
  onAsk: (question: string) => void;
  onClearScope: () => void;
  onOpenConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => Promise<void>;
  onNewChat: () => void;
  onShowLibrary: () => void;
}

const MAX_STARTERS = 4;

interface EmptyChatProps {
  documents: DocumentSummary[] | null;
  onAsk: (question: string) => void;
  onShowLibrary: () => void;
}

function EmptyChat({ documents, onAsk, onShowLibrary }: EmptyChatProps) {
  const ready = (documents ?? []).filter((document) => document.current.status === "ready");
  const starters = ready.flatMap((document) => document.suggestedQuestions).slice(0, MAX_STARTERS);

  let nextStep = "Ask a question below.";
  if (documents && documents.length === 0) nextStep = "Upload a document to the library, then ask a question about it.";
  else if (documents && ready.length === 0) nextStep = "Your document is being read. Ask as soon as it is ready.";

  return (
    <div className="flex min-h-full flex-col justify-center py-10">
      <h2 className="font-serif text-3xl leading-tight tracking-tight">Ask your documents.</h2>
      <p className="mt-3 max-w-prose text-[0.9375rem] leading-relaxed text-ink-soft">
        {nextStep} Every sentence of an answer points to the lines it rests on, copied from your files. If they do not
        contain the answer, you will be told “not found”. Nothing is guessed or filled in from elsewhere.
      </p>

      {documents && ready.length === 0 && (
        <Button className="mt-5 self-start lg:hidden" onClick={onShowLibrary}>
          Open the library
        </Button>
      )}

      {starters.length > 0 && (
        <section className="mt-8">
          <h3 className="eyebrow">Questions your documents suggest</h3>
          <ul className="mt-2 border-t border-rule">
            {starters.map((question, position) => (
              <li key={position} className="border-b border-rule">
                <button
                  type="button"
                  onClick={() => onAsk(question)}
                  className="w-full px-1 py-2.5 text-left font-serif text-[0.9375rem] leading-snug text-ink-soft transition-colors hover:bg-sunken hover:text-ink"
                >
                  {question}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

export function ChatPanel(props: Props) {
  const { conversations, activeId, messages, isLoading, loadError, pending, failure } = props;
  const title = conversations.find((conversation) => conversation.id === activeId)?.title ?? "New chat";
  const isBlank = messages.length === 0 && !pending && !failure && !isLoading && !loadError;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-rule px-3 sm:px-4">
        <ConversationMenu
          conversations={conversations}
          activeId={activeId}
          title={title}
          onOpen={props.onOpenConversation}
          onDelete={props.onDeleteConversation}
        />
        <Button size="sm" className="shrink-0" onClick={props.onNewChat}>
          <Plus aria-hidden="true" className="size-3.5" />
          New chat
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto h-full w-full max-w-2xl px-4 py-6 sm:px-6">
          {isLoading && <p className="text-sm text-ink-faint">Loading conversation…</p>}
          {loadError && (
            <p role="alert" className="text-sm text-danger">
              {loadError}
            </p>
          )}
          {isBlank ? (
            <EmptyChat documents={props.documents} onAsk={props.onAsk} onShowLibrary={props.onShowLibrary} />
          ) : (
            <MessageList
              messages={messages}
              pending={pending}
              failure={failure}
              openSource={props.openSource}
              onOpenSource={props.onOpenSource}
              onAsk={props.onAsk}
            />
          )}
        </div>
      </div>

      <div className="shrink-0 px-3 pb-3 sm:px-4 sm:pb-4">
        <div className="mx-auto w-full max-w-2xl">
          <Composer
            isBusy={pending !== null || isLoading}
            scopeCount={props.scopeCount}
            onClearScope={props.onClearScope}
            onSend={props.onAsk}
          />
        </div>
      </div>
    </div>
  );
}
