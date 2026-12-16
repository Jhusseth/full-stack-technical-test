import { Injectable } from '@nestjs/common';
import type { Customer as PrismaCustomer } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service';
import { Customer } from '../domain/customer';
import type {
  CustomerRepositoryPort,
  UpsertCustomerData,
  UpsertCustomerResult,
} from '../application/ports/customer.repository.port';

function toCustomer(row: PrismaCustomer): Customer {
  return Customer.fromPersistence({
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    phone: row.phone,
  });
}

@Injectable()
export class PrismaCustomerRepository implements CustomerRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<Customer | null> {
    const row = await this.prisma.customer.findUnique({ where: { id } });
    return row ? toCustomer(row) : null;
  }

  async findByEmail(email: string): Promise<Customer | null> {
    const row = await this.prisma.customer.findUnique({ where: { email } });
    return row ? toCustomer(row) : null;
  }

  async upsertByEmail(data: UpsertCustomerData): Promise<UpsertCustomerResult> {
    const existing = await this.prisma.customer.findUnique({ where: { email: data.email } });
    if (existing) {
      const changed = existing.fullName !== data.fullName || existing.phone !== data.phone;
      const row = changed
        ? await this.prisma.customer.update({
            where: { id: existing.id },
            data: { fullName: data.fullName, phone: data.phone },
          })
        : existing;
      return { customer: toCustomer(row), created: false };
    }
    const row = await this.prisma.customer.create({
      data: { email: data.email, fullName: data.fullName, phone: data.phone },
    });
    return { customer: toCustomer(row), created: true };
  }
}
