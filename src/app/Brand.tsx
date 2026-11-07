// The Money Follows mark: a coin with a trail of smaller coins rising behind it along an arc,
// the same path the record flight draws when money goes somewhere. Indigo glass tile, white coins.
// scripts/icons.mjs renders the same drawing into the app icons.

import { useId } from 'react';

export function BrandMark({ size = 28, className = '' }: { size?: number; className?: string }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}-bg`} x1="8" y1="2" x2="56" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3fd1c3" />
          <stop offset="0.55" stopColor="#0f8f88" />
          <stop offset="1" stopColor="#0a6661" />
        </linearGradient>
        <radialGradient id={`${id}-sheen`} cx="0.3" cy="0.02" r="0.85">
          <stop offset="0" stopColor="#fff" stopOpacity="0.38" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${id}-bg)`} />
      <rect width="64" height="64" rx="15" fill={`url(#${id}-sheen)`} />
      <g fill="#fff">
        <circle cx="15.5" cy="47" r="2.6" opacity="0.5" />
        <circle cx="22.5" cy="39.5" r="3.5" opacity="0.7" />
        <circle cx="31" cy="32.5" r="4.6" opacity="0.88" />
        <circle cx="44" cy="22.5" r="10" />
      </g>
      <circle cx="44" cy="22.5" r="6.2" fill="none" stroke="#0f8f88" strokeOpacity="0.35" strokeWidth="1.6" />
    </svg>
  );
}
