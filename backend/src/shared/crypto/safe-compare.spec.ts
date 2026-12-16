import { hmacSha256Hex, sha256Hex, stableStringify } from './hash';
import { safeEqual } from '../security/safe-compare';

describe('safeEqual', () => {
  it('devuelve true para cadenas idénticas', () => {
    expect(safeEqual('secreto', 'secreto')).toBe(true);
  });

  it('devuelve false para cadenas distintas o de distinta longitud', () => {
    expect(safeEqual('secreto', 'otro')).toBe(false);
    expect(safeEqual('secreto', 'secreto-largo')).toBe(false);
    expect(safeEqual('', 'x')).toBe(false);
  });
});

describe('hash utilities', () => {
  it('sha256Hex es determinista y conoce un vector', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('abc')).toBe(sha256Hex('abc'));
  });

  it('hmacSha256Hex combina secreto y mensaje', () => {
    expect(hmacSha256Hex('s', 'm')).not.toBe(hmacSha256Hex('s', 'm2'));
  });

  it('stableStringify ordena claves y omite undefined', () => {
    expect(stableStringify({ b: 1, a: 2, c: undefined })).toBe('{"a":2,"b":1}');
    expect(stableStringify([1, { z: 1, a: 2 }])).toBe('[1,{"a":2,"z":1}]');
    expect(stableStringify(null)).toBe('null');
    expect(stableStringify('x')).toBe('"x"');
    expect(stableStringify(5)).toBe('5');
  });
});
