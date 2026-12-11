"use client";

import type { UsageResponse, User } from "@grounded/shared";
import { CircleUser, LogOut, UserX } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Brand } from "@/components/brand";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { UsageIndicator } from "@/components/usage-indicator";
import { useDismiss } from "@/hooks/use-dismiss";
import { api, describeError } from "@/lib/api";

interface Props {
  user: User;
  usage: UsageResponse | null;
}

// Both leave by a full page load, so nothing of the signed-in session stays in memory.
const leaveTo = (path: string) => window.location.assign(path);

function DeleteAccountDialog({ onClose }: { onClose: () => void }) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setIsBusy(true);
    setError(null);
    try {
      await api.deleteAccount();
      leaveTo("/signup");
    } catch (cause) {
      setError(describeError(cause));
      setIsBusy(false);
    }
  };

  return (
    <Dialog title="Delete your account?" onClose={onClose}>
      <p>
        This permanently removes your account and everything in it: every document and version, all text extracted from
        them, and all conversations. It cannot be undone.
      </p>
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
          {isBusy ? "Deleting…" : "Delete account and all data"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const MENU_ITEM = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-sunken";

export function TopBar({ user, usage }: Props) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  useDismiss(menu, isMenuOpen, closeMenu);

  const signOut = async () => {
    try {
      await api.logout();
      leaveTo("/login");
    } catch (cause) {
      setError(describeError(cause));
    }
  };

  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-rule px-4">
      <Brand />

      <div className="flex items-center gap-4">
        {usage && <UsageIndicator usage={usage} className="hidden md:flex" />}

        <div ref={menu} className="relative">
          <IconButton
            label="Account"
            aria-expanded={isMenuOpen}
            aria-haspopup="true"
            onClick={() => setIsMenuOpen((isOpen) => !isOpen)}
          >
            <CircleUser aria-hidden="true" className="size-5" />
          </IconButton>

          {isMenuOpen && (
            <div
              data-popover
              className="absolute top-full right-0 z-30 mt-1 w-64 rounded-lg border border-rule-strong bg-surface py-1 shadow-lg"
            >
              <p className="truncate border-b border-rule px-3 py-2 text-sm text-ink-soft">{user.email}</p>
              {usage && <UsageIndicator usage={usage} className="border-b border-rule px-3 py-3 md:hidden" />}
              {error && (
                <p role="alert" className="px-3 py-2 text-xs text-danger">
                  {error}
                </p>
              )}
              <button type="button" className={MENU_ITEM} onClick={signOut}>
                <LogOut aria-hidden="true" className="size-4 text-ink-faint" />
                Sign out
              </button>
              <button
                type="button"
                className={`${MENU_ITEM} text-danger`}
                onClick={() => {
                  closeMenu();
                  setIsConfirmingDelete(true);
                }}
              >
                <UserX aria-hidden="true" className="size-4" />
                Delete account…
              </button>
            </div>
          )}
        </div>
      </div>

      {isConfirmingDelete && <DeleteAccountDialog onClose={() => setIsConfirmingDelete(false)} />}
    </header>
  );
}
