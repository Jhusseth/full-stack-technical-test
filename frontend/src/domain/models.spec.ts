import { formatMoney, isProblemDetail, isTerminalStatus } from './models';

describe('models', () => {
  it('isTerminalStatus distingue PENDING del resto', () => {
    expect(isTerminalStatus('PENDING')).toBe(false);
    expect(isTerminalStatus('APPROVED')).toBe(true);
    expect(isTerminalStatus('DECLINED')).toBe(true);
    expect(isTerminalStatus('ERROR')).toBe(true);
    expect(isTerminalStatus('VOIDED')).toBe(true);
  });

  it('isProblemDetail valida la forma mínima', () => {
    expect(isProblemDetail({ title: 'x', detail: 'y', status: 400 })).toBe(true);
    expect(isProblemDetail({ title: 'x', detail: 'y' })).toBe(false);
    expect(isProblemDetail(null)).toBe(false);
    expect(isProblemDetail('texto')).toBe(false);
    expect(isProblemDetail({ title: 1, detail: 'y', status: 400 })).toBe(false);
  });

  it('formatMoney formatea centavos COP sin decimales', () => {
    const formatted = formatMoney(25_000_000);
    expect(formatted).toContain('250.000');
    expect(formatted).not.toContain('250.000,00');
    expect(formatMoney(26_800_000, 'COP')).toContain('268.000');
  });

  it('formatMoney usa un fallback si la moneda no es válida para Intl', () => {
    expect(formatMoney(1_000_000, 'NO_EXISTE')).toBe('$ 10.000');
  });
});
