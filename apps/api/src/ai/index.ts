import { config } from "../config";
import { createFakeProvider } from "./fake";
import { createGeminiProvider } from "./gemini";
import type { AiProvider } from "./provider";

let provider: AiProvider | undefined;

export function getAi(): AiProvider {
  provider ??= config.AI_PROVIDER === "fake" ? createFakeProvider() : createGeminiProvider();
  return provider;
}

export function setAi(next: AiProvider | undefined): void {
  provider = next;
}

export * from "./provider";
