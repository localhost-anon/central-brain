import type { BrainDb } from '../db/connection.js';
import { failures, failureSolutions } from '../db/schema.js';
import { listDecisions } from './decisions.js';
import type { Embedder } from './embedder.js';
import { goalProjectMap, type GoalProjectRef } from './goal-project.js';
import { listGoals } from './goals.js';
import { hybridSearch } from './hybrid-search.js';
import { listKnowledge, listLearnings } from './knowledge.js';
import { listProjects } from './projects.js';
import { isGlobalScope } from './scope.js';
import { search } from './search.js';

export const MEMORY_TYPES = ['learning', 'knowledge', 'decision', 'failure'] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];
export const isMemoryType = (v: unknown): v is MemoryType => (MEMORY_TYPES as readonly unknown[]).includes(v);

export interface MemoryFix { text: string; verdict: string | null; createdAt: string }
export interface MemoryEntry {
  type: MemoryType; id: number; text: string; createdAt: string;
  project: GoalProjectRef | null;
  /** True when the entry applies to every project. False for one that only lacks a project. */
  global: boolean;
  goal: { id: string; title: string } | null;
  timesUsed?: number; trigger?: string | null;                  // learning
  category?: string | null; confidence?: number;                // knowledge
  reason?: string | null; alternatives?: string | null;         // decision
  resolved?: boolean; resolutionNote?: string | null; fixes?: MemoryFix[];   // failure
}

/** Every entry that agents can recall: retired learnings and superseded or invalid knowledge are left out. */
function allEntries(db: BrainDb): MemoryEntry[] {
  const names = new Map(listProjects(db).map(p => [p.id, p.name]));
  const goals = new Map(listGoals(db).map(g => [g.id, g.title]));
  const goalProjects = goalProjectMap(db);
  const place = (scopeId: string | null, goalId: string | null = null) => {
    const gid = goalId ?? (scopeId?.startsWith('goal:') ? scopeId.slice(5) : null);
    const pid = scopeId?.startsWith('project:') ? scopeId.slice(8) : null;
    return {
      project: pid ? { id: pid, name: names.get(pid) ?? pid } : (gid && goalProjects.get(gid)) || null,
      goal: gid && goals.has(gid) ? { id: gid, title: goals.get(gid)! } : null,
    };
  };
  const fixes = new Map<number, MemoryFix[]>();
  for (const s of db.select().from(failureSolutions).all()) {
    const list = fixes.get(s.failureId) ?? [];
    list.push({ text: s.solution, verdict: s.verdict ?? (s.successful ? 'verified' : null), createdAt: s.createdAt });
    fixes.set(s.failureId, list);
  }
  return [
    ...listLearnings(db).map(l => ({
      type: 'learning' as const, id: l.id, text: l.learning, createdAt: l.createdAt, ...place(l.scopeId),
      global: isGlobalScope(l), timesUsed: l.timesUsed, trigger: l.trigger,
    })),
    ...listKnowledge(db).map(k => ({
      type: 'knowledge' as const, id: k.id, text: k.statement, createdAt: k.createdAt, ...place(k.scopeId),
      global: isGlobalScope(k), category: k.category, confidence: k.confidence,
    })),
    ...listDecisions(db).map(d => ({
      type: 'decision' as const, id: d.id, text: d.decision, createdAt: d.createdAt, ...place(d.scopeId, d.goalId),
      global: false, reason: d.reason, alternatives: d.alternatives,
    })),
    ...db.select().from(failures).all().map(f => ({
      type: 'failure' as const, id: f.id, text: f.errorMessage ?? 'Failure', createdAt: f.createdAt, ...place(null, f.goalId),
      global: false, resolved: Boolean(f.resolved), resolutionNote: f.resolutionNote, fixes: fixes.get(f.id) ?? [],
    })),
  ];
}

const SEARCH_LIMIT = 1000;   // the project and type filters run after the search, so it must not cut early
const keyOf = (e: { type: string; id: string | number }) => `${e.type}:${e.id}`;

async function searchEntries(db: BrainDb, embedder: () => Embedder, q: string, entries: MemoryEntry[]): Promise<MemoryEntry[]> {
  const opts = { types: [...MEMORY_TYPES], limit: SEARCH_LIMIT };
  let hits;
  try { hits = await hybridSearch(db, embedder(), q, opts); } catch { hits = search(db, q, opts); }
  const byKey = new Map(entries.map(e => [keyOf(e), e]));
  const found = new Set<MemoryEntry>();
  for (const h of hits) { const e = byKey.get(keyOf(h)); if (e) found.add(e); }
  // The search index holds the error text of a failure only, so look for the words in its fixes here.
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  for (const e of entries) {
    if (!e.fixes?.length) continue;
    const text = e.fixes.map(f => f.text).join(' ').toLowerCase();
    if (words.every(w => text.includes(w))) found.add(e);
  }
  return [...found];
}

export interface MemoryQuery { q?: string; type?: MemoryType; project?: string; limit?: number }

/** Best match first with a search text, else newest first. `project` is an id, or 'none' for entries without one. */
export async function memoryView(db: BrainDb, embedder: () => Embedder, o: MemoryQuery = {}) {
  const all = allEntries(db);
  const q = o.q?.trim();
  let rows = q ? await searchEntries(db, embedder, q, all)
    : [...all].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  if (o.project) rows = rows.filter(e => (o.project === 'none' ? !e.project : e.project?.id === o.project));
  const counts = Object.fromEntries(MEMORY_TYPES.map(t => [t, rows.filter(e => e.type === t).length])) as Record<MemoryType, number>;
  if (o.type) rows = rows.filter(e => e.type === o.type);
  const projects = [...new Map(all.flatMap(e => (e.project ? [[e.project.id, e.project] as const] : []))).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  return { entries: rows.slice(0, o.limit ?? 50), total: rows.length, counts, projects };
}
