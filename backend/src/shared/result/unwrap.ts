import type { Result, ResultAsync } from 'neverthrow';
import type { DomainError } from './domain-error';
import { domainErrorToProblem } from './problem-detail';
import { ProblemDetailException } from './problem-detail.exception';

/** Convierte un Result en valor o lanza ProblemDetailException (la usa la capa de presentación). */
export function unwrapSync<T>(result: Result<T, DomainError>, instance?: string): T {
  if (result.isErr()) {
    throw new ProblemDetailException(domainErrorToProblem(result.error, instance));
  }
  return result.value;
}

export async function unwrapResult<T>(
  result: ResultAsync<T, DomainError>,
  instance?: string,
): Promise<T> {
  const settled = await result;
  return unwrapSync(settled, instance);
}
