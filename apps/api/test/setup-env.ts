import { existsSync } from "node:fs";
import path from "node:path";

const rootEnv = path.resolve(import.meta.dirname, "../../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) {
  throw new Error("TEST_DATABASE_URL is not set. Point it at an empty database the tests may wipe.");
}
if (!/test/i.test(new URL(testUrl).pathname)) {
  throw new Error('Refusing to run: the TEST_DATABASE_URL database name must contain "test".');
}

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = testUrl;
process.env.AI_PROVIDER = "fake";
process.env.WORKER_ENABLED = "false";
