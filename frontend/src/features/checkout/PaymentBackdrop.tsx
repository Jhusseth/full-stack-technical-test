import type { ProblemDetail } from '../../domain/models';
import { Alert } from '../../shared/ui/Alert';
import { Backdrop } from '../../shared/ui/Backdrop';
import { Button } from '../../shared/ui/Button';
import { Spinner } from '../../shared/ui/Spinner';
import type { PaymentStatus } from '../../store/transactionSlice';

interface PaymentBackdropProps {
  status: PaymentStatus;
  error: ProblemDetail | null;
  onRetry: () => void;
  onDismiss: () => void;
}

/** Backdrop que bloquea la pantalla mientras se procesa el pago y muestra el error con reintento. */
export function PaymentBackdrop({ status, error, onRetry, onDismiss }: PaymentBackdropProps) {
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
            <Button variant="ghost" onClick={onDismiss}>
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
