import clsx from "clsx";
import { LoaderCircle, X } from "lucide-react";
import { IconButton } from "@/components/ui/button";
import type { UploadNotice } from "@/hooks/use-uploads";

interface Props {
  notices: UploadNotice[];
  onDismiss: (id: number) => void;
}

export function UploadNotices({ notices, onDismiss }: Props) {
  if (notices.length === 0) return null;
  return (
    <ul aria-live="polite" className="space-y-1.5 border-b border-rule px-4 py-3">
      {notices.map((notice) => (
        <li
          key={notice.id}
          className={clsx(
            "flex items-start gap-2 rounded-md px-2.5 py-2 text-[0.8125rem] leading-snug",
            notice.tone === "error" ? "bg-danger-soft text-danger" : "bg-sunken text-ink-soft",
          )}
        >
          {notice.tone === "progress" && (
            <LoaderCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 motion-safe:animate-spin" />
          )}
          <p className="min-w-0 flex-1 break-words">
            <span className="font-medium text-ink">{notice.filename}</span> {notice.text}
          </p>
          {notice.tone !== "progress" && (
            <IconButton label="Dismiss" className="-my-1 -mr-1.5 size-7" onClick={() => onDismiss(notice.id)}>
              <X aria-hidden="true" className="size-3.5" />
            </IconButton>
          )}
        </li>
      ))}
    </ul>
  );
}
