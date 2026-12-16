import { Injectable } from '@nestjs/common';
import type { Product as PrismaProduct } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { Product } from '../domain/product';
import type { ProductRepositoryPort } from '../application/ports/product.repository.port';

export function toProduct(row: PrismaProduct): Product {
  return Product.fromPersistence({
    id: row.id,
    sku: row.sku,
    name: row.name,
    description: row.description,
    imageUrl: row.imageUrl,
    priceCents: Number(row.priceCents),
    stock: row.stock,
    version: row.version,
  });
}

@Injectable()
export class PrismaProductRepository implements ProductRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<Product[]> {
    const rows = await this.prisma.product.findMany({ orderBy: { createdAt: 'asc' } });
    return rows.map(toProduct);
  }

  async findById(id: string): Promise<Product | null> {
    const row = await this.prisma.product.findUnique({ where: { id } });
    return row ? toProduct(row) : null;
  }
}
