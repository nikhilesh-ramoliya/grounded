import clsx from "clsx";
import { LibraryBig, MessagesSquare, Quote, type LucideIcon } from "lucide-react";

export type View = "library" | "chat" | "source";

const TABS: { view: View; label: string; Icon: LucideIcon }[] = [
  { view: "library", label: "Library", Icon: LibraryBig },
  { view: "chat", label: "Chat", Icon: MessagesSquare },
  { view: "source", label: "Source", Icon: Quote },
];

interface Props {
  view: View;
  isSourceAvailable: boolean;
  onChange: (view: View) => void;
}

export function ViewTabs({ view, isSourceAvailable, onChange }: Props) {
  return (
    <nav aria-label="Views" className="flex shrink-0 border-t border-rule bg-surface lg:hidden">
      {TABS.map(({ view: tab, label, Icon }) => (
        <button
          key={tab}
          type="button"
          aria-current={tab === view ? "page" : undefined}
          disabled={tab === "source" && !isSourceAvailable}
          onClick={() => onChange(tab)}
          className={clsx(
            "flex flex-1 flex-col items-center gap-0.5 py-2 text-[0.6875rem] font-medium -outline-offset-2 disabled:opacity-35",
            tab === view ? "text-accent" : "text-ink-soft",
          )}
        >
          <Icon aria-hidden="true" className="size-5" />
          {label}
        </button>
      ))}
    </nav>
  );
}
