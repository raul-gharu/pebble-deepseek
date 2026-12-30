/**
 * Level registry: the single place the game looks up playable levels.
 * Levels are authored as JSON (see docs/level-authoring.md) and validated on load.
 */
import frostfallRaw from './frostfall-coast/level.json';
import labRaw from './lab/lab.json';
import { buildLevel, LevelValidationError, validateLevel, type BuiltLevel } from './loader';
import type { LevelJson } from './schema';

export interface LevelEntry {
  id: string;
  title: string;
  subtitle: string;
  raw: LevelJson;
  built: BuiltLevel;
  devOnly: boolean;
}

const cache = new Map<string, LevelEntry>();

interface RegistryItem {
  raw: unknown;
  devOnly: boolean;
}

const ITEMS: RegistryItem[] = [
  { raw: frostfallRaw, devOnly: false },
  { raw: labRaw, devOnly: true },
];

/** Build (and cache) a level by id. Throws LevelValidationError when the JSON is invalid. */
export function getLevel(id: string): LevelEntry {
  const hit = cache.get(id);
  if (hit) return hit;
  const item = ITEMS.find((it) => (it.raw as LevelJson).id === id);
  if (!item) throw new Error(`Unknown level id: ${id}`);
  const raw = item.raw as LevelJson;
  const issues = validateLevel(raw);
  const errors = issues.filter((i) => i.level === 'error');
  if (errors.length) throw new LevelValidationError(errors);
  const built = buildLevel(raw);
  const entry: LevelEntry = {
    id: raw.id,
    title: raw.title,
    subtitle: '',
    raw,
    built,
    devOnly: item.devOnly,
  };
  cache.set(id, entry);
  return entry;
}

export function listLevels(includeDev = false): LevelEntry[] {
  return ITEMS.filter((i) => includeDev || !i.devOnly).map((i) => getLevel((i.raw as LevelJson).id));
}

export const LEVEL_FROSTFALL = 'frostfall-coast';
export const LEVEL_LAB = 'lab';

/** Palette key used by the parallax/terrain renderer for a world x position (day → cavern → sunset). */
export function zoneAt(level: LevelJson, x: number): 'coast' | 'cavern' | 'sunset' {
  const p = level.parallax;
  if (p?.sunsetX0 !== undefined && x >= p.sunsetX0) return 'sunset';
  if (p?.cavernX0 !== undefined && p?.cavernX1 !== undefined && x >= p.cavernX0 && x <= p.cavernX1)
    return 'cavern';
  return 'coast';
}
