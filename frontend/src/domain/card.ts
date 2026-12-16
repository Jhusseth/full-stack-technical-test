export type CardBrand = 'VISA' | 'MASTERCARD' | 'AMEX' | 'DINERS' | 'UNKNOWN';

export interface CardInput {
  number: string;
  expMonth: string;
  expYear: string;
  cvc: string;
  cardHolder: string;
}

/** Resultado de tokenizar la tarjeta en el navegador: es lo único que recibe el backend. */
export interface TokenizedCard {
  token: string;
  brand: string | null;
  last4: string | null;
}

export function onlyDigits(value: string | undefined | null): string {
  return (value ?? '').replace(/\D/g, '');
}

/** Detección de marca por IIN; la UI muestra logos para VISA y MasterCard. */
export function detectCardBrand(number: string): CardBrand {
  const digits = onlyDigits(number);
  if (/^4/.test(digits)) {
    return 'VISA';
  }
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(digits)) {
    return 'MASTERCARD';
  }
  if (/^3[47]/.test(digits)) {
    return 'AMEX';
  }
  if (/^3(0[0-5]|[68])/.test(digits)) {
    return 'DINERS';
  }
  return 'UNKNOWN';
}

/** Algoritmo de Luhn para validar el dígito de control del número de tarjeta. */
export function luhnValid(number: string): boolean {
  const digits = onlyDigits(number);
  if (digits.length === 0) {
    return false;
  }
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = digits.charCodeAt(index) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Agrupa los dígitos en bloques de 4 para el input (máximo 19 dígitos). */
export function formatCardNumber(value: string): string {
  const digits = onlyDigits(value).slice(0, 19);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function brandLabel(brand: CardBrand): 'Visa' | 'Mastercard' | null {
  if (brand === 'VISA') {
    return 'Visa';
  }
  if (brand === 'MASTERCARD') {
    return 'Mastercard';
  }
  return null;
}

/** Normaliza la tarjeta al formato que espera el backend (nunca se persiste en el estado). */
export function normalizeCard(card: CardInput): CardInput {
  return {
    number: onlyDigits(card.number),
    expMonth: onlyDigits(card.expMonth).padStart(2, '0'),
    expYear: onlyDigits(card.expYear),
    cvc: onlyDigits(card.cvc),
    cardHolder: card.cardHolder.trim().replace(/\s+/g, ' '),
  };
}
