/**
 * Versioned localStorage persistence: settings, introSeen and one unfinished run.
 * Every read is validated and falls back to defaults; storage failures (private
 * mode, quota) degrade silently to in-memory operation.
 */
import { SAVE_VERSION, STORAGE_KEYS } from '../config/game';
import type { DifficultyId } from '../config/difficulty';
import { DEFAULT_SETTINGS, sanitizeSettings, type Settings } from './settings';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

/** @internal exposed for tests */
export const _memoryStorage = memoryStorage;

export function detectStorage(): StorageLike {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return memoryStorage();
    const probe = '__pebble_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return memoryStorage();
  }
}

export type RunAnchor = 'spawn' | 'cp1' | 'cp2' | 'chase' | 'arena';
const ANCHORS: RunAnchor[] = ['spawn', 'cp1', 'cp2', 'chase', 'arena'];

export interface RunSnapshot {
  version: number;
  levelId: string;
  contentVersion: string;
  difficulty: DifficultyId;
  anchor: RunAnchor;
  hearts: number;
  /** -1 = unlimited lives (Easy). */
  lives: number;
  score: number;
  /** Collected pebble ids. */
  pebbles: string[];
  /** Collected health pickup ids. */
  health: string[];
  time: number;
  savedAt: number;
}

export class SaveStore {
  constructor(private readonly storage: StorageLike = detectStorage()) {}

  private read(key: string): unknown {
    try {
      const raw = this.storage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }

  private write(key: string, value: unknown): boolean {
    try {
      this.storage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  /** True when valid saved settings exist (so callers can tell a first visit from saved choices). */
  hasSettings(): boolean {
    return this.read(STORAGE_KEYS.settings) !== null;
  }

  loadSettings(): Settings {
    const raw = this.read(STORAGE_KEYS.settings);
    const settings = sanitizeSettings(raw);
    if (raw && typeof raw === 'object' && (raw as { version?: unknown }).version !== settings.version) {
      // Migrated from an older version: keep sanitised values and persist the new shape.
      this.saveSettings(settings);
    }
    return raw ? settings : { ...DEFAULT_SETTINGS };
  }

  saveSettings(settings: Settings): void {
    this.write(STORAGE_KEYS.settings, sanitizeSettings(settings));
  }

  loadIntroSeen(): boolean {
    const raw = this.read(STORAGE_KEYS.intro);
    return !!(raw && typeof raw === 'object' && (raw as { seen?: unknown }).seen === true);
  }

  saveIntroSeen(seen: boolean): void {
    this.write(STORAGE_KEYS.intro, { version: SAVE_VERSION, seen });
  }

  loadRun(): RunSnapshot | null {
    return sanitizeRun(this.read(STORAGE_KEYS.run));
  }

  saveRun(run: Omit<RunSnapshot, 'version' | 'savedAt'>): void {
    this.write(STORAGE_KEYS.run, { ...run, version: SAVE_VERSION, savedAt: Date.now() });
  }

  clearRun(): void {
    try {
      this.storage.removeItem(STORAGE_KEYS.run);
    } catch {
      /* ignore */
    }
  }
}

/** Validate a persisted run snapshot; returns null when absent, stale or malformed. */
export function sanitizeRun(raw: unknown): RunSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== SAVE_VERSION) return null;
  if (typeof r.levelId !== 'string' || typeof r.contentVersion !== 'string') return null;
  if (r.difficulty !== 'standard' && r.difficulty !== 'easy') return null;
  if (!ANCHORS.includes(r.anchor as RunAnchor)) return null;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!num(r.hearts) || !num(r.lives) || !num(r.score) || !num(r.time)) return null;
  if (r.hearts < 1 || r.lives < -1 || r.score < 0 || r.time < 0) return null;
  const ids = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 2000) : [];
  return {
    version: SAVE_VERSION,
    levelId: r.levelId,
    contentVersion: r.contentVersion,
    difficulty: r.difficulty,
    anchor: r.anchor as RunAnchor,
    hearts: Math.min(9, Math.floor(r.hearts)),
    lives: Math.floor(r.lives),
    score: Math.floor(r.score),
    pebbles: ids(r.pebbles),
    health: ids(r.health),
    time: r.time,
    savedAt: num(r.savedAt) ? r.savedAt : 0,
  };
}
