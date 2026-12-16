import { HttpException } from '@nestjs/common';
import type { ProblemDetail } from './problem-detail';

/** Excepción que transporta un ProblemDetail ya construido hasta el filtro global. */
export class ProblemDetailException extends HttpException {
  constructor(public readonly problem: ProblemDetail) {
    super(problem, problem.status);
  }
}
