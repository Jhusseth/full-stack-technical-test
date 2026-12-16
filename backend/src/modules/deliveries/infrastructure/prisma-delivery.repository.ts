import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import type {
  DeliveryRepositoryPort,
  DeliveryView,
} from '../application/ports/delivery.repository.port';

@Injectable()
export class PrismaDeliveryRepository implements DeliveryRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findByTransactionId(transactionId: string): Promise<DeliveryView | null> {
    const row = await this.prisma.delivery.findUnique({ where: { transactionId } });
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      transactionId: row.transactionId,
      addressLine: row.addressLine,
      city: row.city,
      department: row.department,
      postalCode: row.postalCode,
      notes: row.notes,
      status: row.status,
    };
  }
}
