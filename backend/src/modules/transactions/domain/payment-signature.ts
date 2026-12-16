import { sha256Hex } from '../../../shared/crypto/hash';

/**
 * Firma de integridad que exige la pasarela al crear una transacción:
 * SHA-256(reference + amountInCents + currency + integritySecret), en ese orden.
 * Se calcula SIEMPRE en el servidor: el secreto de integridad nunca llega al navegador.
 */
export function calculateIntegritySignature(
  reference: string,
  amountInCents: number,
  currency: string,
  integritySecret: string,
): string {
  return sha256Hex(`${reference}${amountInCents}${currency}${integritySecret}`);
}
