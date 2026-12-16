import { useEffect } from 'react';
import { formatMoney } from '../../domain/models';
import { Alert } from '../../shared/ui/Alert';
import { Button } from '../../shared/ui/Button';
import { ProductImage } from '../../shared/ui/ProductImage';
import { Spinner } from '../../shared/ui/Spinner';
import { addItem, openCart, removeItem, setQuantity } from '../../store/cartSlice';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { loadCatalogThunk } from '../../store/thunks';

export function ProductsPage() {
  const dispatch = useAppDispatch();
  const { items, listStatus, error } = useAppSelector((state) => state.catalog);
  const cartItems = useAppSelector((state) => state.cart.items);

  useEffect(() => {
    void dispatch(loadCatalogThunk());
  }, [dispatch]);

  if (listStatus === 'idle' || listStatus === 'loading') {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-ink-muted">
        <Spinner className="h-8 w-8" label="Cargando catálogo" />
        <p>Cargando productos…</p>
      </div>
    );
  }

  if (listStatus === 'failed') {
    return (
      <div className="mx-auto max-w-lg">
        <Alert variant="error" title="No pudimos cargar el catálogo" detail={error?.detail}>
          <div className="pt-2">
            <Button variant="secondary" onClick={() => void dispatch(loadCatalogThunk())}>
              Reintentar
            </Button>
          </div>
        </Alert>
      </div>
    );
  }

  return (
    <section aria-labelledby="products-title" className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1
          id="products-title"
          className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl"
        >
          Nuestros productos
        </h1>
        <p className="max-w-2xl text-lg text-ink-muted">
          Agrega tus favoritos al carrito y paga todos juntos en un solo checkout.
        </p>
      </header>

      {items.length === 0 ? (
        <Alert
          variant="info"
          title="No hay productos disponibles"
          detail="Vuelve a intentarlo más tarde."
        />
      ) : (
        <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((product) => {
            const inCart = cartItems.find((line) => line.productId === product.id);
            return (
              <li key={product.id}>
                <article
                  className="card-surface flex h-full flex-col gap-3 p-4 transition-shadow duration-200 hover:shadow-lg"
                  aria-labelledby={`product-${product.id}-name`}
                >
                  <ProductImage src={product.imageUrl} alt={product.name} />
                  <div className="flex flex-1 flex-col gap-1">
                    <div className="flex items-start justify-between gap-2">
                      <h2
                        id={`product-${product.id}-name`}
                        className="font-heading text-lg font-semibold text-ink"
                      >
                        {product.name}
                      </h2>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                          product.available
                            ? 'bg-success-soft text-success'
                            : 'bg-danger-soft text-danger'
                        }`}
                      >
                        {product.available ? `${product.stock} disponibles` : 'Agotado'}
                      </span>
                    </div>
                    {product.description && (
                      <p className="text-sm text-ink-muted">{product.description}</p>
                    )}
                    <p className="mt-auto pt-2 font-heading text-xl font-semibold text-ink">
                      {formatMoney(product.priceCents)}
                    </p>
                  </div>

                  {inCart ? (
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center rounded-lg border border-line">
                        {inCart.quantity <= 1 ? (
                          <button
                            type="button"
                            onClick={() => dispatch(removeItem(product.id))}
                            aria-label={`Quitar ${product.name} del carrito`}
                            className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-l-lg text-lg font-semibold text-ink transition-colors duration-200 hover:bg-surface-muted"
                          >
                            −
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              dispatch(
                                setQuantity({
                                  productId: product.id,
                                  quantity: inCart.quantity - 1,
                                }),
                              )
                            }
                            aria-label={`Quitar una unidad de ${product.name}`}
                            className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-l-lg text-lg font-semibold text-ink transition-colors duration-200 hover:bg-surface-muted"
                          >
                            −
                          </button>
                        )}
                        <span
                          className="min-w-8 text-center text-sm font-semibold"
                          aria-label={`Cantidad de ${product.name} en el carrito`}
                        >
                          {inCart.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch(
                              setQuantity({ productId: product.id, quantity: inCart.quantity + 1 }),
                            )
                          }
                          disabled={inCart.quantity >= product.stock || inCart.quantity >= 10}
                          aria-label={`Agregar una unidad de ${product.name}`}
                          className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-r-lg text-lg font-semibold text-ink transition-colors duration-200 hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                      <Button variant="secondary" onClick={() => dispatch(openCart())}>
                        Ver carrito
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="accent"
                      fullWidth
                      disabled={!product.available}
                      onClick={() => dispatch(addItem({ product }))}
                      aria-label={`Agregar ${product.name} al carrito`}
                    >
                      Agregar al carrito
                    </Button>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
