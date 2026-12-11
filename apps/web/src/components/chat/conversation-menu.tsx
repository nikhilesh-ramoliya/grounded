"use client";

import type { ConversationSummary } from "@grounded/shared";
import clsx from "clsx";
import { ChevronDown, Trash } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { IconButton } from "@/components/ui/button";
import { useDismiss } from "@/hooks/use-dismiss";
import { describeError } from "@/lib/api";
import { formatShortDate } from "@/lib/format";

interface Props {
  conversations: ConversationSummary[];
  activeId: string | null;
  title: string;
  onOpen: (conversationId: string) => void;
  onDelete: (conversationId: string) => Promise<void>;
}

export function ConversationMenu({ conversations, activeId, title, onOpen, onDelete }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setIsOpen(false), []);
  useDismiss(container, isOpen, close);

  const remove = async (conversationId: string) => {
    setError(null);
    try {
      await onDelete(conversationId);
    } catch (cause) {
      setError(describeError(cause));
    }
  };

  return (
    <div ref={container} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setIsOpen((value) => !value)}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={`Conversations. Current: ${title}`}
        className="flex max-w-full items-center gap-1.5 rounded-md py-1 pr-1.5 pl-2 text-sm font-medium hover:bg-sunken"
      >
        <span className="truncate">{title}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-ink-faint" />
      </button>

      {isOpen && (
        <div
          data-popover
          className="absolute top-full left-0 z-20 mt-1 max-h-[60vh] w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-rule-strong bg-surface py-1 shadow-lg"
        >
          {conversations.length === 0 && (
            <p className="px-3 py-3 text-sm text-ink-faint">No earlier conversations.</p>
          )}
          {error && (
            <p role="alert" className="px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
          <ul>
            {conversations.map((conversation) => (
              <li
                key={conversation.id}
                className={clsx("flex items-center gap-1 pr-1", conversation.id === activeId && "bg-sunken")}
              >
                <button
                  type="button"
                  aria-current={conversation.id === activeId ? "true" : undefined}
                  onClick={() => {
                    onOpen(conversation.id);
                    close();
                  }}
                  className="min-w-0 flex-1 px-3 py-2 text-left hover:bg-sunken"
                >
                  <span className="block truncate text-sm text-ink">{conversation.title}</span>
                  <span className="block text-xs text-ink-faint">{formatShortDate(conversation.updatedAt)}</span>
                </button>
                <IconButton
                  label={`Delete conversation “${conversation.title}”`}
                  className="hover:text-danger"
                  onClick={() => remove(conversation.id)}
                >
                  <Trash aria-hidden="true" className="size-3.5" />
                </IconButton>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
