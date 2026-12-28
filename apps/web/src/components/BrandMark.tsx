interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Official Inkpair paired nib & AI spark mark:
 * Deep Terracotta tile + Sunlit Vellum fountain-pen nib + Luminous Teal paired ink arc & live spark.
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
        <linearGradient id="inkpair-mark-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8C3B2B" />
          <stop offset="55%" stopColor="#6E2517" />
          <stop offset="100%" stopColor="#531A10" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="120" height="120" rx="28" fill="url(#inkpair-mark-bg)" />
      <rect
        x="6"
        y="6"
        width="116"
        height="116"
        rx="26"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.14"
        strokeWidth="1.6"
      />
      <path
        d="M 28 88 C 30 108 66 114 90 92 C 104 78 104 54 92 39"
        fill="none"
        stroke="#5FD3D8"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <g transform="rotate(42 56 62)">
        <path d="M 56.0 23.0 L 53.8 26.5 L 51.6 29.9 L 49.5 33.2 L 47.5 36.4 L 45.7 39.6 L 43.9 42.6 L 42.3 45.7 L 40.9 48.6 L 39.6 51.6 L 38.5 54.5 L 37.7 57.4 L 37.0 60.3 L 36.6 63.2 L 36.5 66.1 L 36.6 69.0 L 37.0 72.0 L 37.5 73.5 L 38.0 74.9 L 38.5 76.2 L 39.0 77.4 L 39.5 78.3 L 40.0 79.0 L 72.0 79.0 L 72.5 78.3 L 73.0 77.4 L 73.5 76.2 L 74.0 74.9 L 74.5 73.5 L 75.0 72.0 L 75.4 69.0 L 75.5 66.1 L 75.4 63.2 L 75.0 60.3 L 74.3 57.4 L 73.5 54.5 L 72.4 51.6 L 71.1 48.6 L 69.7 45.7 L 68.1 42.6 L 66.3 39.6 L 64.5 36.4 L 62.5 33.2 L 60.4 29.9 L 58.2 26.5 Z" fill="#FBF9F5" />
        <polygon points="40.5,84.5 71.5,84.5 69,94.5 43,94.5" fill="#FBF9F5" />
        <line x1="56" y1="22" x2="56" y2="56" stroke="#6E2517" strokeWidth="3.4" />
        <circle cx="56" cy="56" r="6.2" fill="#6E2517" />
      </g>
      <circle cx="90" cy="34" r="10.5" fill="#5FD3D8" />
      <circle cx="90" cy="34" r="4.4" fill="#FBF9F5" />
    </svg>
  );
}
