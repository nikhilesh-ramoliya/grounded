import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// loadEnvFile never overwrites a variable already set, so compose and the test runner win over .env.
const rootEnv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../.env");
if (process.env.NODE_ENV !== "production" && existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

    AI_PROVIDER: z.enum(["gemini", "fake"]).default("gemini"),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_ANSWER_MODEL: z.string().default("gemini-3.5-flash-lite"),
    GEMINI_UTILITY_MODEL: z.string().default("gemini-3.5-flash-lite"),
    GEMINI_PARSE_MODEL: z.string().default("gemini-3.5-flash-lite"),
    GEMINI_EMBED_MODEL: z.string().default("gemini-embedding-2"),

    PARSE_MODE: z.enum(["auto", "text", "vision"]).default("auto"),

    MAX_UPLOAD_MB: z.coerce.number().positive().default(25),
    MAX_PAGES: z.coerce.number().int().positive().default(300),
    DAILY_PAGE_QUOTA: z.coerce.number().int().positive().default(1000),
    DAILY_QUESTION_QUOTA: z.coerce.number().int().positive().default(200),

    COOKIE_SECURE: bool.default(false),
    SESSION_TTL_DAYS: z.coerce.number().int().positive().default(7),

    WORKER_ENABLED: bool.default(true),
    WORKER_POLL_MS: z.coerce.number().int().positive().default(1500),
  })
  .superRefine((env, ctx) => {
    if (env.AI_PROVIDER === "gemini" && !env.GEMINI_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["GEMINI_API_KEY"],
        message: "GEMINI_API_KEY is required (copy .env.example to .env and set it)",
      });
    }
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
  // Names of variables only: a value may be a secret.
  console.error(`Invalid configuration:\n${problems}`);
  process.exit(1);
}

export const config = parsed.data;
export type Config = typeof config;

// The width of the chunks.embedding column; changing it needs a migration.
export const EMBEDDING_DIMS = 768;
