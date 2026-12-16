import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { ProblemDetail, Transaction } from '../domain/models';

export type PaymentStatus = 'IDLE' | 'PROCESSING' | 'DONE' | 'ERROR';

/** Estado efímero del pago (no se persiste). Nunca contiene datos de tarjeta. */
export interface TransactionState {
  transaction: Transaction | null;
  paymentStatus: PaymentStatus;
  error: ProblemDetail | null;
}

export const initialTransactionState: TransactionState = {
  transaction: null,
  paymentStatus: 'IDLE',
  error: null,
};

const transactionSlice = createSlice({
  name: 'transaction',
  initialState: initialTransactionState,
  reducers: {
    paymentStarted(state) {
      state.paymentStatus = 'PROCESSING';
      state.error = null;
    },
    paymentSucceeded(state, action: PayloadAction<Transaction>) {
      state.paymentStatus = 'DONE';
      state.transaction = action.payload;
      state.error = null;
    },
    paymentFailed(state, action: PayloadAction<ProblemDetail>) {
      state.paymentStatus = 'ERROR';
      state.error = action.payload;
    },
    clearPaymentError(state) {
      state.paymentStatus = 'IDLE';
      state.error = null;
    },
    setTransactionFromServer(state, action: PayloadAction<Transaction>) {
      state.transaction = action.payload;
    },
    resetTransaction() {
      return { ...initialTransactionState };
    },
  },
});

export const {
  paymentStarted,
  paymentSucceeded,
  paymentFailed,
  clearPaymentError,
  setTransactionFromServer,
  resetTransaction,
} = transactionSlice.actions;

export const transactionReducer = transactionSlice.reducer;
