import type { Tx } from "../db/prisma";

export type UsageKind = "pages" | "questions";

interface UsageRow {
  day: string;
  pages: number;
  questions: number;
}

export async function addUsage(tx: Tx, userId: string, kind: UsageKind, amount: number): Promise<number> {
  // An atomic upsert on the database's current_date, so concurrent charges cannot both pass the limit check.
  const rows =
    kind === "pages"
      ? await tx.$queryRaw<{ used: number }[]>`
          INSERT INTO usage_daily (user_id, day, pages) VALUES (${userId}::uuid, current_date, ${amount}::int)
          ON CONFLICT (user_id, day) DO UPDATE SET pages = usage_daily.pages + EXCLUDED.pages
          RETURNING pages AS used`
      : await tx.$queryRaw<{ used: number }[]>`
          INSERT INTO usage_daily (user_id, day, questions) VALUES (${userId}::uuid, current_date, ${amount}::int)
          ON CONFLICT (user_id, day) DO UPDATE SET questions = usage_daily.questions + EXCLUDED.questions
          RETURNING questions AS used`;
  const [row] = rows;
  if (!row) throw new Error("The usage upsert returned no row.");
  return row.used;
}

export async function findTodaysUsage(tx: Tx, userId: string): Promise<UsageRow> {
  const [row] = await tx.$queryRaw<UsageRow[]>`
    SELECT to_char(current_date, 'YYYY-MM-DD') AS day,
           coalesce(u.pages, 0) AS pages,
           coalesce(u.questions, 0) AS questions
    FROM (SELECT 1) AS one
    LEFT JOIN usage_daily u ON u.user_id = ${userId}::uuid AND u.day = current_date`;
  if (!row) throw new Error("The usage query returned no row.");
  return row;
}
