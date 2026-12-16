import type { CatalogPort } from '../../application/ports/catalog.port';
import type { Product } from '../../domain/models';
import { apiRequest } from './api-client';

export class HttpCatalogAdapter implements CatalogPort {
  listProducts(): Promise<Product[]> {
    return apiRequest<Product[]>('/products');
  }

  getProduct(id: string): Promise<Product> {
    return apiRequest<Product>(`/products/${encodeURIComponent(id)}`);
  }
}
