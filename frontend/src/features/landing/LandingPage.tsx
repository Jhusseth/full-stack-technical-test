import { Link } from 'react-router-dom';

const FEATURES = [
  {
    title: 'Elige tus productos',
    description:
      'Explora el catálogo, agrega varios artículos al carrito y ajusta cantidades según el stock disponible en tiempo real.',
    icon: (
      <>
        <path
          d="M4 7h16l-1.5 12h-13L4 7z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M9 7V5a3 3 0 016 0v2"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </>
    ),
  },
  {
    title: 'Completa tus datos en 3 pasos',
    description:
      'Un asistente claro te guía por contacto, entrega y pago. Validas cada paso antes de continuar, sin formularios interminables.',
    icon: (
      <>
        <path
          d="M5 7h14M5 12h14M5 17h9"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="18.5" cy="17" r="2.5" stroke="currentColor" strokeWidth="2" />
      </>
    ),
  },
  {
    title: 'Paga con tarjeta de forma segura',
    description:
      'Validamos la tarjeta en tu dispositivo y solo enviamos un token de un solo uso. Nunca almacenamos los datos de tu tarjeta.',
    icon: (
      <>
        <rect x="3" y="6" width="18" height="13" rx="2.5" stroke="currentColor" strokeWidth="2" />
        <path d="M3 10h18M7 15h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </>
    ),
  },
] as const;

const TRUST = [
  { value: '3 pasos', label: 'para completar tu compra' },
  { value: '0', label: 'datos de tarjeta almacenados' },
  { value: 'TLS 1.2+', label: 'conexión cifrada de extremo a extremo' },
  { value: 'Tiempo real', label: 'stock actualizado al aprobar el pago' },
] as const;

const TESTIMONIALS = [
  {
    quote:
      'Pagué en menos de dos minutos y el stock se actualizó al instante. El paso a paso me dio mucha confianza.',
    name: 'Laura Méndez',
    role: 'Compradora verificada',
  },
  {
    quote:
      'El resumen antes de pagar deja todo claro: producto, envío y total. Sin sorpresas ni cargos escondidos.',
    name: 'Carlos Rojas',
    role: 'Comprador verificado',
  },
  {
    quote:
      'Me gustó que la tarjeta se valida en el momento y que no guardan esos datos. Se siente seguro.',
    name: 'Daniela Torres',
    role: 'Compradora verificada',
  },
] as const;

function StarRow() {
  return (
    <div className="flex gap-0.5 text-accent" role="img" aria-label="5 de 5 estrellas">
      {Array.from({ length: 5 }, (_, index) => (
        <svg
          key={index}
          viewBox="0 0 24 24"
          className="h-4 w-4"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9L12 2.5z" />
        </svg>
      ))}
    </div>
  );
}

/** Mini réplica visual del checkout para el hero (decorativa, sin datos reales). */
function CheckoutPreview() {
  return (
    <div aria-hidden="true" className="relative mx-auto w-full max-w-sm">
      <div className="absolute -left-4 -top-4 h-28 w-28 rounded-2xl bg-accent/15" />
      <div className="absolute -bottom-5 -right-3 h-32 w-32 rounded-full bg-secondary/20" />
      <div className="relative flex flex-col gap-4 rounded-2xl border border-white/10 bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <span className="font-heading text-sm font-semibold text-ink">Finalizar compra</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none">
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
            Pago protegido
          </span>
        </div>

        <ol className="flex items-start justify-between">
          {['Contacto', 'Entrega', 'Pago'].map((label, index) => (
            <li key={label} className="flex flex-1 flex-col items-center gap-1.5">
              <div className="flex w-full items-center">
                <span className={`h-0.5 flex-1 ${index === 0 ? 'bg-transparent' : 'bg-accent'}`} />
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold ${
                    index < 2
                      ? 'border-accent bg-accent text-white'
                      : 'border-accent bg-white text-accent'
                  }`}
                >
                  {index < 2 ? '✓' : '3'}
                </span>
                <span className={`h-0.5 flex-1 ${index === 2 ? 'bg-transparent' : 'bg-line'}`} />
              </div>
              <span className="text-[11px] font-semibold text-ink-muted">{label}</span>
            </li>
          ))}
        </ol>

        <div className="flex flex-col gap-2 rounded-xl bg-surface p-4 text-sm">
          <div className="flex justify-between text-ink-muted">
            <span>Producto</span>
            <span className="font-semibold text-ink">$ 250.000</span>
          </div>
          <div className="flex justify-between text-ink-muted">
            <span>Cargo base</span>
            <span className="font-semibold text-ink">$ 3.000</span>
          </div>
          <div className="flex justify-between text-ink-muted">
            <span>Envío</span>
            <span className="font-semibold text-ink">$ 15.000</span>
          </div>
          <div className="mt-1 flex justify-between border-t border-line pt-2 font-heading font-semibold text-ink">
            <span>Total</span>
            <span>$ 268.000</span>
          </div>
        </div>

        <div className="flex h-11 items-center justify-center rounded-lg bg-accent text-sm font-semibold text-white">
          Pagar $ 268.000
        </div>
      </div>
    </div>
  );
}

export function LandingPage() {
  return (
    <div className="flex flex-col gap-16 sm:gap-20">
      {/* Hero */}
      <section
        aria-labelledby="hero-title"
        className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[1.1fr_0.9fr]"
      >
        <div className="flex flex-col gap-5">
          <span className="inline-flex w-fit items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-sm font-semibold text-accent">
            <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
            Pago seguro · entorno sandbox
          </span>
          <h1
            id="hero-title"
            className="font-heading text-4xl font-semibold leading-tight tracking-tight text-ink sm:text-5xl"
          >
            Tu compra, lista en <span className="text-accent">tres pasos</span>.
          </h1>
          <p className="max-w-xl text-lg text-ink-muted">
            Elige tus productos, agrega al carrito y paga con tarjeta mediante un checkout guiado
            paso a paso. Validamos cada dato antes de continuar y nunca guardamos tu tarjeta.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link
              to="/products"
              className="inline-flex min-h-[48px] cursor-pointer items-center justify-center rounded-lg bg-accent px-6 py-3 text-base font-semibold text-white transition-colors duration-200 hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Explorar productos
            </Link>
            <a
              href="#como-funciona"
              className="inline-flex min-h-[48px] cursor-pointer items-center justify-center rounded-lg border-2 border-primary px-6 py-3 text-base font-semibold text-primary transition-colors duration-200 hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Ver cómo funciona
            </a>
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 pt-1 text-sm text-ink-muted">
            <li className="flex items-center gap-1.5">
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4 text-success"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M5 13l4 4L19 7"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Sin cobros reales en sandbox
            </li>
            <li className="flex items-center gap-1.5">
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4 text-success"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M5 13l4 4L19 7"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Validación de tarjeta en tu dispositivo
            </li>
          </ul>
        </div>
        <CheckoutPreview />
      </section>

      {/* Trust strip */}
      <section
        aria-label="Garantías del checkout"
        className="rounded-2xl bg-primary px-6 py-8 text-white sm:px-8"
      >
        <dl className="grid grid-cols-2 gap-6 lg:grid-cols-4">
          {TRUST.map((item) => (
            <div key={item.label} className="flex flex-col gap-1">
              <dt className="font-heading text-2xl font-semibold text-white">{item.value}</dt>
              <dd className="text-sm text-white/75">{item.label}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Cómo funciona */}
      <section
        id="como-funciona"
        aria-labelledby="how-title"
        className="flex scroll-mt-24 flex-col gap-6"
      >
        <header className="flex max-w-2xl flex-col gap-2">
          <p className="text-sm font-semibold uppercase tracking-wide text-accent">Cómo funciona</p>
          <h2
            id="how-title"
            className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            De la vitrina al pago, sin fricción
          </h2>
          <p className="text-lg text-ink-muted">
            Un flujo pensado para móvil y escritorio, con confirmación visual en cada etapa.
          </p>
        </header>
        <ul className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <li
              key={feature.title}
              className="card-surface flex flex-col gap-3 p-6 transition-shadow duration-200 hover:shadow-lg"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-surface-muted text-primary">
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" aria-hidden="true">
                    {feature.icon}
                  </svg>
                </span>
                <span className="font-heading text-3xl font-semibold text-line" aria-hidden="true">
                  0{index + 1}
                </span>
              </div>
              <h3 className="font-heading text-xl font-semibold">{feature.title}</h3>
              <p className="text-base text-ink-muted">{feature.description}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Testimonios (grid estático, sin rotación automática) */}
      <section aria-labelledby="testimonials-title" className="flex flex-col gap-6">
        <header className="flex max-w-2xl flex-col gap-2">
          <p className="text-sm font-semibold uppercase tracking-wide text-accent">Opiniones</p>
          <h2
            id="testimonials-title"
            className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl"
          >
            Compradores que confiaron en el proceso
          </h2>
        </header>
        <ul className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {TESTIMONIALS.map((testimonial) => (
            <li key={testimonial.name}>
              <figure className="card-surface flex h-full flex-col gap-4 p-6">
                <StarRow />
                <blockquote className="flex-1 text-base text-ink">“{testimonial.quote}”</blockquote>
                <figcaption className="flex flex-col">
                  <span className="font-heading text-base font-semibold text-ink">
                    {testimonial.name}
                  </span>
                  <span className="text-sm text-ink-muted">{testimonial.role}</span>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </section>

      {/* CTA final */}
      <section
        aria-labelledby="cta-title"
        className="flex flex-col items-start gap-4 rounded-2xl border border-accent/25 bg-gradient-to-br from-accent/10 via-surface to-surface p-6 sm:flex-row sm:items-center sm:justify-between sm:p-8"
      >
        <div className="flex flex-col gap-1">
          <h2 id="cta-title" className="font-heading text-2xl font-semibold sm:text-3xl">
            ¿Listo para estrenar algo nuevo?
          </h2>
          <p className="text-base text-ink-muted">
            Arma tu carrito y completa el pago en tres pasos.
          </p>
        </div>
        <Link
          to="/products"
          className="inline-flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-lg bg-primary px-6 py-3 text-base font-semibold text-white transition-colors duration-200 hover:bg-secondary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:w-auto"
        >
          Ir a productos
        </Link>
      </section>
    </div>
  );
}
