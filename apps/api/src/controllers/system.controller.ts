import type { HealthResponse, UsageResponse } from "@grounded/shared";
import type { Request, Response } from "express";
import { currentUser } from "../middleware/auth";
import * as systemService from "../services/system.service";
import * as usageService from "../services/usage.service";

export async function getHealth(_req: Request, res: Response): Promise<void> {
  const health = await systemService.checkHealth();
  res.status(health.ok ? 200 : 503).json(health satisfies HealthResponse);
}

export async function getUsage(_req: Request, res: Response): Promise<void> {
  const usage = await usageService.readUsage(currentUser(res).id);
  res.json(usage satisfies UsageResponse);
}
