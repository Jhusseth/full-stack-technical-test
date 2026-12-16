import type { Product } from '../../domain/models';
import type { CatalogPort } from '../ports/catalog.port';

export class LoadCatalogUseCase {
  constructor(private readonly catalog: CatalogPort) {}

  list(): Promise<Product[]> {
    return this.catalog.listProducts();
  }

  getById(productId: string): Promise<Product> {
    return this.catalog.getProduct(productId);
  }
}
