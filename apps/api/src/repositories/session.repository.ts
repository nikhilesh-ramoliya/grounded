import type { User } from "@grounded/shared";
import type { Tx } from "../db/prisma";

export async function deleteExpiredSessions(tx: Tx, userId: string): Promise<void> {
  // Raw so that expiry is set and checked against the database clock, never the application's.
  await tx.$executeRaw`DELETE FROM sessions WHERE user_id = ${userId}::uuid AND expires_at <= now()`;
}

export async function insertSession(tx: Tx, tokenHash: string, userId: string, ttlDays: number): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (${tokenHash}, ${userId}::uuid, now() + make_interval(days => ${ttlDays}::int))`;
}

export async function findSessionUser(tx: Tx, tokenHash: string): Promise<User | null> {
  const rows = await tx.$queryRaw<User[]>`
    SELECT u.id, u.email
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash} AND s.expires_at > now()`;
  return rows[0] ?? null;
}

export async function deleteSession(tx: Tx, tokenHash: string): Promise<void> {
  await tx.session.deleteMany({ where: { tokenHash } });
}
