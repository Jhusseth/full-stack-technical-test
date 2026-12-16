import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { openCart, selectCartCount } from '../../store/cartSlice';
import { useAppDispatch, useAppSelector } from '../../store/hooks';

const NAV_LINK =
  'relative inline-flex min-h-[44px] cursor-pointer items-center rounded-lg px-3 text-base font-semibold transition-colors duration-200';

export function AppShell({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const count = useAppSelector(selectCartCount);

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header className="sticky top-0 z-40 border-b border-line bg-surface-card/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-4 py-3 sm:gap-4 sm:px-6">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-lg py-1 text-ink"
            aria-label="Checkout seguro — Inicio"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-7 w-7 text-primary"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M12 3l7 3v5c0 4.6-3 8.4-7 10-4-1.6-7-5.4-7-10V6l7-3z"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              <path
                d="M9 12l2 2 4-4"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="hidden font-heading text-lg font-semibold tracking-tight md:inline">
              Checkout seguro
            </span>
          </Link>

          <nav aria-label="Navegación principal" className="flex items-center gap-1">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                `${NAV_LINK} ${
                  isActive
                    ? 'bg-surface-muted text-ink'
                    : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                }`
              }
            >
              Inicio
            </NavLink>
            <NavLink
              to="/products"
              className={({ isActive }) =>
                `${NAV_LINK} ${
                  isActive
                    ? 'bg-surface-muted text-ink'
                    : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                }`
              }
            >
              Productos
            </NavLink>
          </nav>

          <button
            type="button"
            onClick={() => dispatch(openCart())}
            aria-label={
              count > 0
                ? `Abrir carrito, ${count} ${count === 1 ? 'unidad' : 'unidades'}`
                : 'Abrir carrito, vacío'
            }
            className="relative inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-semibold text-ink transition-colors duration-200 hover:border-primary hover:bg-surface-muted"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
              <path
                d="M3 4h2l2.4 11.2a2 2 0 002 1.6h7.7a2 2 0 001.9-1.5L21 8H6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="10" cy="20" r="1.4" fill="currentColor" />
              <circle cx="17" cy="20" r="1.4" fill="currentColor" />
            </svg>
            <span className="hidden sm:inline">Carrito</span>
            {count > 0 && (
              <span
                data-testid="cart-count"
                className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-accent px-1.5 text-xs font-bold text-white"
              >
                {count}
              </span>
            )}
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 sm:py-10">{children}</main>

      <footer className="border-t border-line bg-surface-card">
        <div className="mx-auto w-full max-w-5xl px-4 py-4 text-center text-sm text-ink-muted sm:px-6">
          Conexión cifrada. No almacenamos los datos de tu tarjeta.
        </div>
      </footer>
    </div>
  );
}
