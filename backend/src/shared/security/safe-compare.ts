import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Compara dos cadenas en tiempo constante. Se hashea primero cada valor para que
 * longitudes distintas no filtren información ni hagan fallar timingSafeEqual.
 */
export function safeEqual(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}
