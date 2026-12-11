"use client";

import { ACCEPTED_UPLOADS, type DocumentSummary } from "@grounded/shared";
import { Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { useUploads } from "@/hooks/use-uploads";
import { DeleteDocumentDialog } from "./delete-document-dialog";
import { DocumentCard } from "./document-card";
import { UploadNotices } from "./upload-notices";
import { VersionChoiceDialog } from "./version-choice-dialog";

interface Props {
  documents: DocumentSummary[] | null;
  loadError: string | null;
  scope: ReadonlySet<string>;
  onToggleScope: (documentId: string) => void;
  onClearScope: () => void;
  onAsk: (question: string) => void;
  onChanged: () => void;
  onDeleted: (documentId: string) => void;
}

const carriesFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

function EmptyLibrary({ onPick }: { onPick: () => void }) {
  return (
    <div className="px-5 py-10 text-center">
      <h3 className="font-serif text-lg">Nothing here yet</h3>
      <p className="mx-auto mt-2 max-w-64 text-sm leading-relaxed text-ink-soft">
        Upload a PDF, text or Markdown file. Answers will come only from what you upload, with the lines they rest on.
      </p>
      <Button variant="primary" className="mt-5" onClick={onPick}>
        <Upload aria-hidden="true" className="size-4" />
        Upload a document
      </Button>
      <p className="mt-3 text-xs text-ink-faint">or drop files anywhere in this column</p>
    </div>
  );
}

export function LibraryPanel({
  documents,
  loadError,
  scope,
  onToggleScope,
  onClearScope,
  onAsk,
  onChanged,
  onDeleted,
}: Props) {
  const { notices, dismissNotice, versionQuestion, upload } = useUploads(onChanged);
  const [deleting, setDeleting] = useState<DocumentSummary | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Counts enter/leave pairs: moving across child elements fires both, and only the last leave ends the drag.
  const [dragDepth, setDragDepth] = useState(0);

  const pickFiles = (event: ChangeEvent<HTMLInputElement>) => {
    upload(Array.from(event.target.files ?? []));
    event.target.value = "";
  };

  const dropFiles = (event: DragEvent) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    setDragDepth(0);
    upload(Array.from(event.dataTransfer.files));
  };

  const openPicker = () => fileInput.current?.click();

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(event) => carriesFiles(event) && setDragDepth((depth) => depth + 1)}
      onDragLeave={(event) => carriesFiles(event) && setDragDepth((depth) => Math.max(0, depth - 1))}
      // Without preventDefault on dragover the browser refuses the drop and opens the file instead.
      onDragOver={(event) => carriesFiles(event) && event.preventDefault()}
      onDrop={dropFiles}
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-rule px-4">
        <h2 className="eyebrow">Library{documents && documents.length > 0 ? ` · ${documents.length}` : ""}</h2>
        <Button size="sm" onClick={openPicker}>
          <Upload aria-hidden="true" className="size-3.5" />
          Upload
        </Button>
      </header>

      <input
        ref={fileInput}
        type="file"
        multiple
        accept={ACCEPTED_UPLOADS.extensions.join(",")}
        onChange={pickFiles}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <UploadNotices notices={notices} onDismiss={dismissNotice} />

        {loadError && (
          <p role="alert" className="border-b border-rule px-4 py-3 text-sm text-danger">
            {loadError}
          </p>
        )}

        {documents && documents.length === 0 && <EmptyLibrary onPick={openPicker} />}

        {documents && documents.length > 0 && (
          <>
            <p className="border-b border-rule px-4 py-2 text-xs text-ink-faint">
              {scope.size === 0 ? (
                "Questions search every document. Tick some to search only those."
              ) : (
                <>
                  Questions search only the {scope.size === 1 ? "ticked document" : `${scope.size} ticked documents`}.{" "}
                  <button type="button" onClick={onClearScope} className="font-medium text-accent underline">
                    Search all
                  </button>
                </>
              )}
            </p>
            <ul>
              {documents.map((document) => (
                <DocumentCard
                  key={document.id}
                  document={document}
                  isInScope={scope.has(document.id)}
                  onToggleScope={() => onToggleScope(document.id)}
                  onAsk={onAsk}
                  onUploadVersion={(file) => upload([file], document)}
                  onDelete={() => setDeleting(document)}
                  onChanged={onChanged}
                />
              ))}
            </ul>
          </>
        )}
      </div>

      {dragDepth > 0 && (
        <div className="pointer-events-none absolute inset-2 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent-soft/90">
          <p className="font-serif text-lg text-ink">Drop to upload</p>
        </div>
      )}

      {versionQuestion && <VersionChoiceDialog question={versionQuestion} />}
      {deleting && (
        <DeleteDocumentDialog document={deleting} onDeleted={onDeleted} onClose={() => setDeleting(null)} />
      )}
    </div>
  );
}
