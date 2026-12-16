import { sha256Hex } from '../../../shared/crypto/hash';
import type { Transaction } from './transaction';

export interface WidgetConfigParams {
  scriptUrl: string;
  publicKey: string;
  integritySecret: string;
}

export interface PaymentWidgetConfig {
  scriptUrl: string;
  publicKey: string;
  currency: string;
  amountInCents: number;
  reference: string;
  signatureIntegrity: string;
}

/**
 * Firma de integridad que exige el widget/checkout de la pasarela:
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

/** Configuración pública que el frontend necesita para abrir el widget de pago. */
export function buildWidgetConfig(
  transaction: Transaction,
  params: WidgetConfigParams,
): PaymentWidgetConfig {
  return {
    scriptUrl: params.scriptUrl,
    publicKey: params.publicKey,
    currency: transaction.currency,
    amountInCents: transaction.totalCents,
    reference: transaction.reference,
    signatureIntegrity: calculateIntegritySignature(
      transaction.reference,
      transaction.totalCents,
      transaction.currency,
      params.integritySecret,
    ),
  };
}
