import { useEffect, useRef } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import type { ResultTone } from './resultContent';
import { getResultContent } from './resultContent';
import { formatMoney } from '../../domain/models';
import { Button } from '../../shared/ui/Button';
import { Spinner } from '../../shared/ui/Spinner';
import { resetCheckout } from '../../store/checkoutSlice';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { recoverCheckoutThunk } from '../../store/thunks';
import { resetTransaction } from '../../store/transactionSlice';

const TONE_STYLES: Record<ResultTone, { ring: string; icon: string; badge: string }> = {
  success: {
    ring: 'border-success/30 bg-success-soft',
    icon: 'text-success',
    badge: 'text-success',
  },
  danger: { ring: 'border-danger/30 bg-danger-soft', icon: 'text-danger', badge: 'text-danger' },
  warning: {
    ring: 'border-accent/30 bg-amber-50',
    icon: 'text-accent-hover',
    badge: 'text-accent-hover',
  },
  info: { ring: 'border-line bg-surface-muted', icon: 'text-primary', badge: 'text-primary' },
};

function StatusIcon({ tone }: { tone: ResultTone }) {
  if (tone === 'success') {
    return (
      <svg viewBox="0 0 48 48" className="h-14 w-14" fill="none" role="img" aria-label="Aprobado">
        <circle cx="24" cy="24" r="22" stroke="currentColor" strokeWidth="3" />
        <path
          d="M15 25l6 6 12-13"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (tone === 'info') {
    return <Spinner className="h-12 w-12" label="Pendiente" />;
  }
  return (
    <svg
      viewBox="0 0 48 48"
      className="h-14 w-14"
      fill="none"
      role="img"
      aria-label={tone === 'danger' ? 'Rechazado' : 'Advertencia'}
    >
      <circle cx="24" cy="24" r="22" stroke="currentColor" strokeWidth="3" />
      <path d="M24 14v13" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="24" cy="33" r="2.2" fill="currentColor" />
    </svg>
  );
}

export function ResultPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const checkout = useAppSelector((state) => state.checkout);
  const transaction = useAppSelector((state) => state.transaction.transaction);
  const recoveredRef = useRef(false);

  const transactionId = checkout.transactionId;

  useEffect(() => {
    if (recoveredRef.current) {
      return;
    }
    recoveredRef.current = true;
    if (transactionId && (!transaction || transaction.status === 'PENDING')) {
      void dispatch(recoverCheckoutThunk(transactionId));
    }
  }, [dispatch, transactionId, transaction]);

  if (!transactionId) {
    return <Navigate to="/products" replace />;
  }

  if (!transaction) {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-ink-muted">
        <Spinner className="h-8 w-8" label="Consultando transacción" />
        <p>Consultando el estado de tu pago…</p>
      </div>
    );
  }

  const content = getResultContent(transaction);
  const tone = TONE_STYLES[content.tone];

  const goToStore = () => {
    // Primero se limpia el estado y luego se navega a la tienda (que no redirige por sí misma).
    dispatch(resetCheckout());
    dispatch(resetTransaction());
    navigate('/products');
  };

  return (
    <section aria-labelledby="result-title" className="mx-auto flex max-w-2xl flex-col gap-6">
      <div className="card-surface flex flex-col items-center gap-4 p-6 text-center sm:p-8">
        <div
          className={`flex h-24 w-24 items-center justify-center rounded-full border ${tone.ring} ${tone.icon}`}
        >
          <StatusIcon tone={content.tone} />
        </div>
        <h1
          id="result-title"
          className={`font-heading text-3xl font-semibold tracking-tight ${tone.badge}`}
        >
          {content.title}
        </h1>
        <p className="max-w-lg text-base text-ink-muted">{content.detail}</p>

        <dl className="grid w-full grid-cols-1 gap-3 rounded-lg border border-line bg-surface p-4 text-left text-sm sm:grid-cols-3">
          <div>
            <dt className="font-semibold text-ink">N.º de transacción</dt>
            <dd className="break-all text-ink-muted" data-testid="transaction-reference">
              {transaction.reference}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-ink">Total</dt>
            <dd className="text-ink-muted">
              {formatMoney(transaction.totalCents, transaction.currency)}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-ink">Estado</dt>
            <dd className="text-ink-muted">{transaction.status}</dd>
          </div>
        </dl>

        {transaction.items.length > 0 && (
          <div className="w-full rounded-lg border border-line bg-surface p-4 text-left text-sm">
            <h2 className="mb-2 font-heading text-base font-semibold">Productos</h2>
            <ul className="flex flex-col gap-2">
              {transaction.items.map((item) => (
                <li key={item.productId} className="flex justify-between gap-3">
                  <span className="text-ink-muted">
                    {item.name} <span className="font-semibold text-ink">× {item.quantity}</span>
                  </span>
                  <span className="shrink-0 font-semibold text-ink">
                    {formatMoney(item.lineTotalCents, transaction.currency)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {checkout.delivery && checkout.customer && (
          <div className="w-full rounded-lg border border-line bg-surface p-4 text-left text-sm">
            <h2 className="mb-2 font-heading text-base font-semibold">Datos de entrega</h2>
            <p className="text-ink">{checkout.customer.fullName}</p>
            <p className="break-all text-ink-muted">{checkout.customer.email}</p>
            <p className="text-ink-muted">
              {checkout.delivery.addressLine}, {checkout.delivery.city},{' '}
              {checkout.delivery.department}
              {checkout.delivery.postalCode ? `, ${checkout.delivery.postalCode}` : ''}
            </p>
          </div>
        )}

        <p className="text-sm font-medium text-ink-muted">{content.stockNote}</p>

        <div className="flex w-full flex-col gap-3 sm:flex-row sm:justify-center">
          {transaction.status === 'PENDING' && (
            <Button
              variant="secondary"
              onClick={() => {
                recoveredRef.current = false;
                void dispatch(recoverCheckoutThunk(transactionId));
              }}
            >
              Consultar de nuevo
            </Button>
          )}
          <Button variant="primary" onClick={goToStore}>
            Volver a la tienda
          </Button>
        </div>
      </div>
    </section>
  );
}
