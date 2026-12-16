import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class ConfirmPaymentDto {
  @ApiProperty({
    description: 'Id de la transacción en la pasarela con el que se verifica el pago',
    minLength: 3,
    maxLength: 64,
  })
  @IsString()
  @Length(3, 64)
  gatewayTransactionId!: string;
}
