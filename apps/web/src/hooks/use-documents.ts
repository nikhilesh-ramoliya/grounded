"use client";

import type { DocumentSummary } from "@grounded/shared";
import { useCallback, useEffect, useState } from "react";
import { api, describeError } from "@/lib/api";

const POLL_MS = 2000;

export function useDocuments() {
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await api.listDocuments();
      setDocuments(response.documents);
      setError(null);
    } catch (cause) {
      setError(describeError(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const isProcessing =
    documents?.some(({ current }) => current.status === "queued" || current.status === "processing") ?? false;

  useEffect(() => {
    if (!isProcessing) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [isProcessing, refresh]);

  return { documents, error, refresh };
}
