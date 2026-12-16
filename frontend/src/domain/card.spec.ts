import {
  brandLabel,
  detectCardBrand,
  formatCardNumber,
  luhnValid,
  normalizeCard,
  onlyDigits,
} from './card';
import { isExpiryInFuture } from '../features/checkout/schemas';

describe('dominio de tarjeta (frontend)', () => {
  it('onlyDigits limpia todo lo que no son dígitos', () => {
    expect(onlyDigits('4242 4242-4242 4242')).toBe('4242424242424242');
    expect(onlyDigits(null)).toBe('');
    expect(onlyDigits(undefined)).toBe('');
  });

  it.each([
    ['4242424242424242', 'VISA'],
    ['4111 1111 1111 1111', 'VISA'],
    ['5555555555554444', 'MASTERCARD'],
    ['2221000000000009', 'MASTERCARD'],
    ['2720990000000006', 'MASTERCARD'],
    ['378282246310005', 'AMEX'],
    ['30569309025904', 'DINERS'],
    ['6011111111111117', 'UNKNOWN'],
    ['', 'UNKNOWN'],
  ])('detectCardBrand(%s) → %s', (number, brand) => {
    expect(detectCardBrand(number)).toBe(brand);
  });

  it.each([
    ['4242424242424242', true],
    ['5555555555554444', true],
    ['4242424242424241', false],
    ['1234567812345678', false],
    ['', false],
  ])('luhnValid(%s) → %s', (number, expected) => {
    expect(luhnValid(number)).toBe(expected);
  });

  it('formatCardNumber agrupa en bloques de 4 y limita a 19 dígitos', () => {
    expect(formatCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(formatCardNumber('4242-4242 abc 42')).toBe('4242 4242 42');
    expect(formatCardNumber('1'.repeat(30))).toBe('1111 1111 1111 1111 111');
  });

  it('brandLabel solo etiqueta VISA y MasterCard', () => {
    expect(brandLabel('VISA')).toBe('Visa');
    expect(brandLabel('MASTERCARD')).toBe('Mastercard');
    expect(brandLabel('AMEX')).toBeNull();
    expect(brandLabel('UNKNOWN')).toBeNull();
  });

  it('normalizeCard deja el formato que espera el backend', () => {
    expect(
      normalizeCard({
        number: '4242 4242 4242 4242',
        expMonth: '5',
        expYear: '2035',
        cvc: '12 3',
        cardHolder: '  Ana   Pérez ',
      }),
    ).toEqual({
      number: '4242424242424242',
      expMonth: '05',
      expYear: '2035',
      cvc: '123',
      cardHolder: 'Ana Pérez',
    });
  });

  it('isExpiryInFuture valida mes/año frente a la fecha actual', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    expect(isExpiryInFuture('12', '2026', now)).toBe(true);
    expect(isExpiryInFuture('11', '2026', now)).toBe(false);
    expect(isExpiryInFuture('01', '27', now)).toBe(true);
    expect(isExpiryInFuture('13', '2027', now)).toBe(false);
    expect(isExpiryInFuture('00', '2027', now)).toBe(false);
    expect(isExpiryInFuture('12', 'abc', now)).toBe(false);
  });
});
