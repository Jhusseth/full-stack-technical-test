import { formatMoney, type CheckoutItem, type ProblemDetail } from '../../domain/models';
import type { CartTotals } from '../../domain/pricing';
import { Alert } from '../../shared/ui/Alert';
import { Backdrop } from '../../shared/ui/Backdrop';
import { Button } from '../../shared/ui/Button';
import { Spinner } from '../../shared/ui/Spinner';
import type { PaymentStatus } from '../../store/transactionSlice';

interface PaymentBackdropProps {
  status: PaymentStatus;
  error: ProblemDetail | null;
  items: readonly CheckoutItem[];
  totals: CartTotals;
  onPay: () => void;
  onRetry: () => void;
  onDismissError: () => void;
  onEdit: () => void;
  payDisabled?: boolean;
}

/**
 * Backdrop (Material Design) del pago:
 * - Estado normal: resumen del pago (productos, cargo base, envío y total) con botón "Pagar".
 * - PROCESSING: bloquea la pantalla mientras la pasarela procesa el cobro.
 * - ERROR: explicación y reintento idempotente con la misma transacción PENDING.
 */
export function PaymentBackdrop({
  status,
  error,
  items,
  totals,
  onPay,
  onRetry,
  onDismissError,
  onEdit,
  payDisabled = false,
}: PaymentBackdropProps) {
  if (status === 'PROCESSING') {
    return (
      <Backdrop title="Procesando tu pago">
        <div className="flex flex-col items-center gap-4">
          <Spinner className="h-10 w-10 text-accent" label="Procesando pago" />
          <p className="font-heading text-xl font-semibold">Procesando tu pago…</p>
          <p className="text-sm text-ink-muted">
            No cierres ni recargues esta ventana. Esto puede tardar unos segundos.
          </p>
        </div>
      </Backdrop>
    );
  }

  if (status === 'ERROR') {
    return (
      <Backdrop title="No pudimos procesar el pago">
        <div className="flex flex-col gap-4 text-left">
          <Alert
            variant="error"
            title="No pudimos procesar el pago"
            detail={error?.detail ?? 'Ocurrió un error de red. Intenta de nuevo.'}
          />
          <p className="text-sm text-ink-muted">
            Tu transacción sigue pendiente. Puedes reintentar con seguridad: no se cobrará dos
            veces.
          </p>
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={onDismissError}>
              Volver al resumen
            </Button>
            <Button variant="accent" onClick={onRetry}>
              Reintentar pago
            </Button>
          </div>
        </div>
      </Backdrop>
    );
  }

  return (
    <Backdrop title="Resumen de pago">
      <div className="flex flex-col gap-4 text-left">
        <div className="flex flex-col gap-1">
          <h3 className="font-heading text-lg font-semibold">Resumen de pago</h3>
          <p className="text-sm text-ink-muted">Revisa tu pedido antes de pagar.</p>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
          {items.length === 0 ? (
            <p className="text-sm text-ink-muted">Tu carrito está vacío.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {items.map((item) => (
                <li key={item.productId} className="flex justify-between gap-3">
                  <span className="text-ink-muted">
                    {item.name} <span className="font-semibold text-ink">× {item.quantity}</span>
                  </span>
                  <span className="shrink-0 font-semibold">{formatMoney(item.lineTotalCents)}</span>
                </li>
              ))}
            </ul>
          )}
          <dl className="flex flex-col gap-1.5 border-t border-line pt-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-muted">Productos</dt>
              <dd className="font-semibold">{formatMoney(totals.productAmountCents)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Cargo base</dt>
              <dd className="font-semibold">{formatMoney(totals.baseFeeCents)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-ink-muted">Envío</dt>
              <dd className="font-semibold">{formatMoney(totals.deliveryFeeCents)}</dd>
            </div>
            <div className="mt-1 flex justify-between border-t border-line pt-2 font-heading text-base font-semibold">
              <dt>Total</dt>
              <dd data-testid="checkout-total">{formatMoney(totals.totalCents)}</dd>
            </div>
          </dl>
        </div>

        <div className="rounded-lg border border-line bg-surface-muted px-4 py-3 text-sm text-ink-muted">
          <p>
            Pago procesado en modo sandbox: no se realizará ningún cobro real. Tus datos de tarjeta
            solo se envían a la pasarela para completar el pago y no se almacenan.
          </p>
        </div>

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
          <Button variant="ghost" onClick={onEdit} disabled={payDisabled}>
            Volver
          </Button>
          <Button variant="accent" onClick={onPay} disabled={payDisabled}>
            Pagar {formatMoney(totals.totalCents)}
          </Button>
        </div>
      </div>
    </Backdrop>
  );
}
