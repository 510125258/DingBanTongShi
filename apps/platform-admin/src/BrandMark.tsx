export function BrandMark({ size = 38 }: { size?: number }) {
  return (
    <svg viewBox="10 7 76 70" width={size} height={size} aria-hidden="true">
      <circle cx="34" cy="26" r="10" fill="#0e5f54" />
      <path d="M14 72 C14 54 22 44 34 44 C46 44 54 54 54 72 Z" fill="#0e5f54" />
      <circle cx="62" cy="26" r="10" fill="none" stroke="#f25a2b" strokeWidth="5" />
      <path
        d="M42 72 C42 54 50 44 62 44 C74 44 82 54 82 72"
        fill="none"
        stroke="#f25a2b"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}
