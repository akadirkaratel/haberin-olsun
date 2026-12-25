/** Hilal: dış daireden sağa kaymış küçük bir daire çıkarılır. Rengi yazı renginden alır. */
export function Crescent({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" className={className}>
      <path d="M17.5 3.65A10 10 0 1 0 17.5 20.35A8 8 0 1 1 17.5 3.65Z" />
    </svg>
  );
}
