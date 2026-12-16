import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const PRODUCTS = [
  {
    sku: 'AUR-001',
    name: 'Audífonos Aurora Pro',
    description:
      'Audífonos inalámbricos con cancelación activa de ruido, 32 horas de batería y estuche de carga rápida.',
    imageUrl: '/products/aurora-pro.svg',
    priceCents: 25_000_000,
    stock: 12,
  },
  {
    sku: 'TEC-002',
    name: 'Teclado mecánico Nórdico 75',
    description:
      'Teclado mecánico compacto 75 %, switches táctiles, chasis de aluminio anodizado y conexión USB-C.',
    imageUrl: '/products/nordico-75.svg',
    priceCents: 18_900_000,
    stock: 8,
  },
  {
    sku: 'CAF-003',
    name: 'Cafetera de precisión Vela',
    description:
      'Cafetera de goteo con control de temperatura al grado, temporizador programable y jarra térmica de 1 L.',
    imageUrl: '/products/vela.svg',
    priceCents: 32_500_000,
    stock: 5,
  },
  {
    sku: 'LAM-004',
    name: 'Lámpara de escritorio Lumen',
    description:
      'Lámpara LED con temperatura de color ajustable, sensor de luz ambiental y carga inalámbrica integrada.',
    imageUrl: '/products/lumen.svg',
    priceCents: 9_900_000,
    stock: 20,
  },
] as const;

async function main(): Promise<void> {
  for (const product of PRODUCTS) {
    await prisma.product.upsert({
      where: { sku: product.sku },
      update: {
        name: product.name,
        description: product.description,
        imageUrl: product.imageUrl,
        priceCents: BigInt(product.priceCents),
      },
      create: {
        sku: product.sku,
        name: product.name,
        description: product.description,
        imageUrl: product.imageUrl,
        priceCents: BigInt(product.priceCents),
        stock: product.stock,
      },
    });
  }
  process.stdout.write(`Seed listo: ${PRODUCTS.length} productos.\n`);
}

main()
  .catch((error: unknown) => {
    console.error('Error ejecutando el seed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
