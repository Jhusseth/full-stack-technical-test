import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { PersistGate } from 'redux-persist/integration/react';
import type { Persistor } from 'redux-persist';
import { Spinner } from '../shared/ui/Spinner';
import type { AppStore } from '../store';

interface ProvidersProps {
  store: AppStore;
  persistor: Persistor;
  children: ReactNode;
}

export function Providers({ store, persistor, children }: ProvidersProps) {
  return (
    <Provider store={store}>
      <PersistGate
        persistor={persistor}
        loading={
          <div className="flex min-h-[100dvh] items-center justify-center">
            <Spinner className="h-8 w-8 text-primary" label="Cargando aplicación" />
          </div>
        }
      >
        {children}
      </PersistGate>
    </Provider>
  );
}
