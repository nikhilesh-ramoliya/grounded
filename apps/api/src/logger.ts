// Primitives only, so an object holding document text or a payload cannot be logged by accident.
type Field = string | number | boolean | null | undefined;

function write(level: "info" | "warn" | "error", event: string, fields: Record<string, Field> = {}): void {
  if (process.env.NODE_ENV === "test" && level === "info") return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, ...fields });
  if (level === "error") console.error(line);
  else console.log(line);
}

export const log = {
  info: (event: string, fields?: Record<string, Field>) => write("info", event, fields),
  warn: (event: string, fields?: Record<string, Field>) => write("warn", event, fields),
  error: (event: string, fields?: Record<string, Field>) => write("error", event, fields),
};

export function errorKind(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" || typeof code === "number" ? `${err.name}:${code}` : err.name;
  }
  return typeof err;
}
