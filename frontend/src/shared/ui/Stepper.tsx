export interface StepDefinition {
  id: string;
  label: string;
}

interface StepperProps {
  steps: readonly StepDefinition[];
  current: number;
  className?: string;
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden="true">
      <path
        d="M5 13l4 4L19 7"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Indicador de progreso para procesos multi-paso (guía UX: "Paso X de N").
 * Círculos numerados con ✓ en los pasos completados, conector de color y `aria-current="step"`.
 */
export function Stepper({ steps, current, className = '' }: StepperProps) {
  const active = steps[current - 1];
  return (
    <nav aria-label="Progreso del checkout" className={className}>
      <p className="mb-2 text-center text-sm font-semibold text-ink-muted sm:hidden">
        Paso {current} de {steps.length}
        {active ? ` · ${active.label}` : ''}
      </p>
      <ol className="flex items-start justify-between">
        {steps.map((step, index) => {
          const number = index + 1;
          const isComplete = number < current;
          const isCurrent = number === current;
          return (
            <li
              key={step.id}
              className="flex flex-1 flex-col items-center"
              aria-current={isCurrent ? 'step' : undefined}
            >
              <div className="flex w-full items-center">
                <span
                  aria-hidden="true"
                  className={`h-0.5 flex-1 ${
                    index === 0 ? 'bg-transparent' : number <= current ? 'bg-accent' : 'bg-line'
                  }`}
                />
                <span
                  aria-hidden="true"
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 font-heading text-sm font-semibold transition-colors duration-200 ${
                    isComplete
                      ? 'border-accent bg-accent text-white'
                      : isCurrent
                        ? 'border-accent bg-white text-accent'
                        : 'border-line bg-white text-ink-muted'
                  }`}
                >
                  {isComplete ? <CheckIcon /> : number}
                </span>
                <span
                  aria-hidden="true"
                  className={`h-0.5 flex-1 ${
                    index === steps.length - 1
                      ? 'bg-transparent'
                      : number < current
                        ? 'bg-accent'
                        : 'bg-line'
                  }`}
                />
              </div>
              <span
                className={`mt-2 hidden text-center text-sm font-semibold sm:block ${
                  isCurrent || isComplete ? 'text-ink' : 'text-ink-muted'
                }`}
              >
                {step.label}
                <span className="sr-only">
                  {isComplete ? ' (completado)' : isCurrent ? ' (paso actual)' : ' (pendiente)'}
                </span>
              </span>
              <span className="sr-only sm:hidden">
                {step.label}
                {isComplete ? ' (completado)' : isCurrent ? ' (paso actual)' : ' (pendiente)'}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
