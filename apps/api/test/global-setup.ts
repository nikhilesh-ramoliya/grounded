import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const apiRoot = path.resolve(import.meta.dirname, "..");

export default async function setup(): Promise<void> {
  const rootEnv = path.resolve(apiRoot, "../../.env");
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error("TEST_DATABASE_URL is not set.");
  if (!/test/i.test(new URL(testUrl).pathname)) {
    throw new Error('Refusing to wipe: the TEST_DATABASE_URL database name must contain "test".');
  }

  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: testUrl, max: 1 }) });
  try {
    await admin.$executeRawUnsafe("DROP SCHEMA IF EXISTS public CASCADE");
    await admin.$executeRawUnsafe("CREATE SCHEMA public");
  } finally {
    await admin.$disconnect();
  }

  execFileSync(path.join(apiRoot, "node_modules/.bin/prisma"), ["migrate", "deploy"], {
    cwd: apiRoot,
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: "pipe",
  });
}
