"use client";

import clsx from "clsx";
import { useEffect, useId, useRef, type MouseEvent, type ReactNode } from "react";

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function Dialog({ title, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // A press on the backdrop lands on the <dialog> itself; anything inside lands on a child.
  const closeOnBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={closeOnBackdrop}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-lg border border-rule-strong bg-surface p-0 text-ink shadow-xl backdrop:bg-black/40"
    >
      <div className="p-5 sm:p-6">
        <h2 id={titleId} className="font-serif text-xl leading-snug">
          {title}
        </h2>
        <div className="mt-3 space-y-3 text-sm leading-relaxed text-ink-soft">{children}</div>
      </div>
    </dialog>
  );
}

export function DialogActions({ isStacked = false, children }: { isStacked?: boolean; children: ReactNode }) {
  return (
    <div className={clsx("flex gap-2 pt-3", isStacked ? "flex-col" : "flex-col-reverse sm:flex-row sm:justify-end")}>
      {children}
    </div>
  );
}
