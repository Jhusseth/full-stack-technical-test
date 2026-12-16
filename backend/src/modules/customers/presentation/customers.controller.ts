import { Body, Controller, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { unwrapResult } from '../../../shared/result/unwrap';
import { UpsertCustomerUseCase } from '../application/use-cases/upsert-customer.use-case';
import { presentCustomer, type CustomerResponse } from './customer.presenter';
import { CreateCustomerDto } from './dto/create-customer.dto';

@ApiTags('customers')
@Controller('customers')
export class CustomersController {
  constructor(private readonly upsertCustomer: UpsertCustomerUseCase) {}

  @Post()
  @ApiOperation({ summary: 'Crea o actualiza un cliente por correo electrónico' })
  @ApiResponse({ status: 201, description: 'Cliente creado' })
  @ApiResponse({ status: 200, description: 'Cliente actualizado' })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED (ProblemDetail)' })
  async create(
    @Body() dto: CreateCustomerDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CustomerResponse> {
    const result = await unwrapResult(this.upsertCustomer.execute(dto), request.originalUrl);
    response.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return presentCustomer(result.customer);
  }
}
