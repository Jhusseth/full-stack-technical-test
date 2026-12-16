import type { ReactNode } from 'react';

interface BackdropProps {
  title: string;
  children: ReactNode;
}

/** Backdrop bloqueante para el procesamiento del pago: cubre la pantalla e impide interactuar. */
export function Backdrop({ title, children }: BackdropProps) {
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-primary/75 p-4 backdrop-blur-sm"
      role="presentation"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="card-surface w-full max-w-md p-6 text-center shadow-xl sm:p-8"
      >
        {children}
      </div>
    </div>
  );
}
