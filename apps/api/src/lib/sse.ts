import type { ServerResponse } from "node:http";
import type { ChatStreamEvent } from "@grounded/shared";

const PING_INTERVAL_MS = 15_000;

const STREAM_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  // no-transform and X-Accel-Buffering stop proxies from compressing or buffering events until the end.
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
  Connection: "keep-alive",
};

export interface EventStream {
  readonly isOpen: boolean;
  send(event: ChatStreamEvent): void;
  end(): void;
}

export function openEventStream(res: ServerResponse, pingIntervalMs = PING_INTERVAL_MS): EventStream {
  res.statusCode = 200;
  for (const [name, value] of Object.entries(STREAM_HEADERS)) res.setHeader(name, value);
  res.flushHeaders();

  let isOpen = true;
  // Keeps idle-connection timeouts in proxies from cutting the stream during a slow model call.
  const ping = setInterval(() => res.write(": ping\n\n"), pingIntervalMs);
  const close = (): void => {
    isOpen = false;
    clearInterval(ping);
  };
  // Fires on a complete response and on an early client disconnect alike.
  res.on("close", close);

  return {
    get isOpen() {
      return isOpen;
    },
    send(event) {
      if (isOpen) res.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    end() {
      this.send({ type: "done" });
      close();
      res.end();
    },
  };
}
