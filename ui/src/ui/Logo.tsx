/* Новый знак SteerKA: рулевое колесо на плитке. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 160 160" role="img" aria-label="SteerKA" class="sr-logo">
      <rect x="4" y="4" width="152" height="152" rx="36" fill="var(--sr-logo-bg)" stroke="var(--sr-logo-edge)" stroke-width="2" />
      <circle cx="80" cy="80" r="41" fill="none" stroke="var(--an-accent)" stroke-width="12" />
      <path d="M39 80h82M80 80v41" fill="none" stroke="var(--an-accent)" stroke-width="11" stroke-linecap="round" />
      <circle cx="80" cy="80" r="11" fill="var(--an-accent)" />
    </svg>
  )
}
