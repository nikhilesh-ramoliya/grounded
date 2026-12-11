import { PrismaPg } from "@prisma/adapter-pg";
import { config } from "../config";
import { Prisma, PrismaClient } from "../generated/prisma/client";

export { Prisma };

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: config.DATABASE_URL, max: 10 }),
});

export type Tx = Prisma.TransactionClient;

const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

// Runs as grounded_app with app.user_id set, so row-level security hides every other user's rows.
export function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isUuid(userId)) throw new Error("withUser: userId must be a uuid");
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE grounded_app`;
    await tx.$queryRaw`SELECT set_config('app.user_id', ${userId}, true)`;
    return fn(tx);
  }, TRANSACTION_OPTIONS);
}

// The owning role bypasses row-level security: only for users, sessions, claiming jobs and deleting accounts.
export function asSystem<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, TRANSACTION_OPTIONS);
}

export function toVector(values: number[]): string {
  return `[${values.join(",")}]`;
}

// Bypasses the repositories on purpose: it reads no table, and asSystem is reserved for its three uses.
export async function pingDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

export async function disconnect(): Promise<void> {
  await prisma.$disconnect();
}
