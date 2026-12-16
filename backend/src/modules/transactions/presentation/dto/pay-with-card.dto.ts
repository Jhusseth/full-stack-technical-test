import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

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

  @ApiPropertyOptional({
    description: 'Número de cuotas con las que se cobra la tarjeta (1 a 36). Por defecto 1.',
    example: 1,
    minimum: 1,
    maximum: 36,
    default: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36)
  installments?: number;
}
