import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';

export class PayWithCardDto {
  @ApiProperty({
    description:
      'Token de la tarjeta generado en el navegador con la llave pública de la pasarela (formato tok_…)',
    example: 'tok_test_1234567890abcdef',
  })
  @IsString()
  @MaxLength(255)
  @Matches(/^tok_[A-Za-z0-9_]{4,251}$/, {
    message: 'El token de la tarjeta no es válido.',
  })
  cardToken!: string;
}
