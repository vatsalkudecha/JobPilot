/**
 * Redaction helper: protects sensitive values from being logged.
 * Use `redact()` on any logger input as a safety net.
 */

const SENSITIVE_PATTERNS: RegExp[] = [
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, // email
  /\b(?:\+?\d[\d\s-]{8,}\d)\b/g, // loose phone numbers
];

export function redact(input: unknown): unknown {
  if (typeof input === "string") {
    let out = input;
    for (const p of SENSITIVE_PATTERNS) {
      out = out.replace(p, "[REDACTED]");
    }
    return out;
  }
  if (Array.isArray(input)) {
    return input.map(redact);
  }
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const lower = k.toLowerCase();
      if (
        lower.includes("password") ||
        lower.includes("token") ||
        lower.includes("cookie") ||
        lower.includes("otp") ||
        lower.includes("secret") ||
        lower.includes("auth") ||
        lower.includes("session")
      ) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redact(v);
      }
    }
    return out;
  }
  return input;
}

/** Log an object/string through the redactor to avoid accidental leakage. */
export function safeLog(message: string, data?: unknown): void {
  if (data === undefined) {
    console.log(message);
  } else {
    console.log(message, JSON.stringify(redact(data)));
  }
}
