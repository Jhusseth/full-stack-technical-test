import { aProduct } from '../../../test/factories';
import { ListProductsUseCase } from './application/use-cases/list-products.use-case';
import { GetProductUseCase } from './application/use-cases/get-product.use-case';
import type { ProductRepositoryPort } from './application/ports/product.repository.port';
import { Product } from './domain/product';
import { presentProduct } from './presentation/product.presenter';

describe('Product (dominio)', () => {
  it('expone sus propiedades y calcula disponibilidad de stock', () => {
    const product = aProduct({ stock: 3 });
    expect(product.id).toBeTruthy();
    expect(product.sku).toBe('SKU-1');
    expect(product.name).toBe('Producto de prueba');
    expect(product.description).toBe('Descripción');
    expect(product.imageUrl).toBeNull();
    expect(product.priceCents).toBe(10_000);
    expect(product.stock).toBe(3);
    expect(product.version).toBe(0);
    expect(product.hasStock(3)).toBe(true);
    expect(product.hasStock(4)).toBe(false);
    expect(product.hasStock(0)).toBe(false);
    expect(product.hasStock(-1)).toBe(false);
    expect(product.hasStock(1.5)).toBe(false);
    expect(product.toProps().sku).toBe('SKU-1');
  });

  it('rechaza precios no positivos o no enteros y stock negativo', () => {
    expect(() => aProduct({ priceCents: 0 })).toThrow(/precio/);
    expect(() => aProduct({ priceCents: 10.5 })).toThrow(/precio/);
    expect(() => aProduct({ stock: -1 })).toThrow(/stock/);
    expect(() => aProduct({ stock: 1.2 })).toThrow(/stock/);
  });
});

describe('casos de uso de productos', () => {
  const product = aProduct();
  const repo = (overrides: Partial<ProductRepositoryPort> = {}): ProductRepositoryPort => ({
    findAll: jest.fn().mockResolvedValue([product]),
    findById: jest.fn().mockResolvedValue(product),
    ...overrides,
  });

  it('ListProductsUseCase devuelve el catálogo', async () => {
    const useCase = new ListProductsUseCase(repo());
    await expect(useCase.execute()).resolves.toEqual([product]);
  });

  it('GetProductUseCase devuelve el producto encontrado', async () => {
    const useCase = new GetProductUseCase(repo());
    const result = await useCase.execute(product.id);
    expect(result.isOk()).toBe(true);
    expect(result._unsafeUnwrap().id).toBe(product.id);
  });

  it('GetProductUseCase devuelve PRODUCT_NOT_FOUND', async () => {
    const useCase = new GetProductUseCase(repo({ findById: jest.fn().mockResolvedValue(null) }));
    const result = await useCase.execute('no-existe');
    expect(result.isErr() && result.error).toEqual({
      kind: 'PRODUCT_NOT_FOUND',
      productId: 'no-existe',
    });
  });

  it('presentProduct proyecta la respuesta pública', () => {
    expect(presentProduct(aProduct({ stock: 0 }))).toMatchObject({
      available: false,
      stock: 0,
      priceCents: 10_000,
    });
    expect(presentProduct(product).available).toBe(true);
  });

  it('Product.fromPersistence no comparte la referencia de props', () => {
    const props = aProduct().toProps();
    const clone = Product.fromPersistence(props);
    props.name = 'mutado';
    expect(clone.name).toBe('Producto de prueba');
  });
});
