// Structured server logging (one JSON line per event). Secrets are never logged: values of known-sensitive keys are masked.
const SENSITIVE = /token|visitor|cookie|authorization|key|secret/i;

function clean(value: unknown): unknown {
  if (value instanceof Error) return { name: value.name, message: value.message.slice(0, 200) };
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SENSITIVE.test(k) ? "[redacted]" : clean(v)]));
  return typeof value === "string" ? value.slice(0, 300) : value;
}

function emit(level: "info" | "warn" | "error", event: string, detail?: unknown): void {
  process.stderr.write(`${JSON.stringify({ t: new Date().toISOString(), level, event, detail: clean(detail) })}\n`);
}

export const log = {
  info: (event: string, detail?: unknown) => emit("info", event, detail),
  warn: (event: string, detail?: unknown) => emit("warn", event, detail),
  error: (event: string, detail?: unknown) => emit("error", event, detail),
};
