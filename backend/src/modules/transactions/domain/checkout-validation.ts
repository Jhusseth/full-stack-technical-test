import { validateCustomerInput, type CustomerInput } from '../../customers/domain/customer';
import { MAX_ITEMS, MAX_QUANTITY } from './transaction';

export interface DeliveryInput {
  addressLine: string;
  city: string;
  department: string;
  postalCode?: string | null;
  notes?: string | null;
}

export interface CartItemInput {
  productId: string;
  quantity: number;
}

export interface CheckoutInput {
  items: CartItemInput[];
  customer: CustomerInput;
  delivery: DeliveryInput;
}

const POSTAL_CODE_PATTERN = /^\d{4,10}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateDeliveryInput(input: DeliveryInput): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  const addressLine = input.addressLine?.trim() ?? '';
  if (addressLine.length < 5 || addressLine.length > 200) {
    errors.addressLine = ['La dirección debe tener entre 5 y 200 caracteres.'];
  }
  const city = input.city?.trim() ?? '';
  if (city.length < 2 || city.length > 80) {
    errors.city = ['La ciudad debe tener entre 2 y 80 caracteres.'];
  }
  const department = input.department?.trim() ?? '';
  if (department.length < 2 || department.length > 80) {
    errors.department = ['El departamento debe tener entre 2 y 80 caracteres.'];
  }
  const postalCode = input.postalCode?.trim();
  if (postalCode && !POSTAL_CODE_PATTERN.test(postalCode)) {
    errors.postalCode = ['El código postal debe tener entre 4 y 10 dígitos.'];
  }
  if (input.notes && input.notes.length > 255) {
    errors.notes = ['Las notas no pueden superar 255 caracteres.'];
  }
  return errors;
}

export function validateCartItems(items: readonly CartItemInput[]): Record<string, string[]> {
  const errors: Record<string, string[]> = {};
  if (!Array.isArray(items) || items.length === 0) {
    errors.items = ['El carrito debe tener al menos un producto.'];
    return errors;
  }
  if (items.length > MAX_ITEMS) {
    errors.items = [`El carrito no puede superar ${MAX_ITEMS} productos distintos.`];
  }
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (typeof item.productId !== 'string' || !UUID_PATTERN.test(item.productId)) {
      errors[`items.${index}.productId`] = ['El identificador del producto no es válido.'];
    } else if (seen.has(item.productId.toLowerCase())) {
      errors[`items.${index}.productId`] = ['El producto está repetido en el carrito.'];
    } else {
      seen.add(item.productId.toLowerCase());
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      errors[`items.${index}.quantity`] = [
        `La cantidad debe ser un entero entre 1 y ${MAX_QUANTITY}.`,
      ];
    }
  });
  return errors;
}

/** Validación de dominio de todo el checkout. La presentación valida además con class-validator. */
export function validateCheckoutInput(input: CheckoutInput): Record<string, string[]> {
  const errors: Record<string, string[]> = { ...validateCartItems(input.items ?? []) };
  for (const [field, messages] of Object.entries(validateCustomerInput(input.customer))) {
    errors[`customer.${field}`] = messages;
  }
  for (const [field, messages] of Object.entries(validateDeliveryInput(input.delivery))) {
    errors[`delivery.${field}`] = messages;
  }
  return errors;
}
