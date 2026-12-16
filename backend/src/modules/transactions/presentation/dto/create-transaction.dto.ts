import { ApiHideProperty, ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_ITEMS, MAX_QUANTITY } from '../../domain/transaction';

export class TransactionCustomerDto {
  @ApiProperty({ example: 'cliente@correo.com' })
  @IsEmail()
  @Length(5, 254)
  email!: string;

  @ApiProperty({ example: 'Ana Pérez' })
  @IsString()
  @Length(2, 120)
  fullName!: string;

  @ApiPropertyOptional({ example: '+573001112233' })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9\s-]{7,20}$/)
  phone?: string;
}

export class TransactionDeliveryDto {
  @ApiProperty({ example: 'Cra 7 # 45-10' })
  @IsString()
  @Length(5, 200)
  addressLine!: string;

  @ApiProperty({ example: 'Bogotá' })
  @IsString()
  @Length(2, 80)
  city!: string;

  @ApiProperty({ example: 'Cundinamarca' })
  @IsString()
  @Length(2, 80)
  department!: string;

  @ApiPropertyOptional({ example: '110111' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4,10}$/)
  postalCode?: string;

  @ApiPropertyOptional({ example: 'Torre 2, apto 501' })
  @IsOptional()
  @IsString()
  @Length(0, 255)
  notes?: string;
}

export class TransactionItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  productId!: string;

  @ApiProperty({ minimum: 1, maximum: MAX_QUANTITY, example: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity!: number;

  // Campos de precio que un cliente malicioso podría intentar enviar: se aceptan en el DTO
  // solo para poder ignorarlos; el servidor recalcula siempre desde la base de datos.
  @ApiHideProperty()
  @IsOptional()
  @IsNumber()
  unitPriceCents?: number;

  @ApiHideProperty()
  @IsOptional()
  @IsNumber()
  lineTotalCents?: number;
}

export class CreateTransactionDto {
  @ApiProperty({ type: [TransactionItemDto], minItems: 1, maxItems: MAX_ITEMS })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => TransactionItemDto)
  items!: TransactionItemDto[];

  @ApiProperty({ type: TransactionCustomerDto })
  @ValidateNested()
  @Type(() => TransactionCustomerDto)
  customer!: TransactionCustomerDto;

  @ApiProperty({ type: TransactionDeliveryDto })
  @ValidateNested()
  @Type(() => TransactionDeliveryDto)
  delivery!: TransactionDeliveryDto;

  // Precios a nivel de transacción enviados por un cliente: se ignoran siempre.
  @ApiHideProperty()
  @IsOptional()
  @IsNumber()
  totalCents?: number;

  @ApiHideProperty()
  @IsOptional()
  @IsNumber()
  productAmountCents?: number;
}
