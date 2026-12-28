import type { BoardTemplateId } from "@inkpair/schema";
import type { ReactElement } from "react";

// Keep the gallery independent of the canvas engine and board initialization.
const previews = {
  blank: (
    <g>
      <rect x="34" y="10" width="76" height="44" rx="4" stroke="var(--ink-muted)" strokeDasharray="4 4" />
      <path d="M63 32h18M72 23v18" />
    </g>
  ),
  roadmap: (
    <g>
      <path d="M19 16h106M36 23v25M72 23v25M108 23v25" stroke="var(--border)" />
      {[18, 54, 90, 126].map((x) => <circle key={x} cx={x} cy="16" r="4" fill="var(--secondary-soft)" />)}
      <path d="M18 30h32m26 16h49" strokeWidth="6" />
      <path d="M45 38h37" stroke="var(--primary)" strokeWidth="6" />
    </g>
  ),
  workshop: (
    <g>
      {["secondary", "primary", "success"].map((tone, index) => (
        <g key={tone} transform={`translate(${24 + index * 37} 11)`} stroke={`var(--${tone})`} fill={`var(--${tone}-soft)`}>
          <path d="M0 0h22" />
          <rect y="6" width="22" height="15" rx="2" transform="rotate(-5 11 13)" />
          <rect y="26" width="22" height="15" rx="2" transform="rotate(4 11 33)" />
        </g>
      ))}
    </g>
  ),
  "system-design": (
    <g fill="var(--secondary-soft)">
      <path d="M22 32h13m18 0h10V17h11m25 0h16M63 32v15h11m25 0h16" fill="none" stroke="var(--ink-muted)" />
      <rect x="6" y="25" width="16" height="14" rx="2" />
      <rect x="35" y="25" width="18" height="14" rx="2" />
      <rect x="74" y="10" width="25" height="14" rx="2" />
      <rect x="74" y="40" width="25" height="14" rx="2" />
      <rect x="115" y="10" width="23" height="14" rx="2" stroke="var(--primary)" fill="var(--primary-soft)" />
      <rect x="115" y="40" width="23" height="14" rx="2" stroke="var(--ink-muted)" fill="var(--surface)" />
    </g>
  ),
  "event-bus": (
    <g fill="var(--secondary-soft)">
      <path d="M33 32h23m29 0h11V16h15M96 32v16h15" fill="none" />
      <rect x="9" y="24" width="24" height="16" rx="3" />
      <rect x="56" y="20" width="29" height="24" rx="4" stroke="var(--primary)" fill="var(--primary-soft)" />
      <path d="M62 29h17m-17 6h17" stroke="var(--primary)" />
      <rect x="111" y="8" width="24" height="16" rx="3" />
      <rect x="111" y="40" width="24" height="16" rx="3" />
    </g>
  ),
  raft: (
    <g>
      <path d="M38 17 63 28M38 47l25-11" />
      <circle cx="29" cy="14" r="9" fill="var(--secondary-soft)" />
      <circle cx="29" cy="50" r="9" fill="var(--secondary-soft)" />
      <circle cx="74" cy="32" r="12" stroke="var(--primary)" fill="var(--primary-soft)" />
      <path d="M86 32h16m-5-5 5 5-5 5" />
      <circle cx="117" cy="32" r="10" strokeDasharray="3 3" />
    </g>
  ),
  "reaction-map": (
    <g>
      <path d="M8 42l12-10 11 7m30 3 12-10m39 10 12-10 11 7" />
      <path d="M40 32h14m-4-4 4 4-4 4M86 32h14m-4-4 4 4-4 4" stroke="var(--ink-muted)" />
      <g stroke="var(--primary)" fill="var(--primary-soft)">
        <circle cx="31" cy="39" r="4" />
        <path d="M71 33V18m4 14V18m47 15V18m4 15V18" />
        <circle cx="73" cy="14" r="4" />
        <circle cx="124" cy="14" r="4" />
        <circle cx="135" cy="39" r="4" />
      </g>
    </g>
  ),
  "water-cycle": (
    <g>
      <path d="M55 27a7 7 0 0 1 1-14 12 12 0 0 1 23 0 8 8 0 1 1 6 14Z" fill="var(--secondary-soft)" />
      <path d="M60 33l-3 6m15-6-3 6m15-6-3 6M49 50q6-5 12 0t12 0 12 0 12 0" />
      <path d="M39 43q-14-14 1-26m-8 1 8-1-1 8M104 17q14 14-1 26m8-1-8 1 1-8" stroke="var(--primary)" />
    </g>
  ),
  photosynthesis: (
    <g>
      <circle cx="31" cy="21" r="7" stroke="var(--primary)" fill="var(--primary-soft)" />
      <path d="M31 7v3m0 22v3M17 21h3m22 0h3M21 11l2 2m16 16 2 2m0-20-2 2M23 29l-2 2" stroke="var(--primary)" />
      <path d="M59 46Q48 17 92 11 93 52 59 46Z" stroke="var(--success)" fill="var(--success-soft)" />
      <path d="M51 54 83 21M69 36V25m0 11h12" stroke="var(--success)" />
      <path d="M94 32h14m-4-4 4 4-4 4" />
      <circle cx="119" cy="27" r="5" fill="var(--secondary-soft)" />
      <circle cx="123" cy="39" r="3" fill="var(--secondary-soft)" />
    </g>
  ),
  "fractions-pizza": (
    <g>
      <circle cx="45" cy="32" r="22" />
      <path d="M45 32v22M23 32h22M30 17l30 30M30 47l15-15" />
      <path d="M45 32V10a22 22 0 0 1 22 22Zm0 0 15-15" stroke="var(--primary)" fill="var(--primary-soft)" />
      <path d="M78 28h10m-10 8h10" stroke="var(--ink-muted)" />
      <path d="M99 43V21a22 22 0 0 1 22 22Z" stroke="var(--primary)" fill="var(--primary-soft)" />
    </g>
  )
} satisfies Record<BoardTemplateId, ReactElement>;

export function TemplatePreview({ template }: { template: BoardTemplateId }) {
  return (
    <svg
      className="dash-template-preview"
      viewBox="0 0 144 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {previews[template]}
    </svg>
  );
}
