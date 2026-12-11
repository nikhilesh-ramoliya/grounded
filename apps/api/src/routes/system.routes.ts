import { Router } from "express";
import * as systemController from "../controllers/system.controller";
import { requireUser } from "../middleware/auth";

export const systemRoutes: Router = Router();

systemRoutes.get("/api/health", systemController.getHealth);
systemRoutes.get("/api/usage", requireUser, systemController.getUsage);
