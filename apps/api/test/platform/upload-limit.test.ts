import type { ApiErrorBody } from "@grounded/shared";
import { describe, expect, it, vi } from "vitest";
import { client, countRows, inspectAsTwoPagePdf, signUp, upload } from "./helpers";

// MAX_UPLOAD_MB is read when the app is built, so it is lowered before anything is imported.
vi.hoisted(() => {
  process.env.MAX_UPLOAD_MB = "1";
});

vi.mock("../../src/lib/ingest/inspect", () => ({ inspectUpload: async () => inspectAsTwoPagePdf }));

const ONE_MB = 1024 * 1024;

describe("upload size limit", () => {
  it("refuses a file over MAX_UPLOAD_MB with 413 file_too_large and stores nothing", async () => {
    const alice = await signUp();

    const res = await upload(alice, { bytes: Buffer.alloc(ONE_MB + 1, "a"), filename: "big.pdf" });

    expect(res.status).toBe(413);
    expect((res.body as ApiErrorBody).error).toEqual({
      code: "file_too_large",
      message: "Files can be at most 1 MB.",
    });
    expect(await countRows("documents", "user_id", alice.user.id)).toBe(0);
    expect((await client(alice).get("/api/auth/me")).status).toBe(200);
  });

  it("accepts a file of exactly the limit", async () => {
    const alice = await signUp();
    const res = await upload(alice, { bytes: Buffer.alloc(ONE_MB, "a"), filename: "fits.pdf" });
    expect(res.status).toBe(201);
  });
});
