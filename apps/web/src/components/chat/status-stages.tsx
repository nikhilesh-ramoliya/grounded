import clsx from "clsx";
import { Check } from "lucide-react";
import type { AnswerStage, PendingTurn } from "@/hooks/use-chat";

const STAGES: { stage: AnswerStage; label: string; doing: string }[] = [
  { stage: "understanding", label: "Understanding", doing: "Reading your question in the light of the earlier ones" },
  { stage: "searching", label: "Searching", doing: "Searching your documents" },
  { stage: "reading", label: "Reading", doing: "Reading the closest passages" },
  { stage: "verifying", label: "Verifying", doing: "Checking every sentence against the lines it cites" },
];

// Answers are not streamed word by word because only verified sentences may be shown; stages fill the wait.
export function StatusStages({ turn }: { turn: PendingTurn }) {
  // Only a follow-up is rewritten before the search, so only then does the first stage exist.
  const stages = turn.isFollowUp ? STAGES : STAGES.slice(1);
  const currentAt = stages.findIndex(({ stage }) => stage === turn.stage);
  const current = stages[currentAt];

  return (
    <div role="status" className="rounded-lg border border-rule bg-surface px-4 py-3">
      <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
        {stages.map(({ stage, label }, position) => (
          <li
            key={stage}
            aria-current={position === currentAt ? "step" : undefined}
            className={clsx(
              "flex items-center gap-1.5",
              position === currentAt ? "text-accent" : position < currentAt ? "text-ink-soft" : "text-ink-faint",
            )}
          >
            {position < currentAt ? (
              <Check aria-hidden="true" className="size-3" />
            ) : (
              <span
                aria-hidden="true"
                className={clsx(
                  "size-1.5 rounded-full bg-current",
                  position === currentAt && "motion-safe:animate-pulse",
                )}
              />
            )}
            {label}
          </li>
        ))}
      </ol>
      <p className="mt-1.5 text-[0.8125rem] text-ink-soft">
        {current ? (turn.detail ?? current.doing) : "Sending your question"}…
      </p>
    </div>
  );
}
