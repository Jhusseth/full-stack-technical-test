import { Controller, Get, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { unwrapResult } from '../../../shared/result/unwrap';
import { GetProductUseCase } from '../application/use-cases/get-product.use-case';
import { ListProductsUseCase } from '../application/use-cases/list-products.use-case';
import { presentProduct, type ProductResponse } from './product.presenter';

@ApiTags('products')
@Controller('products')
export class ProductsController {
  constructor(
    private readonly listProducts: ListProductsUseCase,
    private readonly getProduct: GetProductUseCase,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Catálogo de productos con stock disponible' })
  @ApiResponse({ status: 200, description: 'Lista de productos' })
  async list(): Promise<ProductResponse[]> {
    const products = await this.listProducts.execute();
    return products.map(presentProduct);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de un producto' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiResponse({ status: 200, description: 'Producto' })
  @ApiResponse({ status: 404, description: 'PRODUCT_NOT_FOUND (ProblemDetail)' })
  async getById(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Req() request: Request,
  ): Promise<ProductResponse> {
    const product = await unwrapResult(this.getProduct.execute(id), request.originalUrl);
    return presentProduct(product);
  }
}
