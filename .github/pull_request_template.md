## Descripción

<!-- Qué cambia y por qué. Enlaza el issue o la fase del plan si aplica. -->

## Checklist

- [ ] La rama sigue `feat/...`, `fix/...`, `chore/...` y los commits son Conventional Commits.
- [ ] `pnpm run lint`, `format:check`, `typecheck` y `test:coverage` en verde en el paquete tocado.
- [ ] Cobertura ≥ 80 % (líneas, ramas, funciones y sentencias) en frontend y backend.
- [ ] Si toqué backend: `pnpm run test:arch` (dependency-cruiser) en verde y sin lógica en controladores.
- [ ] Si toqué frontend: sin `dangerouslySetInnerHTML`; ningún dato de tarjeta en localStorage, logs ni Redux persistido.
- [ ] Si toqué infraestructura: `terraform fmt -check`, `validate`, `tflint` y `checkov` revisados; sin secretos en el repo.
- [ ] Sin nombres de la pasarela en código, variables ni documentación.
- [ ] Actualicé README/ADR si cambió una decisión de arquitectura o seguridad.

## Evidencia

<!-- Capturas, resultados de cobertura o salida de pruebas. -->
