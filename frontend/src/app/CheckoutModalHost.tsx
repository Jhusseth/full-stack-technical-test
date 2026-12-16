import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckoutModal } from '../features/checkout/CheckoutModal';
import { useAppSelector } from '../store/hooks';

/**
 * Monta el modal de checkout cuando el estado lo pide y navega al resultado en cuanto el pago
 * termina (o al recuperar una transacción ya finalizada tras un refresh).
 */
export function CheckoutModalHost() {
  const step = useAppSelector((state) => state.checkout.step);
  const navigate = useNavigate();

  useEffect(() => {
    if (step === 'RESULT') {
      navigate('/checkout/result');
    }
  }, [navigate, step]);

  if (step !== 'CHECKOUT') {
    return null;
  }
  return <CheckoutModal />;
}
