import type { CardInput, TokenizedCard } from '../../domain/card';

/**
 * Puerto de tokenización: convierte los datos de la tarjeta en un token llamando directamente a
 * la pasarela con la llave pública. Los datos de tarjeta nunca se envían a nuestro backend.
 */
export interface TokenizeCardPort {
  tokenize(card: CardInput): Promise<TokenizedCard>;
}
