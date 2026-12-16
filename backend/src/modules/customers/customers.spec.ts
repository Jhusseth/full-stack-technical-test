import { aCustomer } from '../../../test/factories';
import { UpsertCustomerUseCase } from './application/use-cases/upsert-customer.use-case';
import type { CustomerRepositoryPort } from './application/ports/customer.repository.port';
import { normalizeEmail, validateCustomerInput } from './domain/customer';
import { presentCustomer } from './presentation/customer.presenter';

describe('dominio de clientes', () => {
  it('normaliza el correo', () => {
    expect(normalizeEmail('  Ana@Correo.COM ')).toBe('ana@correo.com');
  });

  it('acepta entradas válidas con y sin teléfono', () => {
    expect(
      validateCustomerInput({ email: 'a@b.co', fullName: 'Ana', phone: '+57 300 111 2233' }),
    ).toEqual({});
    expect(validateCustomerInput({ email: 'a@b.co', fullName: 'Ana' })).toEqual({});
  });

  it('reporta errores por campo', () => {
    const errors = validateCustomerInput({ email: 'mal', fullName: 'A', phone: 'abc' });
    expect(errors.email).toBeDefined();
    expect(errors.fullName).toBeDefined();
    expect(errors.phone).toBeDefined();
    expect(
      validateCustomerInput({ email: `${'a'.repeat(250)}@b.co`, fullName: 'Ana' }).email,
    ).toBeDefined();
  });

  it('Customer expone sus datos y presentCustomer los proyecta', () => {
    const customer = aCustomer();
    expect(customer.id).toBeTruthy();
    expect(customer.email).toBe('ana@correo.com');
    expect(customer.fullName).toBe('Ana Pérez');
    expect(customer.phone).toBe('+573001112233');
    expect(presentCustomer(customer)).toEqual({
      id: customer.id,
      email: 'ana@correo.com',
      fullName: 'Ana Pérez',
      phone: '+573001112233',
    });
  });
});

describe('UpsertCustomerUseCase', () => {
  function build(overrides: Partial<CustomerRepositoryPort> = {}) {
    const repository: CustomerRepositoryPort = {
      findById: jest.fn(),
      findByEmail: jest.fn(),
      upsertByEmail: jest.fn().mockResolvedValue({ customer: aCustomer(), created: true }),
      ...overrides,
    };
    return { useCase: new UpsertCustomerUseCase(repository), repository };
  }

  it('normaliza y delega en el repositorio', async () => {
    const { useCase, repository } = build();
    const result = await useCase.execute({
      email: ' Ana@Correo.com ',
      fullName: ' Ana Pérez ',
      phone: '',
    });
    expect(result.isOk()).toBe(true);
    expect(repository.upsertByEmail).toHaveBeenCalledWith({
      email: 'ana@correo.com',
      fullName: 'Ana Pérez',
      phone: null,
    });
  });

  it('devuelve VALIDATION_FAILED sin tocar el repositorio', async () => {
    const { useCase, repository } = build();
    const result = await useCase.execute({ email: 'no', fullName: '', phone: 'x' });
    expect(result.isErr() && result.error.kind).toBe('VALIDATION_FAILED');
    expect(repository.upsertByEmail).not.toHaveBeenCalled();
  });
});
