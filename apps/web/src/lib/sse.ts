import type { AskBody, ChatStreamEvent } from "@grounded/shared";
import { ApiError, apiFetch, buildMessagesPath } from "./api";

const EVENT_TYPES: ReadonlySet<string> = new Set<ChatStreamEvent["type"]>([
  "user_message",
  "status",
  "assistant_message",
  "error",
  "done",
]);

function isChatStreamEvent(value: unknown): value is ChatStreamEvent {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string" &&
    EVENT_TYPES.has(value.type)
  );
}

function parseEventBlock(block: string): ChatStreamEvent | null {
  const data = block
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trimStart())
    .join("\n");
  if (data === "") return null;
  try {
    const parsed: unknown = JSON.parse(data);
    return isChatStreamEvent(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Network chunks split events anywhere, so text is buffered until a blank line closes an event.
function createEventParser(onEvent: (event: ChatStreamEvent) => void) {
  let buffer = "";

  const emit = (block: string) => {
    const event = parseEventBlock(block);
    if (event) onEvent(event);
  };

  return {
    push(text: string) {
      buffer = (buffer + text).replaceAll("\r\n", "\n");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        emit(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
    },
    // The last event may lack its trailing blank line.
    end() {
      emit(buffer);
      buffer = "";
    },
  };
}

export async function streamAnswer(
  conversationId: string,
  body: AskBody,
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await apiFetch(buildMessagesPath(conversationId), {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.body) {
    throw new ApiError(response.status, "internal", "The server sent an empty reply. Try again.");
  }

  const parser = createEventParser(onEvent);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(value);
  }
  parser.end();
}
