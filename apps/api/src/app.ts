import express, { type Express } from "express";
import helmet from "helmet";
import { config } from "./config";
import { requireUser } from "./middleware/auth";
import { requireCsrfHeader } from "./middleware/csrf";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { credentialRateLimit, generalRateLimit } from "./middleware/rate-limit";
import { authRoutes } from "./routes/auth.routes";
import { conversationRoutes } from "./routes/conversation.routes";
import { documentRoutes } from "./routes/document.routes";
import { systemRoutes } from "./routes/system.routes";

interface AppOptions {
  hasRateLimits?: boolean;
}

const JSON_BODY_LIMIT = "64kb";

export function createApp(options: AppOptions = {}): Express {
  const hasRateLimits = options.hasRateLimits ?? config.NODE_ENV !== "test";
  const app = express();

  // Requests arrive through exactly one proxy, the Next server.
  app.set("trust proxy", 1);
  app.set("etag", false);

  app.use(helmet());
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  if (hasRateLimits) {
    app.use(generalRateLimit());
    app.use(["/api/auth/login", "/api/auth/signup"], credentialRateLimit());
  }
  app.use(requireCsrfHeader);
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  app.use(systemRoutes);
  app.use("/api/auth", authRoutes);
  app.use("/api/documents", requireUser, documentRoutes);
  app.use("/api/conversations", requireUser, conversationRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
