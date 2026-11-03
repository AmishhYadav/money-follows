// Renders the Money Follows mark (src/app/Brand.tsx) into the app icons in public/icons.
// An indigo tile with a soft top-left sheen; a white coin with a trail of smaller coins rising
// behind it along an arc (the path the record flight draws).
// Run with `npm run icons` after changing the mark.

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const OUT = fileURLToPath(new URL('../public/icons/', import.meta.url));

const defs = `
  <defs>
    <linearGradient id="bg" x1="8" y1="2" x2="56" y2="62" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#7d7bf2"/>
      <stop offset="0.55" stop-color="#5856d6"/>
      <stop offset="1" stop-color="#3f3db8"/>
    </linearGradient>
    <radialGradient id="sheen" cx="0.3" cy="0.02" r="0.85">
      <stop offset="0" stop-color="#fff" stop-opacity="0.38"/>
      <stop offset="0.6" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
  </defs>`;

const coins = `
  <g fill="#fff">
    <circle cx="15.5" cy="47" r="2.6" opacity="0.5"/>
    <circle cx="22.5" cy="39.5" r="3.5" opacity="0.7"/>
    <circle cx="31" cy="32.5" r="4.6" opacity="0.88"/>
    <circle cx="44" cy="22.5" r="10"/>
  </g>
  <circle cx="44" cy="22.5" r="6.2" fill="none" stroke="#5856d6" stroke-opacity="0.35" stroke-width="1.6"/>`;

/** `rx` 0 gives a full-bleed square for platforms that apply their own mask (iOS, maskable). */
const mark = (rx) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${defs}<rect width="64" height="64" rx="${rx}" fill="url(#bg)"/><rect width="64" height="64" rx="${rx}" fill="url(#sheen)"/>${coins}</svg>`;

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
// The coins reach about 22 units from the centre, inside the 25.6-unit (80%) safe zone.
png(mark(0), 512, 'icon-maskable-512.png');
