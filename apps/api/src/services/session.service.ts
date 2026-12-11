import { createHash, randomBytes } from "node:crypto";
import type { User } from "@grounded/shared";
import { config } from "../config";
import { asSystem } from "../db/prisma";
import * as sessionRepository from "../repositories/session.repository";

const TOKEN_BYTES = 32;

// Only the digest is stored, so a leaked sessions table cannot be replayed as cookies.
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function startSession(userId: string): Promise<string> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  await asSystem(async (tx) => {
    await sessionRepository.deleteExpiredSessions(tx, userId);
    await sessionRepository.insertSession(tx, hashToken(token), userId, config.SESSION_TTL_DAYS);
  });
  return token;
}

export function findSessionUser(token: string): Promise<User | null> {
  return asSystem((tx) => sessionRepository.findSessionUser(tx, hashToken(token)));
}

export async function endSession(token: string): Promise<void> {
  await asSystem((tx) => sessionRepository.deleteSession(tx, hashToken(token)));
}
