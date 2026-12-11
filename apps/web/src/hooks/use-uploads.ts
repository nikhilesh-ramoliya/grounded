"use client";

import { ACCEPTED_UPLOADS, type UploadFields } from "@grounded/shared";
import { useCallback, useRef, useState } from "react";
import { ApiError, api, describeError } from "@/lib/api";

interface UploadTarget {
  id: string;
  title: string;
}

export interface UploadNotice {
  id: number;
  filename: string;
  tone: "progress" | "info" | "error";
  text: string;
}

type VersionDecision = "replace" | "separate" | "cancel";

export interface VersionQuestion {
  filename: string;
  existing: UploadTarget;
  answer: (decision: VersionDecision) => void;
}

function hasAcceptedExtension(filename: string): boolean {
  const lower = filename.toLowerCase();
  return ACCEPTED_UPLOADS.extensions.some((extension) => lower.endsWith(extension));
}

function isCode(error: unknown, code: ApiError["code"]): error is ApiError {
  return error instanceof ApiError && error.code === code;
}

export function useUploads(onUploaded: () => void) {
  const [notices, setNotices] = useState<UploadNotice[]>([]);
  const [versionQuestion, setVersionQuestion] = useState<VersionQuestion | null>(null);
  const nextId = useRef(0);
  // Files upload one at a time so that at most one "is this a new version?" question is open.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const putNotice = useCallback((notice: UploadNotice) => {
    setNotices((list) => [...list.filter((item) => item.id !== notice.id), notice]);
  }, []);

  const dismissNotice = useCallback((id: number) => {
    setNotices((list) => list.filter((item) => item.id !== id));
  }, []);

  const askVersion = useCallback(
    (filename: string, existing: UploadTarget) =>
      new Promise<VersionDecision>((resolve) => {
        setVersionQuestion({
          filename,
          existing,
          answer: (decision) => {
            setVersionQuestion(null);
            resolve(decision);
          },
        });
      }),
    [],
  );

  const uploadOne = useCallback(
    async (file: File, target?: UploadTarget) => {
      const id = nextId.current++;
      const filename = file.name;
      if (!hasAcceptedExtension(filename)) {
        putNotice({ id, filename, tone: "error", text: "Only PDF, .txt and .md files can be uploaded." });
        return;
      }

      putNotice({ id, filename, tone: "progress", text: "Uploading…" });
      let replacing = target;
      try {
        try {
          await api.uploadDocument(file, target ? { documentId: target.id } : {});
        } catch (cause) {
          if (!isCode(cause, "possible_version") || !cause.document) throw cause;
          const decision = await askVersion(filename, cause.document);
          if (decision === "cancel") {
            dismissNotice(id);
            return;
          }
          const fields: UploadFields = decision === "replace" ? { documentId: cause.document.id } : { intent: "new" };
          if (decision === "replace") replacing = cause.document;
          await api.uploadDocument(file, fields);
        }
        dismissNotice(id);
        onUploaded();
      } catch (cause) {
        if (isCode(cause, "duplicate_version")) {
          const of = replacing ? ` of “${replacing.title}”` : "";
          putNotice({
            id,
            filename,
            tone: "info",
            text: `This file is identical to the current version${of}. Nothing was changed.`,
          });
        } else {
          putNotice({ id, filename, tone: "error", text: describeError(cause) });
        }
      }
    },
    [askVersion, dismissNotice, onUploaded, putNotice],
  );

  const upload = useCallback(
    (files: File[], target?: UploadTarget) => {
      for (const file of files) {
        queue.current = queue.current.then(() => uploadOne(file, target));
      }
    },
    [uploadOne],
  );

  return { notices, dismissNotice, versionQuestion, upload };
}
