import { describe, it, expect } from 'vitest';
import { createTestDb } from './helpers.js';
import { fakeEmbedder } from '../src/services/embedder.js';
import { reindexEmbeddings } from '../src/services/embedding-store.js';
import { hybridSearch } from '../src/services/hybrid-search.js';
import { search } from '../src/services/search.js';
import { addProject } from '../src/services/projects.js';
import { createGoal } from '../src/services/goals.js';
import { getContext, type BrainContext } from '../src/services/context.js';
import { addKnowledge, addLearning, listLearnings, markLearningUseful, restoreLearning, retireLearning } from '../src/services/knowledge.js';
import type { BrainDb } from '../src/db/connection.js';

const ctx = (db: BrainDb, o: Parameters<typeof getContext>[1] = {}) => getContext(db, o) as BrainContext;

describe('session context ranking', () => {
  it('puts the goal first, then the project of cwd, then global, then other projects', () => {
    const db = createTestDb();
    addProject(db, { name: 'here', rootPath: '/work/here' });
    addProject(db, { name: 'other', rootPath: '/work/other' });
    const g = createGoal(db, { title: 't', objective: 'o' });
    for (const [scopeType, scopeId, text] of [
      ['GOAL', `goal:${g.id}`, 'goal'], ['project', 'project:here', 'project'],
      ['global', undefined, 'global'], ['PROJECT', 'project:other', 'other'],
    ] as const) {
      addLearning(db, { scopeType, scopeId, learning: text });
      addKnowledge(db, { scopeType, scopeId, statement: text });
    }
    const c = ctx(db, { goalId: g.id, cwd: '/work/here/src' });
    expect(c.project).toEqual({ id: 'here', name: 'here' });
    expect(c.learnings.map(l => l.learning)).toEqual(['goal', 'project', 'global', 'other']);
    expect(c.knowledge.map(k => k.statement)).toEqual(['goal', 'project', 'global', 'other']);
    const elsewhere = ctx(db, { goalId: g.id, cwd: '/tmp' });
    expect(elsewhere.project).toBeNull();
    expect(elsewhere.learnings.map(l => l.learning).slice(0, 2)).toEqual(['goal', 'global']);
  });

  it('ranks learnings in one scope by times used, then newest', () => {
    const db = createTestDb();
    const add = (learning: string, createdAt: string) => {
      const l = addLearning(db, { learning });
      db.$client.prepare('UPDATE learnings SET created_at = ? WHERE id = ?').run(createdAt, l.id);
      return l;
    };
    const old = add('old but used', '2026-01-01T00:00:00.000Z');
    add('newest', '2026-03-01T00:00:00.000Z');
    add('middle', '2026-02-01T00:00:00.000Z');
    markLearningUseful(db, old.id);
    expect(ctx(db).learnings.map(l => l.learning)).toEqual(['old but used', 'newest', 'middle']);
  });
});

describe('retired learnings', () => {
  it('leave search and session context, keep their row, and can be restored', async () => {
    const db = createTestDb();
    const e = fakeEmbedder();
    const l = addLearning(db, { learning: 'videoapp runs on tizen televisions' });
    await reindexEmbeddings(db, e);
    const semantic = async () => (await hybridSearch(db, e, 'tizen televisions videoapp app')).length;
    const visible = async () => [search(db, 'videoapp').length, await semantic(), ctx(db).learnings.length];
    expect(await visible()).toEqual([1, 1, 1]);
    expect(retireLearning(db, l.id).status).toBe('retired');
    expect(await visible()).toEqual([0, 0, 0]);
    expect(listLearnings(db, { includeInactive: true }).map(x => x.learning)).toEqual([l.learning]);
    restoreLearning(db, l.id);
    expect(await visible()).toEqual([1, 1, 1]);
    expect(() => retireLearning(db, 999)).toThrow(/not found/);
  });
});
