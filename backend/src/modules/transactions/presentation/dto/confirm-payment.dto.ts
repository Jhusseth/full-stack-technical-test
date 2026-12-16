import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class ConfirmPaymentDto {
  @ApiProperty({
    description: 'Id de la transacción en la pasarela (lo devuelve el widget al finalizar)',
    minLength: 3,
    maxLength: 64,
  })
  @IsString()
  @Length(3, 64)
  gatewayTransactionId!: string;
}
