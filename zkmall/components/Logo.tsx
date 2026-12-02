export function Logo({ size = 22 }: { size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/brand/mark.webp" width={size} height={size} alt="" aria-hidden="true" className="logo-mark" />
  );
}
