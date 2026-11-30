export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="6" fill="#382219" />
      <circle cx="12" cy="12" r="4.2" fill="#F4B99E" />
    </svg>
  );
}
