import { z } from 'zod';
import { luhnValid, onlyDigits, parseExpiry } from '../../domain/card';

/** Paso 1 — Datos de contacto. */
export const contactSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Ingresa tu correo electrónico.')
    .email('Ingresa un correo electrónico válido.')
    .max(254, 'El correo no puede superar 254 caracteres.'),
  fullName: z
    .string()
    .trim()
    .min(2, 'El nombre debe tener entre 2 y 120 caracteres.')
    .max(120, 'El nombre debe tener entre 2 y 120 caracteres.'),
  phone: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || /^\+?[0-9\s-]{7,20}$/.test(value),
      'Ingresa un teléfono válido (7 a 20 dígitos).',
    ),
});

export type ContactValues = z.infer<typeof contactSchema>;

export const contactDefaults: ContactValues = {
  email: '',
  fullName: '',
  phone: '',
};

/** Paso 2 — Dirección de entrega. */
export const deliverySchema = z.object({
  addressLine: z
    .string()
    .trim()
    .min(5, 'La dirección debe tener entre 5 y 200 caracteres.')
    .max(200, 'La dirección debe tener entre 5 y 200 caracteres.'),
  city: z
    .string()
    .trim()
    .min(2, 'La ciudad debe tener entre 2 y 80 caracteres.')
    .max(80, 'La ciudad debe tener entre 2 y 80 caracteres.'),
  department: z
    .string()
    .trim()
    .min(2, 'El departamento debe tener entre 2 y 80 caracteres.')
    .max(80, 'El departamento debe tener entre 2 y 80 caracteres.'),
  postalCode: z
    .string()
    .trim()
    .refine(
      (value) => value === '' || /^\d{4,10}$/.test(value),
      'El código postal debe tener entre 4 y 10 dígitos.',
    ),
  notes: z.string().trim().max(255, 'Las notas no pueden superar 255 caracteres.'),
});

export type DeliveryValues = z.infer<typeof deliverySchema>;

export const deliveryDefaults: DeliveryValues = {
  addressLine: '',
  city: '',
  department: '',
  postalCode: '',
  notes: '',
};

/** Comprueba que la fecha de vencimiento (MM/AA o MM/AAAA) no esté en el pasado. */
export function isExpiryInFuture(month: string, year: string, now: Date = new Date()): boolean {
  const monthNumber = Number(onlyDigits(month));
  const yearDigits = onlyDigits(year);
  const fullYear = yearDigits.length === 2 ? 2000 + Number(yearDigits) : Number(yearDigits);
  if (monthNumber < 1 || monthNumber > 12 || !Number.isInteger(fullYear)) {
    return false;
  }
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  return fullYear > currentYear || (fullYear === currentYear && monthNumber >= currentMonth);
}

/** Opciones de cuotas disponibles para pagar con tarjeta. */
export const INSTALLMENT_OPTIONS = [1, 2, 3, 6, 12] as const;

/** Paso 3 — Datos de la tarjeta (estructura real, datos de prueba/sandbox). */
export const cardSchema = z
  .object({
    cardHolder: z
      .string()
      .trim()
      .min(2, 'El nombre del titular debe tener entre 2 y 120 caracteres.')
      .max(120, 'El nombre del titular debe tener entre 2 y 120 caracteres.'),
    number: z.string().refine((value) => {
      const digits = onlyDigits(value);
      return digits.length >= 13 && digits.length <= 19 && luhnValid(digits);
    }, 'Ingresa un número de tarjeta válido.'),
    expiry: z
      .string()
      .trim()
      .refine((value) => {
        const { expMonth } = parseExpiry(value);
        const month = Number(expMonth);
        return /^\d{2}\/\d{2}$/.test(value) && month >= 1 && month <= 12;
      }, 'Vencimiento inválido (MM/AA).'),
    cvc: z
      .string()
      .trim()
      .refine((value) => /^\d{3,4}$/.test(value), 'CVC inválido (3 o 4 dígitos).'),
    installments: z
      .number()
      .int()
      .refine(
        (value) => (INSTALLMENT_OPTIONS as readonly number[]).includes(value),
        'Selecciona una opción de cuotas válida.',
      ),
  })
  .superRefine((values, ctx) => {
    const { expMonth, expYear } = parseExpiry(values.expiry);
    if (
      /^\d{2}\/\d{2}$/.test(values.expiry) &&
      Number(expMonth) >= 1 &&
      Number(expMonth) <= 12 &&
      !isExpiryInFuture(expMonth, expYear)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expiry'],
        message: 'La tarjeta está vencida.',
      });
    }
  });

export type CardValues = z.infer<typeof cardSchema>;

export const cardDefaults: CardValues = {
  cardHolder: '',
  number: '',
  expiry: '',
  cvc: '',
  installments: 1,
};
