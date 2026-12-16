import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { ProblemDetail, Product } from '../domain/models';

export type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

export interface CatalogState {
  items: Product[];
  current: Product | null;
  listStatus: RequestStatus;
  productStatus: RequestStatus;
  error: ProblemDetail | null;
}

export const initialCatalogState: CatalogState = {
  items: [],
  current: null,
  listStatus: 'idle',
  productStatus: 'idle',
  error: null,
};

const catalogSlice = createSlice({
  name: 'catalog',
  initialState: initialCatalogState,
  reducers: {
    catalogRequested(state) {
      state.listStatus = 'loading';
      state.error = null;
    },
    catalogSucceeded(state, action: PayloadAction<Product[]>) {
      state.listStatus = 'succeeded';
      state.items = action.payload;
    },
    catalogFailed(state, action: PayloadAction<ProblemDetail>) {
      state.listStatus = 'failed';
      state.error = action.payload;
    },
    productRequested(state) {
      state.productStatus = 'loading';
      state.error = null;
    },
    productSucceeded(state, action: PayloadAction<Product>) {
      state.productStatus = 'succeeded';
      state.current = action.payload;
    },
    productFailed(state, action: PayloadAction<ProblemDetail>) {
      state.productStatus = 'failed';
      state.error = action.payload;
    },
  },
});

export const {
  catalogRequested,
  catalogSucceeded,
  catalogFailed,
  productRequested,
  productSucceeded,
  productFailed,
} = catalogSlice.actions;

export const catalogReducer = catalogSlice.reducer;
