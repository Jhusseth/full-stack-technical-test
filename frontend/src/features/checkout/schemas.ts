import { z } from 'zod';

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
