/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'domain-pure',
      comment: 'domain no puede depender de NestJS, Prisma, infrastructure ni presentation',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/domain' },
      to: {
        path: '^(node_modules/@nestjs|node_modules/@prisma|src/modules/[^/]+/(infrastructure|presentation)|src/shared/(config|origin|logging))',
      },
    },
    {
      name: 'application-pure',
      comment: 'application no puede depender de infrastructure ni presentation',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/application' },
      to: {
        path: '^(node_modules/@prisma|src/modules/[^/]+/(infrastructure|presentation))',
      },
    },
    {
      name: 'infrastructure-no-presentation',
      comment: 'infrastructure nunca importa de presentation',
      severity: 'error',
      from: { path: '^src/modules/[^/]+/infrastructure' },
      to: { path: '^src/modules/[^/]+/presentation' },
    },
    {
      name: 'no-cross-module-repository',
      comment: 'un módulo no accede directamente al infrastructure de otro módulo',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: { path: '^src/modules/(?!$1)[^/]+/infrastructure' },
    },
    {
      name: 'presentation-no-cross-module-usecases',
      comment: 'los controladores usan sus propios casos de uso o puertos compartidos',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/presentation' },
      to: { path: '^src/modules/(?!$1)[^/]+/application/use-cases' },
    },
    {
      name: 'no-circular',
      comment: 'sin dependencias circulares',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'not-to-dev-dep',
      comment: 'el código de producción no importa devDependencies',
      severity: 'error',
      from: { path: '^src', pathNot: '\\.spec\\.ts$' },
      to: { dependencyTypes: ['npm-dev'], path: 'node_modules' },
    },
    {
      name: 'no-orphans',
      comment: 'sin módulos huérfanos',
      severity: 'warn',
      from: { orphan: true, pathNot: ['\\.spec\\.ts$', '\\.d\\.ts$'] },
      to: {},
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['require', 'import', 'default'],
      extensions: ['.ts', '.js'],
    },
  },
};
