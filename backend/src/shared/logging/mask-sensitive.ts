const SENSITIVE_KEY =
  /(email|phone|cardtoken|acceptancetoken|cvc|token|authorization|secret|key|password|pan|cardnumber|cookie)/i;

/**
 * Enmascara recursivamente campos sensibles para logs. Nunca muta la entrada.
 */
export function maskSensitive<T>(value: T): T {
  return mask(value, new WeakSet<object>()) as T;
}

function mask(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value as object)) {
    return '[Circular]';
  }
  seen.add(value as object);

  if (Array.isArray(value)) {
    return value.map((item) => mask(item, seen));
  }

  const output: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY.test(key)) {
      output[key] = '[REDACTED]';
    } else if (typeof item === 'string' && key.toLowerCase() === 'authorization') {
      output[key] = '[REDACTED]';
    } else {
      output[key] = mask(item, seen);
    }
  }
  return output;
}
