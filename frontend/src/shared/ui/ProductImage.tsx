import { useState } from 'react';

interface ProductImageProps {
  src: string | null;
  alt: string;
  className?: string;
  eager?: boolean;
}

/** Imagen de producto con relación de aspecto fija (evita layout shift) y fallback local. */
export function ProductImage({ src, alt, className = '', eager = false }: ProductImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex aspect-[16/10] w-full items-center justify-center rounded-lg bg-surface-muted ${className}`}
        data-testid="product-image-fallback"
      >
        <svg
          viewBox="0 0 64 64"
          className="h-16 w-16 text-ink-muted/60"
          role="img"
          aria-label={alt}
        >
          <rect
            x="8"
            y="14"
            width="48"
            height="36"
            rx="6"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
          />
          <circle cx="24" cy="28" r="4" fill="currentColor" />
          <path
            d="M14 44l12-12 8 8 6-6 10 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      width={640}
      height={400}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setFailed(true)}
      className={`aspect-[16/10] w-full rounded-lg bg-surface-muted object-cover ${className}`}
    />
  );
}
