import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit';
import { services } from '../app/container';
import type {
  CreateTransactionInput,
  CustomerInput,
  DeliveryInput,
  Transaction,
} from '../domain/models';
import { createRequestId, toProblem } from '../infrastructure/http/api-client';
import { clearCart } from './cartSlice';
import {
  catalogFailed,
  catalogRequested,
  catalogSucceeded,
  productFailed,
  productRequested,
  productSucceeded,
} from './catalogSlice';
import { prepareCheckout, setStep, setTransactionId } from './checkoutSlice';
import type { RootState } from './index';
import {
  paymentFailed,
  paymentStarted,
  paymentSucceeded,
  setTransactionFromServer,
} from './transactionSlice';

export type AppThunk<R = void> = ThunkAction<R, RootState, unknown, UnknownAction>;

export interface StartCheckoutPayload {
  customer: CustomerInput;
  delivery: DeliveryInput;
}

function normalizeText(value: string | undefined): string {
  return (value ?? '').trim();
}

/** Normaliza cliente y entrega; devuelve null si falta alguno de los datos obligatorios. */
export function normalizeCustomerAndDelivery(
  payload: StartCheckoutPayload,
): { customer: CustomerInput; delivery: DeliveryInput } | null {
  const email = normalizeText(payload.customer?.email).toLowerCase();
  const fullName = normalizeText(payload.customer?.fullName);
  const addressLine = normalizeText(payload.delivery?.addressLine);
  const city = normalizeText(payload.delivery?.city);
  const department = normalizeText(payload.delivery?.department);
  if (!email || !fullName || !addressLine || !city || !department) {
    return null;
  }
  const phone = normalizeText(payload.customer.phone);
  const postalCode = normalizeText(payload.delivery.postalCode);
  const notes = normalizeText(payload.delivery.notes);
  return {
    customer: { email, fullName, ...(phone ? { phone } : {}) },
    delivery: {
      addressLine,
      city,
      department,
      ...(postalCode ? { postalCode } : {}),
      ...(notes ? { notes } : {}),
    },
  };
}

/**
 * Construye el cuerpo de creación de la transacción a partir de las líneas congeladas del
 * checkout y de los datos de contacto/entrega. Los ítems se ordenan por productId para que el
 * requestHash no dependa del orden.
 */
export function buildCheckoutPayload(
  state: RootState['checkout'],
  payload: StartCheckoutPayload,
): CreateTransactionInput | null {
  if (state.items.length === 0) {
    return null;
  }
  const details = normalizeCustomerAndDelivery(payload);
  if (!details) {
    return null;
  }
  const items = [...state.items]
    .map((item) => ({ productId: item.productId, quantity: item.quantity }))
    .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
  return { items, ...details };
}

export const loadCatalogThunk = (): AppThunk<Promise<void>> => async (dispatch) => {
  dispatch(catalogRequested());
  try {
    const items = await services.listProducts();
    dispatch(catalogSucceeded(items));
  } catch (error) {
    dispatch(catalogFailed(toProblem(error)));
  }
};

export const loadProductThunk =
  (productId: string): AppThunk<Promise<void>> =>
  async (dispatch) => {
    dispatch(productRequested());
    try {
      const product = await services.getProduct(productId);
      dispatch(productSucceeded(product));
    } catch (error) {
      dispatch(productFailed(toProblem(error)));
    }
  };

/**
 * Crea la transacción PENDING con las líneas del checkout, o recupera la existente si el cuerpo
 * no cambió. Si el cliente/entrega/ítems cambiaron, genera una Idempotency-Key nueva para no
 * reutilizar la clave con otro contenido.
 */
export const startCheckoutThunk =
  (payload: StartCheckoutPayload): AppThunk<Promise<Transaction>> =>
  async (dispatch, getState) => {
    const state = getState().checkout;
    const input = buildCheckoutPayload(state, payload);
    if (!input) {
      throw new Error('Completa tus datos de contacto, entrega y carrito antes de pagar.');
    }

    const fingerprint = JSON.stringify(input);
    if (state.transactionId && state.requestFingerprint === fingerprint) {
      const existing = await services.recoverCheckout(state.transactionId);
      dispatch(setTransactionFromServer(existing));
      return existing;
    }

    let idempotencyKey = state.idempotencyKey;
    if (!idempotencyKey || state.requestFingerprint !== fingerprint) {
      idempotencyKey = createRequestId();
      dispatch(prepareCheckout({ idempotencyKey, requestFingerprint: fingerprint }));
    }
    const transaction = await services.startCheckout(input, idempotencyKey);
    dispatch(setTransactionId(transaction.id));
    dispatch(setTransactionFromServer(transaction));
    if (state.step !== 'CHECKOUT') {
      dispatch(setStep('CHECKOUT'));
    }
    return transaction;
  };

/**
 * Paga con el widget de la pasarela: abre el iframe con la configuración firmada por el backend,
 * espera el resultado y pide al backend que verifique la transacción en la pasarela y aplique
 * stock/entrega/estado. Nuestro código nunca ve ni guarda datos de tarjeta.
 */
export const payTransactionThunk =
  (): AppThunk<Promise<Transaction | null>> => async (dispatch, getState) => {
    const { checkout, transaction } = getState();
    const widget = transaction.transaction?.widget ?? null;
    if (!checkout.transactionId || !checkout.idempotencyKey || !widget) {
      dispatch(
        paymentFailed({
          type: 'https://errors.checkout-platform.local/missing-payment-data',
          title: 'Faltan datos de pago',
          status: 0,
          detail: 'No hay una transacción pendiente con la pasarela. Vuelve a intentarlo.',
        }),
      );
      return null;
    }

    dispatch(paymentStarted());
    try {
      const result = await services.openPaymentWidget(widget);
      if (!result) {
        dispatch(
          paymentFailed({
            type: 'https://errors.checkout-platform.local/payment-cancelled',
            title: 'Pago no completado',
            status: 0,
            detail:
              'Cerraste la ventana de pago sin completar la transacción. Puedes intentarlo de nuevo.',
          }),
        );
        return null;
      }
      const confirmed = await services.confirmPayment(
        checkout.transactionId,
        result.gatewayTransactionId,
      );
      dispatch(paymentSucceeded(confirmed));
      dispatch(clearCart());
      dispatch(setStep('RESULT'));
      return confirmed;
    } catch (error) {
      dispatch(paymentFailed(toProblem(error)));
      return null;
    }
  };

/** Recuperación tras refresh: consulta el estado real de la transacción en el servidor. */
export const recoverCheckoutThunk =
  (transactionId: string): AppThunk<Promise<void>> =>
  async (dispatch) => {
    try {
      const transaction = await services.recoverCheckout(transactionId);
      dispatch(setTransactionFromServer(transaction));
      if (transaction.status !== 'PENDING') {
        dispatch(setStep('RESULT'));
      }
    } catch (error) {
      dispatch(paymentFailed(toProblem(error)));
    }
  };
