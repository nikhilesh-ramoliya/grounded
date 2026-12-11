import type { UsageResponse } from "@grounded/shared";
import { config } from "../config";
import { withUser, type Tx } from "../db/prisma";
import { HttpError } from "../errors";
import * as usageRepository from "../repositories/usage.repository";

type Kind = usageRepository.UsageKind;

const LIMIT: Record<Kind, () => number> = {
  pages: () => config.DAILY_PAGE_QUOTA,
  questions: () => config.DAILY_QUESTION_QUOTA,
};

const LABEL: Record<Kind, string> = {
  pages: "pages processed",
  questions: "questions",
};

export async function consumeQuota(tx: Tx, userId: string, kind: Kind, amount: number): Promise<void> {
  const limit = LIMIT[kind]();
  const used = await usageRepository.addUsage(tx, userId, kind, amount);
  if (used > limit) {
    throw new HttpError(
      429,
      "quota_exceeded",
      `Daily limit reached: ${limit} ${LABEL[kind]} per day. It resets at midnight UTC.`,
    );
  }
}

export async function readUsage(userId: string): Promise<UsageResponse> {
  const row = await withUser(userId, (tx) => usageRepository.findTodaysUsage(tx, userId));
  return {
    day: row.day,
    pages: { used: row.pages, limit: config.DAILY_PAGE_QUOTA },
    questions: { used: row.questions, limit: config.DAILY_QUESTION_QUOTA },
  };
}
