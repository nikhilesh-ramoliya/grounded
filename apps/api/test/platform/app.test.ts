import { CSRF_HEADER, type ApiErrorBody, type HealthResponse, type UsageResponse } from "@grounded/shared";
import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app";
import { config } from "../../src/config";
import { errorHandler } from "../../src/middleware/error-handler";
import { app, client, signUp } from "./helpers";

const errorOf = (res: { body: unknown }) => (res.body as ApiErrorBody).error;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("answers without a session", async () => {
    const res = await client().get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, aiProvider: "fake" } satisfies HealthResponse);
  });
});

describe("GET /api/usage", () => {
  it("reports today's use against the configured limits", async () => {
    const account = await signUp();
    const res = await client(account).get("/api/usage");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      pages: { used: 0, limit: config.DAILY_PAGE_QUOTA },
      questions: { used: 0, limit: config.DAILY_QUESTION_QUOTA },
    } satisfies UsageResponse);
  });
});

describe("authentication boundary", () => {
  it.each(["/api/usage", "/api/documents", "/api/conversations", "/api/documents/anything/file"])(
    "GET %s is 401 unauthenticated without a session",
    async (url) => {
      const res = await client().get(url);
      expect(res.status).toBe(401);
      expect(errorOf(res).code).toBe("unauthenticated");
    },
  );
});

describe("CSRF header", () => {
  it("is required on a state-changing request, signed in or not", async () => {
    const account = await signUp();

    const anonymous = await request(app)
      .post("/api/auth/login")
      .send({ email: account.email, password: account.password });
    const signedIn = await request(app).post("/api/auth/logout").set("Cookie", account.cookie);
    const wrongValue = await request(app).post("/api/auth/logout").set("Cookie", account.cookie).set(CSRF_HEADER, "yes");

    for (const res of [anonymous, signedIn, wrongValue]) {
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe("csrf");
    }
    expect((await client(account).get("/api/auth/me")).status).toBe(200);
  });

  it("is not required on GET", async () => {
    const account = await signUp();
    const res = await request(app).get("/api/auth/me").set("Cookie", account.cookie);
    expect(res.status).toBe(200);
  });
});

describe("response headers", () => {
  it("forbid caching and sniffing and do not advertise the framework", async () => {
    const res = await client().get("/api/health");
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers.etag).toBeUndefined();
  });
});

describe("error responses", () => {
  it("an unknown route is 404 not_found in the standard error shape", async () => {
    const res = await client().get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: "not_found", message: expect.any(String) } });
  });

  it("malformed JSON is 400 bad_request and the body is not echoed back", async () => {
    const res = await client()
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email": "leaky-value');
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe("bad_request");
    expect(JSON.stringify(res.body)).not.toContain("leaky-value");
  });

  it("an oversized JSON body is refused with 413", async () => {
    const res = await client()
      .post("/api/auth/login")
      .send({ email: "a@example.test", password: "x".repeat(100_000) });
    expect(res.status).toBe(413);
    expect(errorOf(res).code).toBe("bad_request");
  });

  it("an unexpected error is a generic 500 and is logged by class only", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = express();
    failing.get("/boom", () => {
      throw new TypeError("text of a confidential document");
    });
    failing.use(errorHandler);

    const res = await request(failing).get("/boom");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: "internal", message: "Something went wrong on our side." } });
    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0]![0]);
    expect(line).toContain('"kind":"TypeError"');
    expect(line).not.toContain("confidential");
  });
});

describe("rate limits", () => {
  // Rejected attempts count too, so malformed credentials hit the limit without twenty password hashes.
  const attempt = (limited: express.Express, path: string) =>
    request(limited).post(path).set(CSRF_HEADER, "1").send({ email: "nobody", password: "x" });

  it("allow 20 credential attempts per window, then answer 429 rate_limited", async () => {
    const limited = createApp({ hasRateLimits: true });

    for (let i = 0; i < 20; i++) {
      expect((await attempt(limited, "/api/auth/login")).status).toBe(400);
    }
    const blocked = await attempt(limited, "/api/auth/login");

    expect(blocked.status).toBe(429);
    expect(errorOf(blocked).code).toBe("rate_limited");
    expect((await request(limited).get("/api/health")).status).toBe(200);
    expect((await request(limited).get("/api/auth/me")).status).toBe(401);
  });

  it("share one budget between signup and login", async () => {
    const limited = createApp({ hasRateLimits: true });
    for (let i = 0; i < 20; i++) await attempt(limited, "/api/auth/signup");
    expect((await attempt(limited, "/api/auth/signup")).status).toBe(429);
    expect((await attempt(limited, "/api/auth/login")).status).toBe(429);
  });

  it("are off by default under test so suites do not trip them", async () => {
    for (let i = 0; i < 25; i++) {
      expect((await attempt(app, "/api/auth/login")).status).toBe(400);
    }
  });
});
