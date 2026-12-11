import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { openEventStream } from "../../src/lib/sse";

describe("openEventStream", () => {
  it("sends headers that keep proxies from buffering, heartbeats while idle, and ends with done", async () => {
    const app = express();
    app.get("/stream", (_req, res) => {
      const stream = openEventStream(res, 10);
      stream.send({ type: "status", stage: "searching" });
      setTimeout(() => stream.end(), 60);
    });

    const response = await request(app).get("/stream");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("text/event-stream; charset=utf-8");
    expect(response.headers["cache-control"]).toBe("no-cache, no-transform");
    expect(response.headers["x-accel-buffering"]).toBe("no");
    const blocks = response.text.split("\n\n").filter(Boolean);
    expect(blocks[0]).toBe('data: {"type":"status","stage":"searching"}');
    expect(blocks.at(-1)).toBe('data: {"type":"done"}');
    expect(blocks.slice(1, -1).length).toBeGreaterThanOrEqual(2);
    expect(new Set(blocks.slice(1, -1))).toEqual(new Set([": ping"]));
  });

  it("flushes the headers before any event is written", async () => {
    const app = express();
    let release!: () => void;
    app.get("/stream", (_req, res) => {
      const stream = openEventStream(res);
      release = () => stream.end();
    });
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise((resolve) => server.once("listening", resolve));
      const { port } = server.address() as { port: number };

      // fetch resolves as soon as the headers arrive; no event has been sent yet.
      const response = await fetch(`http://127.0.0.1:${port}/stream`);
      expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");

      release();
      expect(await response.text()).toBe('data: {"type":"done"}\n\n');
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("stops writing once the client has gone", async () => {
    const app = express();
    let stream!: ReturnType<typeof openEventStream>;
    app.get("/stream", (_req, res) => {
      stream = openEventStream(res);
    });
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise((resolve) => server.once("listening", resolve));
      const { port } = server.address() as { port: number };
      const client = new AbortController();
      await fetch(`http://127.0.0.1:${port}/stream`, { signal: client.signal });
      expect(stream.isOpen).toBe(true);

      client.abort();

      await expect.poll(() => stream.isOpen).toBe(false);
      expect(() => stream.send({ type: "status", stage: "reading" })).not.toThrow();
      expect(() => stream.end()).not.toThrow();
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
