import { expect, test, type Page } from '@playwright/test';

function uniqueEmail(): string {
  return `e2e+${Date.now()}-${Math.floor(Math.random() * 1_000_000)}@correo.com`;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function addFirstProductToCart(page: Page): Promise<void> {
  await page.goto('/products');
  await expect(page.getByRole('heading', { name: 'Nuestros productos' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', { name: /^Agregar .* al carrito$/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'Tu carrito' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
}

test.describe('Checkout con tarjeta — landing, carrito, stepper, tarjeta, cuotas y resumen', () => {
  test('flujo completo: contacto → entrega → tarjeta → resumen/pago → resultado', async ({ page }) => {
    // Landing con tabs Inicio / Productos
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: /Tu compra, lista en cuatro pasos/ }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole('link', { name: 'Explorar productos' }).click();
    await expect(page.getByRole('heading', { name: 'Nuestros productos' })).toBeVisible();

    // Agregar dos productos distintos desde sus tarjetas
    const addButtons = page.getByRole('button', { name: /^Agregar .* al carrito$/ });
    const productCount = await addButtons.count();
    test.skip(productCount < 2, 'Se necesitan al menos 2 productos en el catálogo para el E2E');
    await addButtons.nth(0).click();
    const drawer = page.getByRole('dialog', { name: 'Tu carrito' });
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: /^Cerrar carrito$/ }).first().click();
    await addButtons.nth(1).click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('cart-subtotal')).toContainText('$');

    // Abrir el modal de checkout (paso 1 de 4)
    await drawer.getByRole('button', { name: 'Continuar con el pago' }).click();
    const modal = page.getByRole('dialog', { name: 'Finalizar compra' });
    await expect(modal).toBeVisible();
    await expect(page.getByText('Paso 1 de 4 · Contacto')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Paso 1: contacto
    await modal.getByRole('button', { name: 'Continuar a entrega' }).click();
    await expect(modal.getByText('Ingresa tu correo electrónico.')).toBeVisible();
    await page.getByLabel('Correo electrónico').fill(uniqueEmail());
    await page.getByLabel('Nombre completo').fill('Ana Pérez');
    await page.getByLabel('Teléfono (opcional)').fill('+573001112233');
    await modal.getByRole('button', { name: 'Continuar a entrega' }).click();

    // Paso 2: entrega
    await expect(page.getByText('Paso 2 de 4 · Entrega')).toBeVisible();
    await page.getByLabel('Dirección').fill('Cra 7 # 45-10');
    await page.getByLabel('Ciudad').fill('Bogotá');
    await page.getByLabel('Departamento').fill('Cundinamarca');
    await page.getByLabel('Código postal').fill('110111');
    await page.getByLabel('Indicaciones (opcional)').fill('Torre 2');
    await modal.getByRole('button', { name: 'Continuar a pago' }).click();

    // Paso 3: datos de la tarjeta con vencimiento único MM/AA, cuotas y detección de marca
    await expect(page.getByText('Paso 3 de 4 · Tarjeta')).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'Datos de la tarjeta' })).toBeVisible();
    await page.getByLabel('Número de tarjeta').fill('4242424242424242');
    await expect(page.getByTestId('card-brand')).toHaveText('Visa');
    await page.getByLabel('Nombre del titular').fill('ANA PEREZ');
    await page.getByLabel('Vencimiento').fill('1230');
    await expect(page.getByLabel('Vencimiento')).toHaveValue('12/30');
    await page.getByLabel('CVC').fill('123');
    await page.getByLabel('Cuotas').selectOption('3');
    await expectNoHorizontalOverflow(page);
    await modal.getByRole('button', { name: 'Continuar al resumen' }).click();

    // Paso 4: resumen (productos + cargo base + envío + tarjeta + cuotas + total) y botón Pagar
    await expect(page.getByText('Paso 4 de 4 · Resumen')).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'Resumen de pago' })).toBeVisible();
    await expect(modal.getByTestId('checkout-total')).toContainText('$');
    await expect(modal.getByText('Cargo base')).toBeVisible();
    await expect(modal.getByText('Envío')).toBeVisible();
    await expect(modal.getByText(/Visa •••• 4242/)).toBeVisible();
    await expect(modal.getByText(/3 cuotas de/)).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await modal.getByRole('button', { name: /Pagar/ }).click();

    // Procesando → resultado verificado por el backend contra la pasarela
    await expect(page.getByRole('heading', { name: '¡Pago aprobado!' })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId('transaction-reference')).toContainText('CHK-');
    await expect(page.getByText('Datos de entrega')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Productos' })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Recarga en el resultado: se recupera del servidor
    await page.reload();
    await expect(page.getByRole('heading', { name: '¡Pago aprobado!' })).toBeVisible();
    await page.getByRole('button', { name: 'Volver a la tienda' }).click();
    await expect(page.getByRole('heading', { name: 'Nuestros productos' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('valida paso a paso y permite volver atrás conservando lo escrito', async ({ page }) => {
    await addFirstProductToCart(page);
    const drawer = page.getByRole('dialog', { name: 'Tu carrito' });
    await drawer.getByRole('button', { name: 'Continuar con el pago' }).click();
    const modal = page.getByRole('dialog', { name: 'Finalizar compra' });
    await expect(modal).toBeVisible();

    await page.getByLabel('Correo electrónico').fill('ana@correo.com');
    await page.getByLabel('Nombre completo').fill('Ana Pérez');
    await modal.getByRole('button', { name: 'Continuar a entrega' }).click();
    await page.getByLabel('Dirección').fill('Cra 7 # 45-10');
    await page.getByLabel('Ciudad').fill('Bogotá');
    await page.getByLabel('Departamento').fill('Cundinamarca');
    await modal.getByRole('button', { name: 'Continuar a pago' }).click();
    await expect(page.getByText('Paso 3 de 4 · Tarjeta')).toBeVisible();
    await expect(modal.getByRole('heading', { name: 'Datos de la tarjeta' })).toBeVisible();

    // Validación de tarjeta vacía
    await modal.getByRole('button', { name: 'Continuar al resumen' }).click();
    await expect(modal.getByText('Ingresa un número de tarjeta válido.')).toBeVisible();

    // Atrás conserva los datos escritos
    await modal.getByRole('button', { name: 'Atrás' }).click();
    await expect(page.getByLabel('Dirección')).toHaveValue('Cra 7 # 45-10');
    await modal.getByRole('button', { name: 'Atrás' }).click();
    await expect(page.getByLabel('Correo electrónico')).toHaveValue('ana@correo.com');
  });
});
