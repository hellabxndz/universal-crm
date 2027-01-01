/** One JSON object per line, so any log drain can filter on fields. Never pass secrets or customer data. */
export function log(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown> = {}) {
  console[level](JSON.stringify({ level, event, at: new Date().toISOString(), ...fields }));
}

export function errorFields(e: unknown) {
  const err = e as { name?: string; message?: string; stack?: string; code?: string; cause?: { code?: string; message?: string } };
  // Query errors carry bound parameters in their message, so log the driver's cause instead.
  const message = err?.cause?.message ?? (err?.message?.startsWith("Failed query") ? "Failed query" : err?.message);
  return { error: err?.name ?? "Error", message, code: err?.cause?.code ?? err?.code, stack: err?.stack?.split("\n").filter((l) => l.trim().startsWith("at ")).slice(0, 6) };
}
