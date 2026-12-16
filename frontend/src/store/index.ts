import { combineReducers, configureStore, type Reducer } from '@reduxjs/toolkit';
import {
  FLUSH,
  PAUSE,
  PERSIST,
  PURGE,
  REGISTER,
  REHYDRATE,
  createTransform,
  persistReducer,
  persistStore,
} from 'redux-persist';
import { LocalStorageAdapter } from '../infrastructure/storage/local-storage.adapter';
import { cartReducer, type CartState } from './cartSlice';
import { catalogReducer } from './catalogSlice';
import {
  checkoutReducer,
  initialCheckoutState,
  pickPersistedCheckout,
  type CheckoutState,
  type PersistedCheckout,
} from './checkoutSlice';
import { transactionReducer } from './transactionSlice';

export const rootReducer = combineReducers({
  catalog: catalogReducer,
  cart: cartReducer,
  checkout: checkoutReducer,
  transaction: transactionReducer,
});

export type RootState = ReturnType<typeof rootReducer>;

export const PERSIST_KEY = 'checkout.v2';

const adapter = new LocalStorageAdapter();

const persistStorage = {
  getItem: (key: string): Promise<string | null> => Promise.resolve(adapter.getItem(key)),
  setItem: (key: string, value: string): Promise<void> => {
    adapter.setItem(key, value);
    return Promise.resolve();
  },
  removeItem: (key: string): Promise<void> => {
    adapter.removeItem(key);
    return Promise.resolve();
  },
};

/** Transform solo persiste campos no sensibles de `checkout` (nunca `transaction`). */
export const checkoutTransform = createTransform<CheckoutState, PersistedCheckout>(
  (inbound) => pickPersistedCheckout(inbound),
  (outbound) => ({ ...initialCheckoutState, ...outbound }),
  { whitelist: ['checkout'] },
);

/** Del carrito solo se persisten las líneas; el estado del drawer (isOpen) es efímero. */
export const cartTransform = createTransform<CartState, Pick<CartState, 'items'>>(
  (inbound) => ({ items: inbound.items }),
  (outbound) => ({ items: outbound?.items ?? [], isOpen: false }),
  { whitelist: ['cart'] },
);

export const persistConfig = {
  key: PERSIST_KEY,
  version: 1,
  storage: persistStorage,
  whitelist: ['checkout', 'cart'],
  transforms: [checkoutTransform, cartTransform],
};

export const persistedReducer = persistReducer(
  persistConfig,
  rootReducer as unknown as Reducer<RootState>,
) as unknown as Reducer<RootState>;

export function makeStore(usePersistence = true) {
  const reducer: Reducer<RootState> = usePersistence
    ? persistedReducer
    : (rootReducer as unknown as Reducer<RootState>);
  return configureStore({
    reducer,
    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({
        serializableCheck: {
          ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
        },
      }),
  });
}

export type AppStore = ReturnType<typeof makeStore>;
export type AppDispatch = AppStore['dispatch'];

export const store = makeStore();
export const persistor = persistStore(store);
