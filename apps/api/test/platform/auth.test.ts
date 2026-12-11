import { createHash, randomUUID } from "node:crypto";
import type { ApiErrorBody, AuthResponse } from "@grounded/shared";
import { describe, expect, it, vi } from "vitest";
import { config } from "../../src/config";
import { prisma } from "../../src/db/prisma";
import { hashPassword, verifyPassword } from "../../src/lib/passwords";
import { createUser } from "../../src/services/auth.service";
import { client, countRows, inspectAsTwoPagePdf, saveAnswer, sessionCookieOf, signUp, uploadDocument } from "./helpers";

vi.mock("../../src/lib/ingest/inspect", () => ({ inspectUpload: async () => inspectAsTwoPagePdf }));

const errorOf = (res: { body: unknown }) => (res.body as ApiErrorBody).error;

describe("password hashing", () => {
  it("stores scrypt parameters and a fresh salt with every hash", async () => {
    const first = await hashPassword("correct horse battery");
    const second = await hashPassword("correct horse battery");
    expect(first).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(Buffer.from(first.split("$")[4]!, "base64")).toHaveLength(16);
    expect(Buffer.from(first.split("$")[5]!, "base64")).toHaveLength(64);
    expect(second).not.toBe(first);
  });

  it("accepts the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery");
    await expect(verifyPassword("correct horse battery", hash)).resolves.toBe(true);
    await expect(verifyPassword("correct horse batterz", hash)).resolves.toBe(false);
    await expect(verifyPassword("correct horse battery", "not-a-hash")).resolves.toBe(false);
  });
});

describe("signup", () => {
  it("creates the account and signs it in with a hardened cookie", async () => {
    const email = `new-${Date.now()}@example.test`;
    const res = await client().post("/api/auth/signup").send({ email, password: "correct horse battery" });

    expect(res.status).toBe(201);
    const { user } = res.body as AuthResponse;
    expect(user).toEqual({ id: expect.any(String), email });

    const setCookie = (res.headers["set-cookie"] as unknown as string[])[0]!;
    const attributes = setCookie.split("; ").slice(1);
    expect(setCookie).toMatch(/^grounded_session=[A-Za-z0-9_-]{43};/);
    expect(attributes).toContain("HttpOnly");
    expect(attributes).toContain("SameSite=Lax");
    expect(attributes).toContain("Path=/");
    expect(attributes).toContain(`Max-Age=${config.SESSION_TTL_DAYS * 24 * 60 * 60}`);
    expect(attributes.includes("Secure")).toBe(config.COOKIE_SECURE);
  });

  it("stores only a hash of the session token and of the password", async () => {
    const account = await signUp();
    const token = account.cookie.split("=")[1]!;

    const sessions = await prisma.session.findMany({ where: { userId: account.user.id }, select: { tokenHash: true } });
    expect(sessions.map((row) => row.tokenHash)).toEqual([createHash("sha256").update(token).digest("hex")]);

    const users = await prisma.user.findMany({ where: { id: account.user.id }, select: { passwordHash: true } });
    expect(users[0]!.passwordHash).toMatch(/^scrypt\$/);
    expect(users[0]!.passwordHash).not.toContain(account.password);
  });

  it("normalises the email and refuses a second account for it, whatever the case", async () => {
    const account = await signUp();
    const shouted = `  ${account.email.toUpperCase()} `;

    const res = await client().post("/api/auth/signup").send({ email: shouted, password: "another password" });

    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe("email_taken");
  });

  it("rejects a malformed email or a short password as 400 bad_request", async () => {
    const badEmail = await client().post("/api/auth/signup").send({ email: "not-an-email", password: "long enough" });
    const shortPassword = await client().post("/api/auth/signup").send({ email: "a@example.test", password: "short" });
    const noBody = await client().post("/api/auth/signup");

    for (const res of [badEmail, shortPassword, noBody]) {
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe("bad_request");
    }
  });

  it("turns the database's case-insensitive unique index into 409 email_taken", async () => {
    // Bypasses credentialsSchema, so only the lower(email) index can catch the duplicate.
    const email = `case-${randomUUID()}@example.test`;
    await createUser(email, "not-a-real-hash");

    await expect(createUser(email.toUpperCase(), "not-a-real-hash")).rejects.toMatchObject({
      status: 409,
      code: "email_taken",
    });
  });
});

describe("login", () => {
  it("signs in with the right password and returns the user", async () => {
    const account = await signUp();

    const res = await client().post("/api/auth/login").send({ email: account.email, password: account.password });

    expect(res.status).toBe(200);
    expect((res.body as AuthResponse).user).toEqual(account.user);
    const me = await client({ ...account, cookie: sessionCookieOf(res) }).get("/api/auth/me");
    expect(me.status).toBe(200);
  });

  it("answers a wrong password and an unknown email identically", async () => {
    const account = await signUp();

    const wrongPassword = await client()
      .post("/api/auth/login")
      .send({ email: account.email, password: "not the password" });
    const unknownEmail = await client()
      .post("/api/auth/login")
      .send({ email: "nobody-here@example.test", password: "not the password" });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(errorOf(wrongPassword).code).toBe("invalid_credentials");
    expect(unknownEmail.body).toEqual(wrongPassword.body);
    expect(wrongPassword.headers["set-cookie"]).toBeUndefined();
    expect(unknownEmail.headers["set-cookie"]).toBeUndefined();
  });
});

describe("sessions", () => {
  it("GET /me returns the signed-in user", async () => {
    const account = await signUp();
    const res = await client(account).get("/api/auth/me");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: account.user });
  });

  it("GET /me is 401 unauthenticated without a session, or with a made-up one", async () => {
    const account = await signUp();
    const forged = { ...account, cookie: `grounded_session=${"A".repeat(43)}` };
    const malformed = { ...account, cookie: "grounded_session=nonsense" };

    for (const res of [
      await client().get("/api/auth/me"),
      await client(forged).get("/api/auth/me"),
      await client(malformed).get("/api/auth/me"),
    ]) {
      expect(res.status).toBe(401);
      expect(errorOf(res).code).toBe("unauthenticated");
    }
  });

  it("stops accepting a session once it has expired", async () => {
    const account = await signUp();
    await prisma.$executeRaw`UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id = ${account.user.id}::uuid`;

    const res = await client(account).get("/api/auth/me");

    expect(res.status).toBe(401);
  });

  it("logout deletes the session and clears the cookie", async () => {
    const account = await signUp();

    const res = await client(account).post("/api/auth/logout");

    expect(res.status).toBe(204);
    const setCookie = (res.headers["set-cookie"] as unknown as string[])[0]!;
    expect(setCookie).toMatch(/^grounded_session=;/);
    expect(setCookie).toContain("Expires=Thu, 01 Jan 1970");
    expect(await countRows("sessions", "user_id", account.user.id)).toBe(0);
    expect((await client(account).get("/api/auth/me")).status).toBe(401);
  });

  it("logout without a session is still 204", async () => {
    expect((await client().post("/api/auth/logout")).status).toBe(204);
  });
});

describe("DELETE /api/auth/account", () => {
  it("requires a session", async () => {
    const res = await client().delete("/api/auth/account");
    expect(res.status).toBe(401);
  });

  it("removes the user and every row that belonged to them", async () => {
    const account = await signUp();
    const document = await uploadDocument(account);
    await saveAnswer(account.user.id, [document]);

    const res = await client(account).delete("/api/auth/account");

    expect(res.status).toBe(204);
    expect((res.headers["set-cookie"] as unknown as string[])[0]).toMatch(/^grounded_session=;/);
    expect(await countRows("users", "id", account.user.id)).toBe(0);
    for (const table of [
      "sessions",
      "documents",
      "document_versions",
      "document_files",
      "conversations",
      "messages",
      "citations",
      "usage_daily",
    ]) {
      expect(await countRows(table, "user_id", account.user.id), table).toBe(0);
    }
    expect((await client(account).get("/api/auth/me")).status).toBe(401);
    const login = await client().post("/api/auth/login").send({ email: account.email, password: account.password });
    expect(login.status).toBe(401);
  });
});
