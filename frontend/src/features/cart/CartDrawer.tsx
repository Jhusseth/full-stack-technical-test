import { useEffect, useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatMoney } from '../../domain/models';
import { toCheckoutItems } from '../../domain/pricing';
import { Button } from '../../shared/ui/Button';
import { ProductImage } from '../../shared/ui/ProductImage';
import { closeCart, removeItem, selectCartSubtotalCents, setQuantity } from '../../store/cartSlice';
import { beginCheckout } from '../../store/checkoutSlice';
import { useAppDispatch, useAppSelector } from '../../store/hooks';

/** Drawer lateral del carrito. Accesible: dialog modal, cierre con Escape y con el botón X. */
export function CartDrawer() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const titleId = useId();
  const isOpen = useAppSelector((state) => state.cart.isOpen);
  const items = useAppSelector((state) => state.cart.items);
  const subtotalCents = useAppSelector(selectCartSubtotalCents);

  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dispatch(closeCart());
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [dispatch, isOpen]);

  if (!isOpen) {
    return null;
  }

  const close = () => dispatch(closeCart());

  const goToCheckout = () => {
    if (items.length === 0) {
      return;
    }
    dispatch(beginCheckout({ items: toCheckoutItems(items) }));
    dispatch(closeCart());
  };

  const goToProducts = () => {
    dispatch(closeCart());
    navigate('/products');
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
      <button
        type="button"
        aria-label="Cerrar carrito"
        onClick={close}
        className="absolute inset-0 h-full w-full cursor-pointer bg-black/50 backdrop-blur-sm"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex h-full w-full max-w-md flex-col bg-surface-card shadow-xl"
      >
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <h2 id={titleId} className="font-heading text-xl font-semibold">
            Tu carrito
            {items.length > 0 && (
              <span aria-hidden="true" className="ml-2 text-base font-normal text-ink-muted">
                ({items.reduce((total, item) => total + item.quantity, 0)})
              </span>
            )}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Cerrar carrito"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-200 hover:bg-surface-muted hover:text-ink"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
              <path
                d="M6 6l12 12M18 6L6 18"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        {items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
            <svg
              viewBox="0 0 24 24"
              className="h-14 w-14 text-ink-muted/60"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M3 4h2l2.4 11.2a2 2 0 002 1.6h7.7a2 2 0 001.9-1.5L21 8H6"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="10" cy="20" r="1.4" fill="currentColor" />
              <circle cx="17" cy="20" r="1.4" fill="currentColor" />
            </svg>
            <p className="font-heading text-lg font-semibold">Tu carrito está vacío</p>
            <p className="text-sm text-ink-muted">
              Explora el catálogo y agrega tus productos favoritos.
            </p>
            <Button variant="primary" onClick={goToProducts}>
              Ver productos
            </Button>
          </div>
        ) : (
          <>
            <ul className="flex-1 divide-y divide-line overflow-y-auto px-5">
              {items.map((item) => (
                <li key={item.productId} className="flex gap-3 py-4">
                  <div className="w-20 shrink-0">
                    <ProductImage src={item.imageUrl} alt={item.name} />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-heading text-base font-semibold text-ink">{item.name}</p>
                      <button
                        type="button"
                        onClick={() => dispatch(removeItem(item.productId))}
                        aria-label={`Eliminar ${item.name}`}
                        className="shrink-0 cursor-pointer rounded p-1 text-ink-muted transition-colors duration-200 hover:bg-danger-soft hover:text-danger"
                      >
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden="true">
                          <path
                            d="M4 7h16M9 7V4h6v3m-8 0l1 13h8l1-13"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                    </div>
                    <p className="text-sm text-ink-muted">{formatMoney(item.unitPriceCents)} c/u</p>
                    <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                      <div className="inline-flex items-center rounded-lg border border-line">
                        <button
                          type="button"
                          onClick={() =>
                            dispatch(
                              setQuantity({
                                productId: item.productId,
                                quantity: item.quantity - 1,
                              }),
                            )
                          }
                          aria-label={`Quitar una unidad de ${item.name}`}
                          className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-l-lg text-lg font-semibold text-ink transition-colors duration-200 hover:bg-surface-muted"
                        >
                          −
                        </button>
                        <span
                          className="min-w-8 text-center text-sm font-semibold"
                          aria-label={`Cantidad de ${item.name}`}
                        >
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch(
                              setQuantity({
                                productId: item.productId,
                                quantity: item.quantity + 1,
                              }),
                            )
                          }
                          disabled={item.quantity >= item.stock || item.quantity >= 10}
                          aria-label={`Agregar una unidad de ${item.name}`}
                          className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-r-lg text-lg font-semibold text-ink transition-colors duration-200 hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                      <span className="font-heading text-base font-semibold">
                        {formatMoney(item.unitPriceCents * item.quantity)}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>

            <footer className="flex flex-col gap-3 border-t border-line px-5 py-4">
              <div className="flex items-center justify-between">
                <span className="text-base text-ink-muted">Subtotal</span>
                <span className="font-heading text-xl font-semibold" data-testid="cart-subtotal">
                  {formatMoney(subtotalCents)}
                </span>
              </div>
              <p className="text-xs text-ink-muted">
                El cargo base y el envío se muestran antes de pagar.
              </p>
              <Button variant="accent" fullWidth onClick={goToCheckout}>
                Continuar con el pago
              </Button>
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
