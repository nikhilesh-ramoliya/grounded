"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import type { VersionQuestion } from "@/hooks/use-uploads";

export function VersionChoiceDialog({ question }: { question: VersionQuestion }) {
  const { filename, existing, answer } = question;

  return (
    <Dialog title="Is this a new version?" onClose={() => answer("cancel")}>
      <p>
        <span className="font-medium text-ink">{filename}</span> has the same name as{" "}
        <span className="font-medium text-ink">“{existing.title}”</span>, which is already in your library.
      </p>
      <p>
        A new version takes over at once: answers come only from the newest version, and the earlier text is removed
        once the new one has been read.
      </p>
      <DialogActions isStacked>
        <Button variant="primary" className="h-auto min-h-9 py-2" onClick={() => answer("replace")}>
          Replace “{existing.title}” with this as a new version
        </Button>
        <Button onClick={() => answer("separate")}>Keep both as separate documents</Button>
        <Button variant="quiet" onClick={() => answer("cancel")}>
          Cancel
        </Button>
      </DialogActions>
    </Dialog>
  );
}
