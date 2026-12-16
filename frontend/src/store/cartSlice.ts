import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { CartLine, Product } from '../domain/models';
import { MAX_ITEM_QUANTITY } from '../domain/pricing';

export interface CartState {
  items: CartLine[];
  isOpen: boolean;
}

const initialState: CartState = {
  items: [],
  isOpen: false,
};

/** Persistencia del carrito: solo las líneas (nunca el estado del drawer). */
export type PersistedCart = Pick<CartState, 'items'>;

function maxQuantityFor(stock: number): number {
  return Math.max(0, Math.min(stock, MAX_ITEM_QUANTITY));
}

function clampQuantity(quantity: number, stock: number): number {
  const max = maxQuantityFor(stock);
  return Math.min(Math.max(1, Math.trunc(quantity)), Math.max(1, max));
}

const cartSlice = createSlice({
  name: 'cart',
  initialState,
  reducers: {
    addItem(state, action: PayloadAction<{ product: Product; quantity?: number }>) {
      const { product } = action.payload;
      const max = maxQuantityFor(product.stock);
      if (max === 0) {
        return;
      }
      const existing = state.items.find((item) => item.productId === product.id);
      const requested = action.payload.quantity ?? 1;
      if (existing) {
        existing.quantity = clampQuantity(existing.quantity + requested, product.stock);
        existing.stock = product.stock;
        existing.unitPriceCents = product.priceCents;
        existing.name = product.name;
        existing.imageUrl = product.imageUrl;
      } else {
        state.items.push({
          productId: product.id,
          name: product.name,
          imageUrl: product.imageUrl,
          unitPriceCents: product.priceCents,
          quantity: clampQuantity(requested, product.stock),
          stock: product.stock,
        });
      }
      state.isOpen = true;
    },
    setQuantity(state, action: PayloadAction<{ productId: string; quantity: number }>) {
      const item = state.items.find((line) => line.productId === action.payload.productId);
      if (!item) {
        return;
      }
      if (action.payload.quantity <= 0) {
        state.items = state.items.filter((line) => line.productId !== action.payload.productId);
        return;
      }
      item.quantity = clampQuantity(action.payload.quantity, item.stock);
    },
    removeItem(state, action: PayloadAction<string>) {
      state.items = state.items.filter((line) => line.productId !== action.payload);
    },
    clearCart(state) {
      state.items = [];
    },
    openCart(state) {
      state.isOpen = true;
    },
    closeCart(state) {
      state.isOpen = false;
    },
  },
});

export const { addItem, setQuantity, removeItem, clearCart, openCart, closeCart } =
  cartSlice.actions;

export const cartReducer = cartSlice.reducer;

export function selectCartCount(state: { cart: CartState }): number {
  return state.cart.items.reduce((total, item) => total + item.quantity, 0);
}

export function selectCartSubtotalCents(state: { cart: CartState }): number {
  return state.cart.items.reduce((total, item) => total + item.unitPriceCents * item.quantity, 0);
}
