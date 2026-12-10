import { mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../../../', import.meta.url);
const assets = [
  [
    'public/images/products/kissed-by-gods-square-v1.webp',
    'public/products/kissed-by-gods-square-v1.webp',
  ],
  ['public/images/products/supplemint-square-v1.webp', 'public/products/supplemint-square-v1.webp'],
  [
    'public/models/products/kissed-by-gods-study-v1.glb',
    'public/models/kissed-by-gods-study-v1.glb',
  ],
];
for (const [source, target] of assets) {
  // Resolve from the app root; copied assets are derived build inputs.
  const out = new URL('../' + target, new URL('./', import.meta.url));
  await mkdir(fileURLToPath(new URL('./', out)), { recursive: true });
  await copyFile(new URL(source, root), out);
}
console.log('Reused two verified merchant photos and the existing packaging study.');
