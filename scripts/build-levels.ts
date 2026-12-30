/**
 * Emit the editable level JSON documents from their TypeScript authoring sources.
 *
 *   src/levels/frostfall-coast/build.ts -> src/levels/frostfall-coast/level.json
 *   src/levels/lab/lab.ts               -> src/levels/lab/lab.json
 *
 * Usage: npm run levels:build
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFrostfallCoast } from '../src/levels/frostfall-coast/build';
import { buildLab } from '../src/levels/lab/lab';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const targets: { file: string; build: () => unknown }[] = [
  { file: 'src/levels/frostfall-coast/level.json', build: buildFrostfallCoast },
  { file: 'src/levels/lab/lab.json', build: buildLab },
];

for (const t of targets) {
  const json = t.build();
  const out = resolve(root, t.file);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(json, null, 1) + '\n', 'utf8');
  console.log(`wrote ${t.file} (${(JSON.stringify(json).length / 1024).toFixed(1)} KB)`);
}
