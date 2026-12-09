// Generates the sample product illustrations in public/images (run: node scripts/make-images.mjs).
import { mkdirSync, writeFileSync } from 'node:fs';

const SHAPES = {
  tee: 'M130 90 L170 70 Q200 95 230 70 L270 90 L330 150 L295 185 L270 165 L270 410 L130 410 L130 165 L105 185 L70 150 Z',
  shirt: 'M130 85 L175 70 L200 100 L225 70 L270 85 L330 160 L295 190 L270 170 L270 415 L130 415 L130 170 L105 190 L70 160 Z M200 100 L200 415',
  jeans: 'M135 70 L265 70 L285 430 L220 430 L200 180 L180 430 L115 430 Z',
  jacket: 'M125 80 L170 65 L200 110 L230 65 L275 80 L330 170 L330 400 L285 400 L280 180 L275 420 L125 420 L120 180 L115 400 L70 400 L70 170 Z M200 110 L200 420',
  sweater: 'M125 85 Q200 115 275 85 L330 160 L320 400 L285 400 L275 190 L275 415 L125 415 L125 190 L115 400 L80 400 L70 160 Z',
  skirt: 'M145 90 L255 90 L310 420 L90 420 Z',
  dress: 'M160 60 L180 60 Q200 90 220 60 L240 60 L250 180 L320 440 L80 440 L150 180 Z',
  hoodie: 'M140 90 Q200 20 260 90 L330 165 L320 405 L285 405 L275 190 L275 415 L125 415 L125 190 L115 405 L80 405 L70 165 Z M160 300 L240 300 L250 360 L150 360 Z',
  tote: 'M110 170 L290 170 L300 420 L100 420 Z M150 170 Q150 80 200 80 Q250 80 250 170',
  beanie: 'M100 330 Q100 120 200 120 Q300 120 300 330 Z M95 330 L305 330 L305 390 L95 390 Z',
  belt: 'M50 230 L350 230 L350 275 L50 275 Z M90 215 L150 215 L150 290 L90 290 Z',
  cap: 'M100 300 Q100 150 200 150 Q300 150 300 300 Z M200 300 L360 300 Q360 330 300 330 L200 330 Z',
};
const COLORS = { black: '#26241f', sand: '#d8c3a0', indigo: '#2f3e66', olive: '#68704a', rust: '#b4532a', plum: '#6b3a55', sage: '#93a48a', grey: '#8f8b85', natural: '#e7dcc6', brown: '#6e4a2f' };
const ITEMS = ['tee-black', 'shirt-sand', 'jeans-indigo', 'jacket-olive', 'sweater-rust', 'skirt-plum', 'dress-sage', 'hoodie-grey', 'tote-natural', 'beanie-rust', 'belt-brown', 'cap-black'];

mkdirSync(new URL('../public/images/', import.meta.url), { recursive: true });
for (const item of ITEMS) {
  const [shape, color] = item.split('-');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><rect width="400" height="500" fill="#efeae2"/><path d="${SHAPES[shape]}" fill="${COLORS[color]}" fill-rule="evenodd" stroke="#1c1b19" stroke-opacity=".25" stroke-width="3" stroke-linejoin="round"/></svg>\n`;
  writeFileSync(new URL(`../public/images/${item}.svg`, import.meta.url), svg);
}
console.log(`${ITEMS.length} images written`);
