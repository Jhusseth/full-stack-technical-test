import { zodResolver } from '@hookform/resolvers/zod';
import { useState, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import {
  brandLabel,
  detectCardBrand,
  formatCardNumber,
  formatExpiry,
  normalizeCard,
  parseExpiry,
  type CardInput,
} from '../../domain/card';
import { formatMoney } from '../../domain/models';
import { calculateCartTotals } from '../../domain/pricing';
import { toProblem } from '../../infrastructure/http/api-client';
import { Alert } from '../../shared/ui/Alert';
import { Button } from '../../shared/ui/Button';
import { Modal } from '../../shared/ui/Modal';
import { Stepper } from '../../shared/ui/Stepper';
import { clearCart } from '../../store/cartSlice';
import { setCustomer, setDelivery, setStep } from '../../store/checkoutSlice';
import { useAppDispatch, useAppSelector } from '../../store/hooks';
import { payTransactionThunk, startCheckoutThunk } from '../../store/thunks';
import { clearPaymentError, paymentFailed, paymentSucceeded } from '../../store/transactionSlice';
import { PaymentBackdrop } from './PaymentBackdrop';
import {
  cardDefaults,
  cardSchema,
  contactDefaults,
  contactSchema,
  deliveryDefaults,
  deliverySchema,
  INSTALLMENT_OPTIONS,
  type CardValues,
  type ContactValues,
  type DeliveryValues,
} from './schemas';

export const CHECKOUT_STEPS = [
  { id: 'contact', label: 'Contacto' },
  { id: 'delivery', label: 'Entrega' },
  { id: 'card', label: 'Tarjeta' },
  { id: 'summary', label: 'Resumen' },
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
 * Modal de checkout con stepper de 4 pasos:
 *   1) Contacto → 2) Entrega → 3) Tarjeta → 4) Resumen con botón "Pagar".
 * Cada paso valida antes de continuar y "Atrás" conserva lo escrito. Los datos de tarjeta viven
 * solo en memoria (estado del componente y de react-hook-form): nunca se persisten en Redux ni
 * en localStorage. Al pagar se tokenizan en el navegador con la llave pública de la pasarela y
 * el backend cobra con el token y su llave privada.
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
  const [card, setCard] = useState<CardInput | null>(null);
  const [installments, setInstallments] = useState<number>(1);

  const isProcessing = paymentStatus === 'PROCESSING';
  const totals = calculateCartTotals(checkout.items);
  const perInstallmentCents = Math.round(totals.totalCents / installments);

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

  const cardForm = useForm<CardValues>({
    resolver: zodResolver(cardSchema),
    defaultValues: cardDefaults,
    mode: 'onTouched',
  });
  const watchedNumber = cardForm.watch('number');
  const detectedBrand = detectCardBrand(watchedNumber);
  const detectedBrandLabel = brandLabel(detectedBrand);

  const close = () => {
    if (isProcessing) {
      return;
    }
    setShowBackdrop(false);
    dispatch(clearPaymentError());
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

  const processPayment = async (cardToCharge: CardInput, installmentsToCharge: number) => {
    if (!checkout.customer || !checkout.delivery || checkout.items.length === 0) {
      setRootError('Completa tus datos de contacto, entrega y carrito antes de pagar.');
      setShowBackdrop(false);
      return;
    }
    setShowBackdrop(true);
    setRootError(null);
    try {
      // Crea (o recupera) la transacción PENDING con Idempotency-Key.
      const transaction = await dispatch(
        startCheckoutThunk({ customer: checkout.customer, delivery: checkout.delivery }),
      );
      if (transaction.status !== 'PENDING') {
        // La transacción ya se procesó (p. ej. reintento tras un timeout): no se cobra de nuevo.
        dispatch(paymentSucceeded(transaction));
        dispatch(clearCart());
        dispatch(setStep('RESULT'));
        navigate('/checkout/result');
        return;
      }
    } catch (error) {
      dispatch(paymentFailed(toProblem(error)));
      return;
    }
    const paid = await dispatch(payTransactionThunk(cardToCharge, installmentsToCharge));
    if (paid) {
      navigate('/checkout/result');
    }
  };

  const onCardSubmit = cardForm.handleSubmit((values) => {
    if (!checkout.customer || !checkout.delivery || checkout.items.length === 0) {
      setRootError('Completa tus datos de contacto, entrega y carrito antes de pagar.');
      return;
    }
    setRootError(null);
    const { expMonth, expYear } = parseExpiry(values.expiry);
    const normalized = normalizeCard({
      number: values.number,
      cardHolder: values.cardHolder,
      cvc: values.cvc,
      expMonth,
      expYear,
    });
    setCard(normalized);
    setInstallments(values.installments);
    dispatch(clearPaymentError());
    setCurrentStep(4);
  });

  const handlePay = () => {
    if (card) {
      void processPayment(card, installments);
    }
  };

  const retry = () => {
    if (card) {
      void processPayment(card, installments);
    }
  };

  const dismissError = () => {
    setShowBackdrop(false);
    dispatch(clearPaymentError());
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
          <form onSubmit={onCardSubmit} noValidate className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h3 className="font-heading text-lg font-semibold">Datos de la tarjeta</h3>
              <p className="text-sm text-ink-muted">
                Pago con tarjeta de crédito. Usa una tarjeta de prueba del sandbox (los datos deben
                cumplir la estructura real: Luhn, vencimiento y CVC).
              </p>
            </div>

            <Field
              id="card-number"
              label="Número de tarjeta"
              error={cardForm.formState.errors.number?.message}
            >
              <div className="relative">
                <Controller
                  control={cardForm.control}
                  name="number"
                  render={({ field }) => (
                    <input
                      id="card-number"
                      inputMode="numeric"
                      autoComplete="cc-number"
                      placeholder="4242 4242 4242 4242"
                      className="field-input pr-24"
                      aria-invalid={cardForm.formState.errors.number ? 'true' : undefined}
                      aria-describedby={
                        cardForm.formState.errors.number ? 'card-number-error' : undefined
                      }
                      name={field.name}
                      ref={field.ref}
                      value={field.value}
                      onBlur={field.onBlur}
                      onChange={(event) => field.onChange(formatCardNumber(event.target.value))}
                    />
                  )}
                />
                {detectedBrandLabel && (
                  <span
                    data-testid="card-brand"
                    aria-label={`${detectedBrandLabel} detectada`}
                    className="pointer-events-none absolute inset-y-0 right-3 flex items-center"
                  >
                    <span
                      className={`rounded-md border px-2 py-0.5 font-heading text-xs font-bold tracking-wide ${
                        detectedBrand === 'VISA'
                          ? 'border-primary/30 bg-primary/10 text-primary'
                          : 'border-accent/40 bg-accent/10 text-ink'
                      }`}
                    >
                      {detectedBrandLabel}
                    </span>
                  </span>
                )}
              </div>
            </Field>

            <Field
              id="card-holder"
              label="Nombre del titular"
              error={cardForm.formState.errors.cardHolder?.message}
            >
              <input
                id="card-holder"
                autoComplete="cc-name"
                placeholder="ANA PEREZ"
                className="field-input"
                aria-invalid={cardForm.formState.errors.cardHolder ? 'true' : undefined}
                aria-describedby={
                  cardForm.formState.errors.cardHolder ? 'card-holder-error' : undefined
                }
                {...cardForm.register('cardHolder')}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field
                id="card-expiry"
                label="Vencimiento"
                error={cardForm.formState.errors.expiry?.message}
              >
                <Controller
                  control={cardForm.control}
                  name="expiry"
                  render={({ field }) => (
                    <input
                      id="card-expiry"
                      inputMode="numeric"
                      autoComplete="cc-exp"
                      placeholder="12/30"
                      maxLength={5}
                      className="field-input"
                      aria-invalid={cardForm.formState.errors.expiry ? 'true' : undefined}
                      aria-describedby={
                        cardForm.formState.errors.expiry ? 'card-expiry-error' : undefined
                      }
                      name={field.name}
                      ref={field.ref}
                      value={field.value}
                      onBlur={field.onBlur}
                      onChange={(event) => field.onChange(formatExpiry(event.target.value))}
                    />
                  )}
                />
              </Field>
              <Field id="card-cvc" label="CVC" error={cardForm.formState.errors.cvc?.message}>
                <input
                  id="card-cvc"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  placeholder="123"
                  maxLength={4}
                  className="field-input"
                  aria-invalid={cardForm.formState.errors.cvc ? 'true' : undefined}
                  aria-describedby={cardForm.formState.errors.cvc ? 'card-cvc-error' : undefined}
                  {...cardForm.register('cvc')}
                />
              </Field>
            </div>

            <Field
              id="card-installments"
              label="Cuotas"
              error={cardForm.formState.errors.installments?.message}
            >
              <select
                id="card-installments"
                className="field-input"
                aria-invalid={cardForm.formState.errors.installments ? 'true' : undefined}
                aria-describedby={
                  cardForm.formState.errors.installments ? 'card-installments-error' : undefined
                }
                {...cardForm.register('installments', { valueAsNumber: true })}
              >
                {INSTALLMENT_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option === 1 ? '1 cuota' : `${option} cuotas`} de{' '}
                    {formatMoney(Math.round(totals.totalCents / option))}
                  </option>
                ))}
              </select>
            </Field>

            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={goBack} disabled={isProcessing}>
                Atrás
              </Button>
              <Button type="submit" variant="accent">
                Continuar al resumen
              </Button>
            </div>
          </form>
        )}

        {step === 4 && card && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h3 className="font-heading text-lg font-semibold">Resumen de pago</h3>
              <p className="text-sm text-ink-muted">Revisa tu pedido antes de pagar.</p>
            </div>

            <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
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
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Tarjeta</dt>
                  <dd className="font-semibold">
                    {brandLabel(detectCardBrand(card.number)) ?? 'Tarjeta'} ••••{' '}
                    {card.number.slice(-4)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Cuotas</dt>
                  <dd className="font-semibold">
                    {installments === 1 ? '1 cuota' : `${installments} cuotas`} de{' '}
                    {formatMoney(perInstallmentCents)}
                  </dd>
                </div>
                <div className="mt-1 flex justify-between border-t border-line pt-2 font-heading text-base font-semibold">
                  <dt>Total</dt>
                  <dd data-testid="checkout-total">{formatMoney(totals.totalCents)}</dd>
                </div>
              </dl>
            </div>

            <div className="rounded-lg border border-line bg-surface-muted px-4 py-3 text-sm text-ink-muted">
              <p>
                Pago procesado en modo sandbox: no se realizará ningún cobro real. Tus datos de
                tarjeta solo se envían a la pasarela para completar el pago y no se almacenan.
              </p>
            </div>

            <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-between">
              <Button variant="ghost" onClick={goBack} disabled={isProcessing}>
                Atrás
              </Button>
              <Button
                variant="accent"
                onClick={handlePay}
                disabled={isProcessing || checkout.items.length === 0}
              >
                Pagar {formatMoney(totals.totalCents)}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {showBackdrop && (
        <PaymentBackdrop
          status={paymentStatus}
          error={paymentError}
          onRetry={retry}
          onDismissError={dismissError}
        />
      )}
    </>
  );
}
