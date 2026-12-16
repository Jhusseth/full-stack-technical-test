import { Inject, Injectable } from '@nestjs/common';
import { ResultAsync, errAsync, okAsync } from 'neverthrow';
import type { DomainError } from '../../../../shared/result/domain-error';
import type { Product } from '../../domain/product';
import { PRODUCT_REPOSITORY, type ProductRepositoryPort } from '../ports/product.repository.port';

@Injectable()
export class GetProductUseCase {
  constructor(@Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepositoryPort) {}

  execute(productId: string): ResultAsync<Product, DomainError> {
    return ResultAsync.fromSafePromise(this.products.findById(productId)).andThen((product) =>
      product
        ? okAsync<Product, DomainError>(product)
        : errAsync<Product, DomainError>({ kind: 'PRODUCT_NOT_FOUND', productId }),
    );
  }
}
