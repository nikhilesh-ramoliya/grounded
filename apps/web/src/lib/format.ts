import type { Citation } from "@grounded/shared";

export function formatPages(start: number | null, end: number | null): string | null {
  if (start === null) return null;
  return end === null || end === start ? `p. ${start}` : `pp. ${start}–${end}`;
}

export function formatCitationLocation(citation: Citation): string {
  const pages = formatPages(citation.pageStart, citation.pageEnd);
  return pages ? `v${citation.versionNo} · ${pages}` : `v${citation.versionNo}`;
}

export function formatCount(count: number, singular: string, plural = `${singular}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

const DAY_MS = 86_400_000;

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  if (now.getTime() - date.getTime() < DAY_MS && date.getDate() === now.getDate()) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
  });
}
