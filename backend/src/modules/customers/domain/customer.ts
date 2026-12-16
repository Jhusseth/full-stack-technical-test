export interface CustomerProps {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PHONE_PATTERN = /^\+?[0-9\s-]{7,20}$/;

export interface CustomerInput {
  email: string;
  fullName: string;
  phone?: string | null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Reglas de dominio puras para datos de cliente. Devuelve errores por campo. */
export function validateCustomerInput(input: CustomerInput): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const email = input.email?.trim() ?? '';
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    errors.email = ['Ingresa un correo electrónico válido (máximo 254 caracteres).'];
  }
  const fullName = input.fullName?.trim() ?? '';
  if (fullName.length < 2 || fullName.length > 120) {
    errors.fullName = ['El nombre debe tener entre 2 y 120 caracteres.'];
  }
  const phone = input.phone?.trim();
  if (phone && !PHONE_PATTERN.test(phone)) {
    errors.phone = ['El teléfono debe tener entre 7 y 20 dígitos y puede iniciar con +.'];
  }
  return errors;
}

export class Customer {
  private constructor(private readonly props: CustomerProps) {}

  static fromPersistence(props: CustomerProps): Customer {
    return new Customer({ ...props });
  }

  get id(): string {
    return this.props.id;
  }
  get email(): string {
    return this.props.email;
  }
  get fullName(): string {
    return this.props.fullName;
  }
  get phone(): string | null {
    return this.props.phone;
  }
}
