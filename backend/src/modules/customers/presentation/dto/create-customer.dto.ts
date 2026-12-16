import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Length, Matches } from 'class-validator';

export class CreateCustomerDto {
  @ApiProperty({ example: 'cliente@correo.com', maxLength: 254 })
  @IsEmail()
  @Length(5, 254)
  email!: string;

  @ApiProperty({ example: 'Ana Pérez', minLength: 2, maxLength: 120 })
  @IsString()
  @Length(2, 120)
  fullName!: string;

  @ApiPropertyOptional({ example: '+573001112233' })
  @IsOptional()
  @IsString()
  @Matches(/^\+?[0-9\s-]{7,20}$/, { message: 'phone debe ser un teléfono válido' })
  phone?: string;
}
