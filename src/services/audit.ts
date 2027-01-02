import type { BrainDb } from '../db/connection.js';
import { pendingMigrations, SCHEMA_NOTICE } from '../db/connection.js';
import { goals, projects } from '../db/schema.js';
import { cosine, fromBlob } from './embedder.js';
import { loadEmbeddings } from './embedding-store.js';
import { listKnowledge, listLearnings } from './knowledge.js';
import { scopeKey, type Scoped } from './scope.js';
import type { SchemaPendingContext } from './context.js';

const DAY_MS = 86_400_000;
const MAX_TEXT = 200;

export const STALE_DAYS = 60;
/** Measured with bge-small on live data (Jan 2027): 0.88 gave 7 in-scope pairs, mostly real overlaps; 0.84 gave 37, mostly same-topic. */
export const DUPLICATE_SIMILARITY = 0.88;

type EntryType = 'knowledge' | 'learning';
export interface AuditEntry { type: EntryType; id: number; scope: string; text: string }
export interface StaleFinding extends AuditEntry { ageDays: number; verified: boolean; action: string }
export interface DuplicateFinding { similarity: number; a: AuditEntry; b: AuditEntry; action: string }
export interface NeverUsedFinding extends AuditEntry { ageDays: number; action: string }
export interface ScopeFinding extends AuditEntry { scopeType: string | null; scopeId: string | null; problem: string; action: string }
/** `total` counts every finding; `items` holds the first `limit`. */
export interface AuditSection<T> { total: number; items: T[] }

export interface AuditReport {
  schemaPending: false;
  checked: { knowledge: number; learnings: number; neverVerifiedKnowledge: number; withoutEmbedding: number };
  staleDays: number;
  stale: AuditSection<StaleFinding>;
  nearDuplicates: AuditSection<DuplicateFinding>;
  neverUsed: AuditSection<NeverUsedFinding>;
  inconsistentScopes: AuditSection<ScopeFinding>;
  notes: string[];
}

interface Row extends Scoped {
  type: EntryType; id: number; fullText: string; createdAt: string; checkedAt: string | null; timesUsed: number | null;
}

const entry = (r: Row): AuditEntry => ({
  type: r.type, id: r.id, scope: scopeKey(r),
  text: r.fullText.length > MAX_TEXT ? `${r.fullText.slice(0, MAX_TEXT)}…` : r.fullText,
});

const removeCommand = (r: { type: EntryType; id: number }) =>
  r.type === 'knowledge' ? `brain knowledge invalidate ${r.id}` : `brain learning retire ${r.id}`;

const SCOPE_TYPE_BY_PREFIX: Record<string, string> = { project: 'PROJECT', repo: 'REPOSITORY', goal: 'GOAL' };

function scopeProblem(r: Row, projectIds: Set<string>, goalIds: Set<string>): { problem: string; action: string } | null {
  const rewrite = `Add the entry again with the correct scope, then, if the user approves, run: ${removeCommand(r)}`;
  const type = r.scopeType?.toUpperCase();
  if (r.scopeId) {
    const i = r.scopeId.indexOf(':');
    const prefix = r.scopeId.slice(0, i);
    const id = r.scopeId.slice(i + 1);
    if (prefix === 'project' && !projectIds.has(id)) return { problem: `Project "${id}" is not registered`, action: `Register the project (brain project add), or: ${rewrite}` };
    if (prefix === 'goal' && !goalIds.has(id)) return { problem: `Goal "${id}" does not exist`, action: rewrite };
    const expected = SCOPE_TYPE_BY_PREFIX[prefix];
    if (expected && type !== expected) return { problem: `Scope type ${r.scopeType ?? '(none)'} does not match scope ID ${r.scopeId}`, action: rewrite };
  } else if (type && type !== 'GLOBAL') {
    return { problem: `Scope type ${r.scopeType} has no scope ID, so no project or goal shows it first`, action: rewrite };
  }
  if (!r.scopeType) return { problem: 'No scope type', action: `The Brain treats it as GLOBAL. Keep it if it applies everywhere. If not: ${rewrite}` };
  if (r.scopeType !== type) return { problem: `Scope type "${r.scopeType}" is not upper case`, action: `No action needed: the Brain reads it as ${type}. Use ${type} for new entries.` };
  return null;
}

/** Report memory entries that need attention. Read-only: it never writes, embeds or migrates. */
export function auditMemory(db: BrainDb, opts: {
  model: string; staleDays?: number; minSimilarity?: number; limit?: number; now?: Date;
}): AuditReport | SchemaPendingContext {
  if (pendingMigrations(db) > 0) return { schemaPending: true, notice: SCHEMA_NOTICE };
  const staleDays = opts.staleDays ?? STALE_DAYS;
  const floor = opts.minSimilarity ?? DUPLICATE_SIMILARITY;
  const limit = opts.limit ?? 20;
  if (!Number.isFinite(staleDays) || staleDays < 0) throw new Error('staleDays must be a number of 0 or more');
  if (!Number.isInteger(limit) || limit < 0) throw new Error('limit must be a whole number of 0 or more');
  const nowMs = (opts.now ?? new Date()).getTime();
  const age = (iso: string) => Math.floor((nowMs - Date.parse(iso)) / DAY_MS);
  const section = <T>(items: T[]): AuditSection<T> => ({ total: items.length, items: items.slice(0, limit) });

  const rows: Row[] = [
    ...listKnowledge(db).map((k): Row => ({
      type: 'knowledge', id: k.id, fullText: k.statement, scopeType: k.scopeType, scopeId: k.scopeId,
      createdAt: k.createdAt, checkedAt: k.lastVerifiedAt, timesUsed: null,
    })),
    ...listLearnings(db).map((l): Row => ({
      type: 'learning', id: l.id, fullText: l.learning, scopeType: l.scopeType, scopeId: l.scopeId,
      createdAt: l.createdAt, checkedAt: l.lastUsedAt, timesUsed: l.timesUsed,
    })),
  ];

  // For a learning, "marked useful" is its verification.
  const stale = rows
    .map(r => ({ r, ageDays: age(r.checkedAt ?? r.createdAt) }))
    .filter(x => x.ageDays >= staleDays)
    .sort((a, b) => b.ageDays - a.ageDays)
    .map(({ r, ageDays }): StaleFinding => ({
      ...entry(r), ageDays, verified: r.checkedAt !== null,
      action: `Check it. If it is still true, run: brain ${r.type === 'knowledge' ? 'knowledge verify' : 'learning useful'} ${r.id}. If not, and the user approves, run: ${removeCommand(r)}`,
    }));

  const neverUsed = rows
    .filter(r => r.timesUsed === 0)
    .map(r => ({ r, ageDays: age(r.createdAt) }))
    .sort((a, b) => b.ageDays - a.ageDays)
    .map(({ r, ageDays }): NeverUsedFinding => ({
      ...entry(r), ageDays,
      action: ageDays >= staleDays
        ? `Run brain learning useful ${r.id} if it helped. If it has no value, and the user approves, run: ${removeCommand(r)}`
        : `Keep it for now: it is newer than ${staleDays} days. Run brain learning useful ${r.id} when it helps.`,
    }));

  const vectors = new Map<string, Float32Array>();
  for (const e of loadEmbeddings(db, opts.model)) {
    if (e.sourceType === 'knowledge' || e.sourceType === 'learning') vectors.set(`${e.sourceType}:${e.sourceId}`, fromBlob(e.vector));
  }
  const prepared = rows.map(r => ({
    r, key: scopeKey(r), vec: vectors.get(`${r.type}:${r.id}`), norm: r.fullText.trim().toLowerCase().replace(/\s+/g, ' '),
  }));
  const duplicates: DuplicateFinding[] = [];
  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const a = prepared[i]!, b = prepared[j]!;
      // The same fact in two different projects ("Language: python") is not a duplicate.
      if (a.key !== b.key && a.key !== 'global' && b.key !== 'global') continue;
      const sim = a.norm === b.norm ? 1 : a.vec && b.vec ? cosine(a.vec, b.vec) : 0;
      if (sim < floor) continue;
      duplicates.push({
        similarity: Math.round(sim * 1000) / 1000, a: entry(a.r), b: entry(b.r),
        action: `Compare them. If one covers both, and the user approves, run one of: ${removeCommand(a.r)} | ${removeCommand(b.r)}`,
      });
    }
  }
  duplicates.sort((x, y) => y.similarity - x.similarity);

  const projectIds = new Set(db.select({ id: projects.id }).from(projects).all().map(p => p.id));
  const goalIds = new Set(db.select({ id: goals.id }).from(goals).all().map(g => g.id));
  const scopes = rows.flatMap((r): ScopeFinding[] => {
    const p = scopeProblem(r, projectIds, goalIds);
    return p ? [{ ...entry(r), scopeType: r.scopeType, scopeId: r.scopeId, ...p }] : [];
  });

  const withoutEmbedding = prepared.filter(p => !p.vec).length;
  const notes = ['This report changes nothing. Retire or invalidate an entry only after the user approves that entry.'];
  if (withoutEmbedding > 0) {
    notes.push(`${withoutEmbedding} entries have no embedding, so only exact text matches were found for them. Run: brain embed reindex`);
  }
  return {
    schemaPending: false,
    checked: {
      knowledge: rows.filter(r => r.type === 'knowledge').length,
      learnings: rows.filter(r => r.type === 'learning').length,
      neverVerifiedKnowledge: rows.filter(r => r.type === 'knowledge' && !r.checkedAt).length,
      withoutEmbedding,
    },
    staleDays,
    stale: section(stale),
    nearDuplicates: section(duplicates),
    neverUsed: section(neverUsed),
    inconsistentScopes: section(scopes),
    notes,
  };
}
