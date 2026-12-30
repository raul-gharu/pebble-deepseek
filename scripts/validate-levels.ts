/**
 * Validate every emitted level JSON document against the schema rules in
 * `src/levels/loader.ts`. Errors fail the command (exit 1); warnings are printed.
 *
 * Usage: npm run validate:levels
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateLevel } from '../src/levels/loader';
import type { LevelJson } from '../src/levels/schema';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = ['src/levels/frostfall-coast/level.json', 'src/levels/lab/lab.json'];

let errors = 0;
let warnings = 0;
for (const rel of files) {
  const abs = resolve(root, rel);
  if (!existsSync(abs)) {
    console.error(`MISSING ${rel} — run "npm run levels:build" first`);
    errors += 1;
    continue;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (err) {
    console.error(`INVALID JSON in ${rel}: ${(err as Error).message}`);
    errors += 1;
    continue;
  }
  const lv = raw as LevelJson;
  const issues = validateLevel(raw);
  const errs = issues.filter((i) => i.level === 'error');
  const warns = issues.filter((i) => i.level === 'warning');
  errors += errs.length;
  warnings += warns.length;
  const summary = `${lv.id ?? '?'} v${lv.schemaVersion ?? '?'}: ${lv.chains?.length ?? 0} chains, ${lv.solids?.length ?? 0} solids, ${lv.gems?.length ?? 0} pebbles, ${lv.enemies?.length ?? 0} enemies, ${lv.hazards?.length ?? 0} hazards, ${lv.checkpoints?.length ?? 0} checkpoints`;
  console.log(`${errs.length ? 'FAIL' : 'OK  '} ${rel} — ${summary}`);
  for (const w of warns) console.log(`  warning: ${w.message}`);
  for (const e of errs) console.error(`  ERROR: ${e.message}`);
}
console.log(`\n${errors} error(s), ${warnings} warning(s)`);
if (errors > 0) process.exit(1);
