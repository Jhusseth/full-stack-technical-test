import type { Product } from '../../domain/models';

export interface CatalogPort {
  listProducts(): Promise<Product[]>;
  getProduct(id: string): Promise<Product>;
}
