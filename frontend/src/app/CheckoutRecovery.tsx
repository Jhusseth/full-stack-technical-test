import { useEffect, useRef } from 'react';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { recoverCheckoutThunk } from '../store/thunks';

/**
 * Al cargar la app con un checkout persistido sin transacción en memoria (p. ej. tras un
 * refresh durante el pago o en el resultado), consulta el estado real en el servidor.
 */
export function CheckoutRecovery() {
  const dispatch = useAppDispatch();
  const step = useAppSelector((state) => state.checkout.step);
  const transactionId = useAppSelector((state) => state.checkout.transactionId);
  const hasTransaction = useAppSelector((state) => state.transaction.transaction !== null);
  const attemptedRef = useRef<string | null>(null);

  useEffect(() => {
    const needsRecovery =
      Boolean(transactionId) && (step === 'CHECKOUT' || step === 'RESULT') && !hasTransaction;
    if (needsRecovery && transactionId && attemptedRef.current !== transactionId) {
      attemptedRef.current = transactionId;
      void dispatch(recoverCheckoutThunk(transactionId));
    }
  }, [dispatch, hasTransaction, step, transactionId]);

  return null;
}
