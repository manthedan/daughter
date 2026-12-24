/** Her memory as a moon: it waxes with every character, and when it is full she lets half go. */
export function Moon({ share, size = 40 }: { share: number; size?: number }) {
  const lit = Math.max(0.03, Math.min(1, share));
  const bulge = Math.abs(1 - 2 * lit) * 18;
  return (
    <svg className="moon" width={size} height={size} viewBox="-20 -20 40 40" aria-hidden="true">
      <circle r="18" className="moon-dark" />
      <path className="moon-lit" d={`M0,-18 A18,18 0 0 1 0,18 A${bulge},18 0 0 ${lit > 0.5 ? 1 : 0} 0,-18`} />
    </svg>
  );
}
