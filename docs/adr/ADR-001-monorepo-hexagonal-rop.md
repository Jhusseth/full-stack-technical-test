# ADR-001 — Monorepo con arquitectura hexagonal y Railway Oriented Programming

- Estado: aceptado
- Fecha: 2026-12-15

## Contexto

La prueba técnica exige lógica de negocio fuera de los controladores, arquitectura hexagonal,
ports & adapters y un manejo explícito de errores funcionales (ROP). El frontend y el backend
comparten el mismo contrato HTTP y se despliegan juntos.

## Decisión

1. **Monorepo** con tres paquetes independientes (`frontend`, `backend`, `e2e`) e `infra` en Terraform.
   Cada paquete tiene su propio `package.json`, lockfile y pipeline.
2. **Backend NestJS** organizado por módulos de negocio (`products`, `customers`, `deliveries`,
   `transactions`, `webhooks`) y, dentro de cada uno, cuatro capas: `domain`, `application`,
   `infrastructure`, `presentation`.
3. Los casos de uso devuelven `ResultAsync<T, DomainError>` (`neverthrow`). Los errores de dominio
   son una unión discriminada; un `switch` exhaustivo los traduce a `ProblemDetail` (RFC 9457).
4. Las reglas de dependencia se verifican en CI con `dependency-cruiser`; el build falla si se rompen.
5. **Frontend React 19** con la misma separación (`domain`, `application/ports`, `application/usecases`,
   `infrastructure`). `features` y `shared/ui` solo dependen de `store` y `application`; el
   *composition root* vive en `app/container.ts`.

## Consecuencias

- Las reglas de negocio se prueban sin base de datos ni HTTP.
- Cambiar de ORM o de pasarela solo toca `infrastructure`.
- Coste: más archivos y algo de ceremonia; se acepta a cambio de testabilidad y claridad.
