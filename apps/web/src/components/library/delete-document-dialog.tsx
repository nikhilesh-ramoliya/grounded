"use client";

import type { DeleteDocumentResponse } from "@grounded/shared";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { api, describeError } from "@/lib/api";
import { formatCount } from "@/lib/format";

type Receipt = DeleteDocumentResponse["deleted"];

interface Props {
  document: { id: string; title: string };
  onDeleted: (documentId: string) => void;
  onClose: () => void;
}

export function DeleteDocumentDialog({ document, onDeleted, onClose }: Props) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  const confirm = async () => {
    setIsBusy(true);
    setError(null);
    try {
      const response = await api.deleteDocument(document.id);
      setReceipt(response.deleted);
      onDeleted(document.id);
    } catch (cause) {
      setError(describeError(cause));
      setIsBusy(false);
    }
  };

  if (receipt) {
    return (
      <Dialog title="Deleted" onClose={onClose}>
        <p>
          <span className="font-medium text-ink">“{document.title}”</span> has been removed. Nothing from it can appear
          in an answer again.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>{formatCount(receipt.versions, "version")} and the stored file</li>
          <li>{formatCount(receipt.passages, "passage")} of extracted text</li>
          <li>
            {receipt.answersRedacted === 0
              ? "No earlier answers had quoted it"
              : `${formatCount(receipt.answersRedacted, "earlier answer")} that quoted it, now blanked`}
          </li>
        </ul>
        <DialogActions>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog title={`Delete “${document.title}”?`} onClose={onClose}>
      <p>This permanently removes:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>the file, in every version you uploaded</li>
        <li>all text extracted from it</li>
        <li>any answer in your chats that quoted it; those answers are blanked</li>
      </ul>
      <p>It cannot be undone.</p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <DialogActions>
        <Button onClick={onClose} disabled={isBusy}>
          Cancel
        </Button>
        <Button variant="danger" onClick={confirm} disabled={isBusy}>
          {isBusy ? "Deleting…" : "Delete document"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
