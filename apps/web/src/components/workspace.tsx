"use client";

import type { User } from "@grounded/shared";
import clsx from "clsx";
import { useCallback, useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { ChatPanel } from "@/components/chat/chat-panel";
import { LibraryPanel } from "@/components/library/library-panel";
import { SourcePanel } from "@/components/source/source-panel";
import { TopBar } from "@/components/top-bar";
import { Button } from "@/components/ui/button";
import { ViewTabs, type View } from "@/components/view-tabs";
import { useChat } from "@/hooks/use-chat";
import { OVERLAY_SELECTOR } from "@/hooks/use-dismiss";
import { useDocuments } from "@/hooks/use-documents";
import { useUsage } from "@/hooks/use-usage";
import { ApiError, api, describeError } from "@/lib/api";
import type { OpenSource } from "@/lib/citations";

export function Workspace() {
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getMe().then(
      (response) => setUser(response.user),
      (cause: unknown) => {
        // apiFetch has already sent a signed-out visitor to /login.
        const isSignedOut = cause instanceof ApiError && cause.code === "unauthenticated";
        if (!isSignedOut) setError(describeError(cause));
      },
    );
  }, []);

  if (user) return <SignedIn user={user} />;

  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <Brand size="lg" />
      {error ? (
        <>
          <p role="alert" className="text-sm text-ink-soft">
            {error}
          </p>
          <Button onClick={() => window.location.reload()}>Try again</Button>
        </>
      ) : (
        <p className="text-sm text-ink-faint">Loading…</p>
      )}
    </main>
  );
}

function SignedIn({ user }: { user: User }) {
  const { documents, error: documentsError, refresh: refreshDocuments } = useDocuments();
  const { usage, refresh: refreshUsage } = useUsage();
  const chat = useChat(refreshUsage);
  const [scope, setScope] = useState<ReadonlySet<string>>(new Set());
  const [openSource, setOpenSource] = useState<OpenSource | null>(null);
  const [view, setView] = useState<View>("chat");

  const showSource = useCallback((source: OpenSource) => {
    setOpenSource(source);
    setView("source");
  }, []);

  const closeSource = useCallback(() => {
    setOpenSource(null);
    setView((current) => (current === "source" ? "chat" : current));
  }, []);

  useEffect(() => {
    if (!openSource) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector(OVERLAY_SELECTOR)) closeSource();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [openSource, closeSource]);

  const toggleScope = useCallback((documentId: string) => {
    setScope((current) => {
      const next = new Set(current);
      if (!next.delete(documentId)) next.add(documentId);
      return next;
    });
  }, []);

  const clearScope = useCallback(() => setScope(new Set()), []);

  const { ask: askChat } = chat;
  const ask = useCallback(
    (question: string) => {
      setView("chat");
      void askChat(question, [...scope]);
    },
    [askChat, scope],
  );

  const onLibraryChanged = useCallback(() => {
    void refreshDocuments();
    // Uploading spends the daily page quota.
    void refreshUsage();
  }, [refreshDocuments, refreshUsage]);

  const { messages, redactAnswersQuoting } = chat;
  const onDocumentDeleted = useCallback(
    (documentId: string) => {
      const quotesDocument = (messageId: string) =>
        messages
          .find((message) => message.id === messageId)
          ?.citations.some((citation) => citation.documentId === documentId);
      // The open source belongs to an answer that is about to be blanked.
      if (openSource && quotesDocument(openSource.messageId)) closeSource();

      redactAnswersQuoting(documentId);
      setScope((current) => new Set([...current].filter((id) => id !== documentId)));
      void refreshDocuments();
    },
    [messages, openSource, closeSource, redactAnswersQuoting, refreshDocuments],
  );

  const openConversation = (conversationId: string) => {
    closeSource();
    void chat.open(conversationId);
  };

  const startNewChat = () => {
    closeSource();
    chat.startNew();
  };

  const getColumnDisplay = (name: View) => (view === name ? "flex" : "hidden");

  return (
    <div className="flex h-dvh flex-col">
      <TopBar user={user} usage={usage} />

      <main className="flex min-h-0 flex-1">
        <section
          aria-label="Library"
          className={clsx(getColumnDisplay("library"), "min-h-0 w-full flex-col bg-sunken lg:flex lg:w-72 lg:shrink-0 lg:border-r lg:border-rule xl:w-80")}
        >
          <LibraryPanel
            documents={documents}
            loadError={documentsError}
            scope={scope}
            onToggleScope={toggleScope}
            onClearScope={clearScope}
            onAsk={ask}
            onChanged={onLibraryChanged}
            onDeleted={onDocumentDeleted}
          />
        </section>

        <section aria-label="Chat" className={clsx(getColumnDisplay("chat"), "min-h-0 min-w-0 flex-1 flex-col lg:flex")}>
          <ChatPanel
            conversations={chat.conversations}
            activeId={chat.activeId}
            messages={chat.messages}
            isLoading={chat.isLoading}
            loadError={chat.loadError}
            pending={chat.pending}
            failure={chat.failure}
            documents={documents}
            scopeCount={scope.size}
            openSource={openSource}
            onOpenSource={showSource}
            onAsk={ask}
            onClearScope={clearScope}
            onOpenConversation={openConversation}
            onDeleteConversation={chat.remove}
            onNewChat={startNewChat}
            onShowLibrary={() => setView("library")}
          />
        </section>

        {openSource && (
          <aside
            aria-label="Source"
            className={clsx(getColumnDisplay("source"), "min-h-0 w-full flex-col lg:flex lg:w-88 lg:shrink-0 lg:border-l lg:border-rule xl:w-md")}
          >
            <SourcePanel
              // Remount per citation so the page shown starts again at the cited page.
              key={`${openSource.messageId}:${openSource.citation.index}`}
              source={openSource}
              document={documents?.find((item) => item.id === openSource.citation.documentId)}
              onClose={closeSource}
            />
          </aside>
        )}
      </main>

      <ViewTabs view={view} isSourceAvailable={openSource !== null} onChange={setView} />
    </div>
  );
}
