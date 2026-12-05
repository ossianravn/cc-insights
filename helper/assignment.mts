import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { evidenceCount, evidenceObject, evidenceText } from '../core/evidence.ts';

const staleAfterMs = 86_400_000;

export type CachedAssignment = {
  state: 'observed' | 'stale' | 'missing' | 'empty' | 'unreadable' | 'unavailable' | 'ambiguous';
  match: 'model_org_entrypoint' | 'model_org' | 'model_entrypoint' | 'model' | null;
  marker: string | null;
  cacheAt: number | null;
  environment: string;
  organization: string | null;
  model: string;
  entrypoint: string | null;
  observedAt: number;
};

export function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function configLocation() {
  const override = process.env.CLAUDE_CONFIG_DIR;
  const home = homedir();
  const dir = override && isAbsolute(override) ? resolve(override) : join(home, '.claude');
  return { path: join(override ? dir : home, '.claude.json'), environment: fingerprint(dir),
    available: !override || isAbsolute(override) };
}

export function environmentKey() {
  return configLocation().environment;
}

function cacheEntrypoint(entrypoint: string | null) {
  if (entrypoint === 'terminal') return 'cli';
  if (entrypoint === 'desktop') return 'claude-desktop';
  return entrypoint;
}

function slotMarker(value: unknown): string | null {
  const text = evidenceText(evidenceObject(value)?.atis);
  return text && text.trim() && !/[\x00-\x1f\x7f]/.test(text) ? text : null;
}

export function readCachedAssignment(requestedModel: string, entrypoint: string | null, observedAt: number): CachedAssignment {
  const location = configLocation();
  const model = requestedModel.replace(/\[[^\]]*\]$/, '').trim();
  const surface = cacheEntrypoint(entrypoint);
  const result: CachedAssignment = {
    state: 'missing', match: null, marker: null, cacheAt: null, environment: location.environment,
    organization: null, model, entrypoint: surface, observedAt,
  };
  if (!location.available) return { ...result, state: 'unavailable' };
  let config: Record<string, unknown> | null;
  try {
    const stat = statSync(location.path);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return { ...result, state: 'unreadable' };
    config = evidenceObject(JSON.parse(readFileSync(location.path, 'utf8')));
  } catch (error) {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
      ? result : { ...result, state: 'unreadable' };
  }
  if (!config) return { ...result, state: 'unreadable' };

  const org = evidenceText(evidenceObject(config.oauthAccount)?.organizationUuid);
  const slots = Object.values(evidenceObject(config.clientDataCacheSlots) ?? {}).flatMap(slot => {
    const row = evidenceObject(slot);
    return row && row.model === model && (org === null || row.org === org) ? [row] : [];
  });
  if (!slots.length) return result;
  const sameEntry = surface === null ? [] : slots.filter(slot => slot.entrypoint === surface);
  const eligible = sameEntry.length ? sameEntry : slots;
  result.match = org === null ? (sameEntry.length ? 'model_entrypoint' : 'model')
    : (sameEntry.length ? 'model_org_entrypoint' : 'model_org');
  if (org === null && new Set(eligible.map(slot => evidenceText(slot.org))).size > 1) {
    return { ...result, state: 'ambiguous' };
  }
  const newestTime = eligible.reduce((maximum, slot) => Math.max(maximum, evidenceCount(slot.at) ?? 0), 0);
  const newest = eligible.filter(slot => (evidenceCount(slot.at) ?? 0) === newestTime);
  const slot = newest[0];
  if (!slot) return result;
  const orgEvidence = org ?? evidenceText(slot.org);
  result.organization = orgEvidence === null ? null : fingerprint(orgEvidence);
  result.cacheAt = newestTime || null;
  const markers = new Set(newest.map(candidate => slotMarker(candidate.data)));
  if (markers.size > 1) return { ...result, state: 'ambiguous' };
  const marker = slotMarker(slot.data);
  if (marker === null) {
    const raw = evidenceObject(slot.data)?.atis;
    return { ...result, state: typeof raw === 'string' && !raw.trim() ? 'empty' : 'missing' };
  }
  return {
    ...result, marker,
    state: result.cacheAt !== null && observedAt - result.cacheAt > staleAfterMs ? 'stale' : 'observed',
  };
}
