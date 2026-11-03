// Renders the Chalk mark (src/app/Brand.tsx) into the app icons in public/icons.
// Ink #1c1917, strokes #f5f3ef, the crossing stroke runs mint → lavender → peach,
// and a faint lavender glow sits in the top-right corner.
// Run with `npm run icons` after changing the mark.

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const OUT = fileURLToPath(new URL('../public/icons/', import.meta.url));

const defs = `
  <defs>
    <radialGradient id="glow" cx="0.85" cy="0.1" r="0.75">
      <stop offset="0" stop-color="#c8b8e0" stop-opacity="0.32"/>
      <stop offset="1" stop-color="#c8b8e0" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="five" x1="13.5" y1="39.5" x2="50.5" y2="24.5" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#a7e5d3"/>
      <stop offset="0.55" stop-color="#c8b8e0"/>
      <stop offset="1" stop-color="#f4c5a8"/>
    </linearGradient>
  </defs>`;

const strokes = `
  <g stroke="#f5f3ef" stroke-width="4.6" stroke-linecap="round" fill="none">
    <path d="M19 18.5 L18.4 45.5"/>
    <path d="M27.3 18 L27 46"/>
    <path d="M35.6 18.4 L35.4 45.6"/>
    <path d="M43.8 18 L44.2 46"/>
  </g>
  <path d="M13.5 39.5 L50.5 24.5" stroke="url(#five)" stroke-width="4.6" stroke-linecap="round" fill="none"/>`;

/** `rx` 0 gives a full-bleed square for platforms that apply their own mask (iOS, maskable). */
const mark = (rx) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${defs}<rect width="64" height="64" rx="${rx}" fill="#1c1917"/><rect width="64" height="64" rx="${rx}" fill="url(#glow)"/>${strokes}</svg>`;

function png(svg, size, name) {
  const image = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render();
  writeFileSync(OUT + name, image.asPng());
  console.log(`${name.padEnd(24)} ${size}×${size}`);
}

mkdirSync(OUT, { recursive: true });
writeFileSync(OUT + 'favicon.svg', mark(15) + '\n');
console.log('favicon.svg');

// iOS masks the touch icon itself, so it must be an opaque square.
png(mark(0), 180, 'apple-touch-icon.png');
png(mark(15), 192, 'icon-192.png');
png(mark(15), 512, 'icon-512.png');
// The strokes reach 22.3 units from the centre, inside the 25.6-unit (80%) safe zone.
png(mark(0), 512, 'icon-maskable-512.png');
