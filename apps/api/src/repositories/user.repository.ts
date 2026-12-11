import type { User } from "@grounded/shared";
import type { Tx } from "../db/prisma";

interface UserWithPasswordHash extends User {
  passwordHash: string;
}

export function insertUser(tx: Tx, email: string, passwordHash: string): Promise<User> {
  return tx.user.create({ data: { email, passwordHash }, select: { id: true, email: true } });
}

export async function findUserByEmail(tx: Tx, email: string): Promise<UserWithPasswordHash | null> {
  // lower(email) is what the unique index covers; Prisma's case-insensitive equals is an unescaped ILIKE.
  const rows = await tx.$queryRaw<UserWithPasswordHash[]>`
    SELECT id, email, password_hash AS "passwordHash" FROM users WHERE lower(email) = ${email}`;
  return rows[0] ?? null;
}

export async function deleteUser(tx: Tx, userId: string): Promise<void> {
  await tx.user.deleteMany({ where: { id: userId } });
}
