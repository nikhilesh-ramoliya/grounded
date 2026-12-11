import clsx from "clsx";

export function Brand({ size = "md" }: { size?: "md" | "lg" }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden="true"
        className={clsx(
          "inline-flex items-center justify-center rounded-[0.3rem] bg-accent font-mono font-semibold text-accent-contrast",
          size === "lg" ? "size-7 text-sm" : "size-6 text-xs",
        )}
      >
        1
      </span>
      <span className={clsx("font-serif font-semibold tracking-tight", size === "lg" ? "text-2xl" : "text-lg")}>
        Grounded
      </span>
    </span>
  );
}
