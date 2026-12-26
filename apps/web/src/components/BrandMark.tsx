interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Official Coframe architectural drafting mark:
 * Deep Terracotta frame + Sunlit Vellum open canvas "C" + live Teal AI spark node.
 */
export function BrandMark({ size = 28, className }: BrandMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 128 128"
      width={size}
      height={size}
      className={className}
      style={{ display: "block", flexShrink: 0 }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="coframe-mark-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8C3B2B" />
          <stop offset="60%" stopColor="#6E2517" />
          <stop offset="100%" stopColor="#531A10" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#coframe-mark-bg)" />
      <rect
        x="5"
        y="5"
        width="118"
        height="118"
        rx="27"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.14"
        strokeWidth="2"
      />
      <path
        d="M 80 34 L 44 34 A 14 14 0 0 0 30 48 L 30 80 A 14 14 0 0 0 44 94 L 84 94 A 14 14 0 0 0 98 80 L 98 56"
        fill="none"
        stroke="#FBF9F5"
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M 52 74 L 74 52"
        fill="none"
        stroke="#FBF9F5"
        strokeOpacity="0.9"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <circle cx="94" cy="34" r="10.5" fill="#5FD3D8" />
      <circle cx="94" cy="34" r="4.5" fill="#FBF9F5" />
    </svg>
  );
}
