import type { HealthResponse } from "@grounded/shared";
import { config } from "../config";
import { pingDatabase } from "../db/prisma";
import { errorKind, log } from "../logger";

export async function checkHealth(): Promise<HealthResponse> {
  try {
    await pingDatabase();
    return { ok: true, aiProvider: config.AI_PROVIDER };
  } catch (err) {
    log.error("health_check_failed", { kind: errorKind(err) });
    return { ok: false, aiProvider: config.AI_PROVIDER };
  }
}
