const SENSITIVE_KEY = /password|passwd|secret|token|jwt|authorization|api[_-]?key|credential|private[_-]?key|bearer/i;
const JWT_LIKE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._\-]+/gi;
const KEY_ASSIGN = /(password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*["']?[^"'\s,;]+/gi;

const REDACTED = "[REDACTED]";

export function sanitizeText(value: string | null | undefined, maxLength = 2000): string {
  if (!value) {
    return "";
  }
  let next = value.replace(JWT_LIKE, REDACTED).replace(BEARER, "Bearer [REDACTED]").replace(KEY_ASSIGN, `$1=${REDACTED}`);
  if (next.length > maxLength) {
    next = `${next.slice(0, maxLength)}…`;
  }
  return next;
}

export function sanitizeRecord(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value ?? null;
  }
  if (typeof value === "string") {
    return sanitizeText(value, 500);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => sanitizeRecord(item, depth + 1));
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 40);
    const out: Record<string, unknown> = {};
    for (const [key, nested] of entries) {
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : sanitizeRecord(nested, depth + 1);
    }
    return out;
  }
  return value;
}
