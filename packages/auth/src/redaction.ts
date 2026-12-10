const SECRET_KEY_PATTERN =
  /\b(sk-[a-zA-Z0-9_-]{12,}|gh[pousr]_[a-zA-Z0-9]{16,}|xox[baprs]-[a-zA-Z0-9-]{12,})\b/g;
const BEARER_PATTERN = /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const EMAIL_PATTERN = /\b([a-zA-Z0-9._%+-]{1,2})[a-zA-Z0-9._%+-]*(@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;

const SENSITIVE_FIELD_NAMES = new Set([
  "authorization",
  "token",
  "secret",
  "password",
  "apikey",
  "api_key",
  "privatekey",
  "private_key",
  "credentials",
]);

export function redactSensitiveText(input: string): string {
  return input
    .replace(BEARER_PATTERN, "$1[REDACTED]")
    .replace(SECRET_KEY_PATTERN, "[REDACTED_KEY]")
    .replace(EMAIL_PATTERN, "$1***$2");
}

export function redactObject<T>(value: T): T {
  if (typeof value === "string") {
    return redactSensitiveText(value) as T;
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item)) as T;
  }

  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    if (SENSITIVE_FIELD_NAMES.has(key.toLowerCase())) {
      output[key] = "[REDACTED]";
    } else {
      output[key] = redactObject(val);
    }
  }
  return output as T;
}
