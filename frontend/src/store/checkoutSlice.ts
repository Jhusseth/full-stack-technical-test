import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { CheckoutItem, CustomerInput, DeliveryInput } from '../domain/models';

export type CheckoutStep = 'CART' | 'CHECKOUT' | 'RESULT';

export interface CheckoutState {
  step: CheckoutStep;
  items: CheckoutItem[];
  customer: CustomerInput | null;
  delivery: DeliveryInput | null;
  transactionId: string | null;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
}

export const initialCheckoutState: CheckoutState = {
  step: 'CART',
  items: [],
  customer: null,
  delivery: null,
  transactionId: null,
  idempotencyKey: null,
  requestFingerprint: null,
};

const checkoutSlice = createSlice({
  name: 'checkout',
  initialState: initialCheckoutState,
  reducers: {
    /** Abre el modal de checkout con una foto del carrito y limpia cualquier intento previo. */
    beginCheckout(state, action: PayloadAction<{ items: CheckoutItem[] }>) {
      state.step = 'CHECKOUT';
      state.items = action.payload.items;
      state.transactionId = null;
      state.idempotencyKey = null;
      state.requestFingerprint = null;
    },
    setCustomer(state, action: PayloadAction<CustomerInput>) {
      state.customer = action.payload;
    },
    setDelivery(state, action: PayloadAction<DeliveryInput>) {
      state.delivery = action.payload;
    },
    prepareCheckout(
      state,
      action: PayloadAction<{ idempotencyKey: string; requestFingerprint: string }>,
    ) {
      state.idempotencyKey = action.payload.idempotencyKey;
      state.requestFingerprint = action.payload.requestFingerprint;
    },
    setTransactionId(state, action: PayloadAction<string>) {
      state.transactionId = action.payload;
    },
    setStep(state, action: PayloadAction<CheckoutStep>) {
      state.step = action.payload;
    },
    resetCheckout() {
      return { ...initialCheckoutState, items: [] };
    },
  },
});

export const {
  beginCheckout,
  setCustomer,
  setDelivery,
  prepareCheckout,
  setTransactionId,
  setStep,
  resetCheckout,
} = checkoutSlice.actions;

export const checkoutReducer = checkoutSlice.reducer;

/** Única parte de `checkout` que se persiste en localStorage: nunca datos de tarjeta. */
export interface PersistedCheckout {
  step: CheckoutStep;
  items: CheckoutItem[];
  customer: CustomerInput | null;
  delivery: DeliveryInput | null;
  transactionId: string | null;
  idempotencyKey: string | null;
  requestFingerprint: string | null;
}

export function pickPersistedCheckout(state: CheckoutState): PersistedCheckout {
  return {
    step: state.step,
    items: state.items,
    customer: state.customer,
    delivery: state.delivery,
    transactionId: state.transactionId,
    idempotencyKey: state.idempotencyKey,
    requestFingerprint: state.requestFingerprint,
  };
}
