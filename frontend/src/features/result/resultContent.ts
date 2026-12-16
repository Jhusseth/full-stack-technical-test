import type { Transaction } from '../../domain/models';

export type ResultTone = 'success' | 'danger' | 'warning' | 'info';

export interface ResultContent {
  tone: ResultTone;
  title: string;
  detail: string;
  stockNote: string;
}

/** Contenido de la pantalla final según el estado real de la transacción. */
export function getResultContent(transaction: Transaction): ResultContent {
  switch (transaction.status) {
    case 'APPROVED':
      return {
        tone: 'success',
        title: '¡Pago aprobado!',
        detail: 'Tu compra fue confirmada. Te enviaremos la confirmación a tu correo.',
        stockNote: 'El stock del producto ya fue actualizado.',
      };
    case 'DECLINED':
      return {
        tone: 'danger',
        title: 'Pago rechazado',
        detail:
          transaction.failureReason ?? 'Tu tarjeta fue rechazada. No se realizó ningún cobro.',
        stockNote: 'El stock no tuvo cambios. Puedes intentarlo con otra tarjeta.',
      };
    case 'VOIDED':
      return {
        tone: 'warning',
        title: 'Pago anulado',
        detail:
          transaction.failureReason === 'OUT_OF_STOCK_AFTER_PAYMENT'
            ? 'El producto se agotó antes de confirmar tu pago. Si se realizó un cobro, fue anulado automáticamente.'
            : (transaction.failureReason ?? 'La transacción fue anulada.'),
        stockNote: 'No se descontó stock.',
      };
    case 'ERROR':
      return {
        tone: 'warning',
        title: 'No pudimos completar el pago',
        detail:
          transaction.failureReason ??
          'La pasarela reportó un error al procesar el pago. No se realizó ningún cobro.',
        stockNote: 'El stock no tuvo cambios.',
      };
    case 'PENDING':
      return {
        tone: 'info',
        title: 'Pago pendiente de confirmación',
        detail:
          'Estamos esperando la confirmación de la pasarela. Puedes consultar el estado nuevamente en unos segundos.',
        stockNote: 'El stock se actualizará cuando se confirme el pago.',
      };
    default: {
      const exhaustive: never = transaction.status;
      return exhaustive;
    }
  }
}
