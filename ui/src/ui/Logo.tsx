/* Знак splify2 (S-кривая на тёмном скруглённом квадрате) — SteerKA наследует его. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 160 160" role="img" aria-label="SteerKA" class="sr-logo">
      {/* Плоский знак: нейтральная плитка ступенью поверхности и «S» маршрута сплошным акцентом — в обеих темах */}
      <rect x="4" y="4" width="152" height="152" rx="36" fill="var(--sr-logo-bg)" stroke="var(--sr-logo-edge)" stroke-width="2" />
      <path d="M112 34 H78 a22 22 0 0 0 0 44 h4 a22 22 0 0 1 0 44 H44" stroke="var(--an-accent)" stroke-width="16" fill="none" stroke-linecap="round" />
    </svg>
  )
}
