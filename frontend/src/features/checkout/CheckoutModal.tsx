import { zodResolver } from '@hookform/resolvers/zod';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { formatMoney } from '../../domain/models';
import { calculateCartTotals } from '../../domain/pricing';
import { toProblem } from '../../infrastructure/http/api-client';
import { Alert } from '../../shared/ui/Alert';
import { Button } from '../../shared/ui/Button';
import { Modal } from '../../shared/ui/Modal';
import { Stepper } from '../../shared/ui/Stepper';
import { setCustomer, setDelivery, setStep } from '../../store/checkoutSlice';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { payTransactionThunk, startCheckoutThunk } from '../../store/thunks';
import { PaymentBackdrop } from './PaymentBackdrop';
import {
  contactDefaults,
  contactSchema,
  deliveryDefaults,
  deliverySchema,
  type ContactValues,
  type DeliveryValues,
} from './schemas';

export const CHECKOUT_STEPS = [
  { id: 'contact', label: 'Contacto' },
  { id: 'delivery', label: 'Entrega' },
  { id: 'payment', label: 'Pago' },
] as const;

interface FieldProps {
  id: string;
  label: string;
  error?: string;
  className?: string;
  children: ReactNode;
}

function Field({ id, label, error, className = '', children }: FieldProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className="field-label">
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Modal de checkout con stepper de 3 pasos:
 *   1) Contacto → 2) Entrega → 3) Resumen y pago (abre el widget de la pasarela).
 * Cada paso valida antes de continuar y "Atrás" conserva lo escrito. Los datos de tarjeta se
 * escriben dentro del widget de la pasarela: esta aplicación nunca los ve ni los persiste.
 */
export function CheckoutModal() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const checkout = useAppSelector((state) => state.checkout);
  const paymentStatus = useAppSelector((state) => state.transaction.paymentStatus);
  const paymentError = useAppSelector((state) => state.transaction.error);

  const [step, setCurrentStep] = useState<number>(() => (checkout.transactionId ? 3 : 1));
  const [rootError, setRootError] = useState<string | null>(null);
  const [showBackdrop, setShowBackdrop] = useState(false);

  const isProcessing = paymentStatus === 'PROCESSING';
  const totals = calculateCartTotals(checkout.items);

  const contactForm = useForm<ContactValues>({
    resolver: zodResolver(contactSchema),
    defaultValues: {
      ...contactDefaults,
      email: checkout.customer?.email ?? '',
      fullName: checkout.customer?.fullName ?? '',
      phone: checkout.customer?.phone ?? '',
    },
    mode: 'onTouched',
  });

  const deliveryForm = useForm<DeliveryValues>({
    resolver: zodResolver(deliverySchema),
    defaultValues: {
      ...deliveryDefaults,
      addressLine: checkout.delivery?.addressLine ?? '',
      city: checkout.delivery?.city ?? '',
      department: checkout.delivery?.department ?? '',
      postalCode: checkout.delivery?.postalCode ?? '',
      notes: checkout.delivery?.notes ?? '',
    },
    mode: 'onTouched',
  });

  const close = () => {
    if (isProcessing) {
      return;
    }
    setShowBackdrop(false);
    dispatch(setStep('CART'));
  };

  const onContactSubmit = contactForm.handleSubmit((values) => {
    const phone = values.phone.trim();
    dispatch(
      setCustomer({
        email: values.email.trim().toLowerCase(),
        fullName: values.fullName.trim(),
        ...(phone ? { phone } : {}),
      }),
    );
    setRootError(null);
    setCurrentStep(2);
  });

  const onDeliverySubmit = deliveryForm.handleSubmit((values) => {
    const postalCode = values.postalCode.trim();
    const notes = values.notes.trim();
    dispatch(
      setDelivery({
        addressLine: values.addressLine.trim(),
        city: values.city.trim(),
        department: values.department.trim(),
        ...(postalCode ? { postalCode } : {}),
        ...(notes ? { notes } : {}),
      }),
    );
    setRootError(null);
    setCurrentStep(3);
  });

  const goBack = () => {
    setRootError(null);
    setCurrentStep((current) => Math.max(1, current - 1));
  };

  const processPayment = async () => {
    setShowBackdrop(true);
    const paid = await dispatch(payTransactionThunk());
    if (paid) {
      navigate('/checkout/result');
    }
  };

  const handlePay = async () => {
    if (!checkout.customer || !checkout.delivery || checkout.items.length === 0) {
      setRootError('Completa tus datos de contacto, entrega y carrito antes de pagar.');
      return;
    }
    setRootError(null);
    try {
      // Crea (o recupera) la transacción PENDING; la respuesta trae la config firmada del widget.
      await dispatch(
        startCheckoutThunk({ customer: checkout.customer, delivery: checkout.delivery }),
      );
    } catch (error) {
      const problem = toProblem(error);
      setRootError(`${problem.title}: ${problem.detail}`);
      return;
    }
    await processPayment();
  };

  const retry = async () => {
    await processPayment();
  };

  return (
    <>
      <Modal title="Finalizar compra" onClose={close} closeDisabled={isProcessing}>
        <Stepper steps={CHECKOUT_STEPS} current={step} className="mb-6" />

        {rootError && (
          <div className="mb-4">
            <Alert variant="error" title="No se pudo continuar" detail={rootError} />
          </div>
        )}

        {step === 1 && (
          <form onSubmit={onContactSubmit} noValidate className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h3 className="font-heading text-lg font-semibold">Datos de contacto</h3>
              <p className="text-sm text-ink-muted">
                Te enviaremos la confirmación de tu compra a este correo.
              </p>
            </div>

            <Field
              id="email"
              label="Correo electrónico"
              error={contactForm.formState.errors.email?.message}
            >
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="cliente@correo.com"
                className="field-input"
                aria-invalid={contactForm.formState.errors.email ? 'true' : undefined}
                aria-describedby={contactForm.formState.errors.email ? 'email-error' : undefined}
                {...contactForm.register('email')}
              />
            </Field>

            <Field
              id="fullName"
              label="Nombre completo"
              error={contactForm.formState.errors.fullName?.message}
            >
              <input
                id="fullName"
                autoComplete="name"
                placeholder="Ana Pérez"
                className="field-input"
                aria-invalid={contactForm.formState.errors.fullName ? 'true' : undefined}
                aria-describedby={
                  contactForm.formState.errors.fullName ? 'fullName-error' : undefined
                }
                {...contactForm.register('fullName')}
              />
            </Field>

            <Field
              id="phone"
              label="Teléfono (opcional)"
              error={contactForm.formState.errors.phone?.message}
            >
              <input
                id="phone"
                type="tel"
                autoComplete="tel"
                placeholder="+57 300 111 2233"
                className="field-input"
                aria-invalid={contactForm.formState.errors.phone ? 'true' : undefined}
                aria-describedby={contactForm.formState.errors.phone ? 'phone-error' : undefined}
                {...contactForm.register('phone')}
              />
            </Field>

            <div className="flex justify-end pt-2">
              <Button type="submit" variant="accent">
                Continuar a entrega
              </Button>
            </div>
          </form>
        )}

        {step === 2 && (
          <form onSubmit={onDeliverySubmit} noValidate className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h3 className="font-heading text-lg font-semibold">Dirección de entrega</h3>
              <p className="text-sm text-ink-muted">¿Dónde quieres recibir tu pedido?</p>
            </div>

            <Field
              id="addressLine"
              label="Dirección"
              error={deliveryForm.formState.errors.addressLine?.message}
            >
              <input
                id="addressLine"
                autoComplete="street-address"
                placeholder="Cra 7 # 45-10"
                className="field-input"
                aria-invalid={deliveryForm.formState.errors.addressLine ? 'true' : undefined}
                aria-describedby={
                  deliveryForm.formState.errors.addressLine ? 'addressLine-error' : undefined
                }
                {...deliveryForm.register('addressLine')}
              />
            </Field>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field id="city" label="Ciudad" error={deliveryForm.formState.errors.city?.message}>
                <input
                  id="city"
                  autoComplete="address-level2"
                  placeholder="Bogotá"
                  className="field-input"
                  aria-invalid={deliveryForm.formState.errors.city ? 'true' : undefined}
                  aria-describedby={deliveryForm.formState.errors.city ? 'city-error' : undefined}
                  {...deliveryForm.register('city')}
                />
              </Field>
              <Field
                id="department"
                label="Departamento"
                error={deliveryForm.formState.errors.department?.message}
              >
                <input
                  id="department"
                  autoComplete="address-level1"
                  placeholder="Cundinamarca"
                  className="field-input"
                  aria-invalid={deliveryForm.formState.errors.department ? 'true' : undefined}
                  aria-describedby={
                    deliveryForm.formState.errors.department ? 'department-error' : undefined
                  }
                  {...deliveryForm.register('department')}
                />
              </Field>
              <Field
                id="postalCode"
                label="Código postal"
                error={deliveryForm.formState.errors.postalCode?.message}
              >
                <input
                  id="postalCode"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  placeholder="110111"
                  className="field-input"
                  aria-invalid={deliveryForm.formState.errors.postalCode ? 'true' : undefined}
                  aria-describedby={
                    deliveryForm.formState.errors.postalCode ? 'postalCode-error' : undefined
                  }
                  {...deliveryForm.register('postalCode')}
                />
              </Field>
            </div>

            <Field
              id="notes"
              label="Indicaciones (opcional)"
              error={deliveryForm.formState.errors.notes?.message}
            >
              <input
                id="notes"
                autoComplete="off"
                placeholder="Torre 2, apto 501"
                className="field-input"
                aria-invalid={deliveryForm.formState.errors.notes ? 'true' : undefined}
                aria-describedby={deliveryForm.formState.errors.notes ? 'notes-error' : undefined}
                {...deliveryForm.register('notes')}
              />
            </Field>

            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={goBack}>
                Atrás
              </Button>
              <Button type="submit" variant="accent">
                Continuar a pago
              </Button>
            </div>
          </form>
        )}

        {step === 3 && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void handlePay();
            }}
            noValidate
            className="flex flex-col gap-5"
          >
            <section aria-labelledby="payment-step-title" className="flex flex-col gap-1">
              <h3 id="payment-step-title" className="font-heading text-lg font-semibold">
                Resumen y pago
              </h3>
              <p className="text-sm text-ink-muted">
                Al pulsar «Pagar» se abrirá la pasarela de pago segura para que ingreses tu tarjeta.
                Tus datos de tarjeta nunca pasan por esta tienda.
              </p>
            </section>

            <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
              <h4 className="font-heading text-base font-semibold">Tu pedido</h4>
              {checkout.items.length === 0 ? (
                <p className="text-sm text-ink-muted">Tu carrito está vacío.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {checkout.items.map((item) => (
                    <li key={item.productId} className="flex justify-between gap-3">
                      <span className="text-ink-muted">
                        {item.name}{' '}
                        <span className="font-semibold text-ink">× {item.quantity}</span>
                      </span>
                      <span className="shrink-0 font-semibold">
                        {formatMoney(item.lineTotalCents)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <dl className="flex flex-col gap-1.5 border-t border-line pt-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Productos</dt>
                  <dd className="font-semibold">{formatMoney(totals.productAmountCents)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Cargo base</dt>
                  <dd className="font-semibold">{formatMoney(totals.baseFeeCents)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Envío</dt>
                  <dd className="font-semibold">{formatMoney(totals.deliveryFeeCents)}</dd>
                </div>
                <div className="mt-1 flex justify-between border-t border-line pt-2 font-heading text-base font-semibold">
                  <dt>Total</dt>
                  <dd data-testid="checkout-total">{formatMoney(totals.totalCents)}</dd>
                </div>
              </dl>
            </div>

            <div className="rounded-lg border border-line bg-surface-muted px-4 py-3 text-sm text-ink-muted">
              <p className="flex items-start gap-2">
                <svg
                  viewBox="0 0 24 24"
                  className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect
                    x="5"
                    y="10"
                    width="14"
                    height="10"
                    rx="2"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                  <path d="M8 10V7a4 4 0 118 0v3" stroke="currentColor" strokeWidth="2" />
                </svg>
                Pago procesado en la pasarela (sandbox): no se realizará ningún cobro real. Usa las
                tarjetas de prueba del sandbox dentro del widget.
              </p>
            </div>

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={goBack} disabled={isProcessing}>
                Atrás
              </Button>
              <Button
                type="submit"
                variant="accent"
                loading={isProcessing}
                disabled={checkout.items.length === 0}
              >
                Pagar {formatMoney(totals.totalCents)}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {showBackdrop && (paymentStatus === 'PROCESSING' || paymentStatus === 'ERROR') && (
        <PaymentBackdrop
          status={paymentStatus}
          error={paymentError}
          onRetry={() => void retry()}
          onDismiss={() => setShowBackdrop(false)}
        />
      )}
    </>
  );
}
