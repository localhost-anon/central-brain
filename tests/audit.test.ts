import { describe, it, expect } from 'vitest';
import { createTestDb } from './helpers.js';
import { fakeEmbedder } from '../src/services/embedder.js';
import { reindexEmbeddings } from '../src/services/embedding-store.js';
import { addKnowledge, addLearning, invalidateKnowledge, markLearningUseful, retireLearning, verifyKnowledge } from '../src/services/knowledge.js';
import { addProject } from '../src/services/projects.js';
import { auditMemory, type AuditReport } from '../src/services/audit.js';
import type { BrainDb } from '../src/db/connection.js';

const e = fakeEmbedder();
const audit = (db: BrainDb, o: Partial<Parameters<typeof auditMemory>[1]> = {}) =>
  auditMemory(db, { model: e.model, ...o }) as AuditReport;
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000 + 1000);

/** Every row of every ordinary table, as one string. */
function dump(db: BrainDb): string {
  const tables = db.$client.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as { name: string }[];
  return JSON.stringify(tables.map(t => [t.name, db.$client.prepare(`SELECT * FROM "${t.name}"`).all()]));
}

describe('brain audit', () => {
  it('reports entries 60 days after they were verified or created', () => {
    const db = createTestDb();
    const k = addKnowledge(db, { scopeType: 'GLOBAL', statement: 'port is 8020' });
    expect(audit(db, { now: inDays(59) }).stale.total).toBe(0);
    const r = audit(db, { now: inDays(60) });
    expect(r.stale.items[0]).toMatchObject({ type: 'knowledge', id: k.id, ageDays: 60, verified: false });
    expect(r.stale.items[0]!.action).toContain(`brain knowledge verify ${k.id}`);
    db.$client.prepare("UPDATE knowledge SET created_at = '2020-01-01T00:00:00.000Z'").run();
    expect(audit(db).stale.total).toBe(1);
    verifyKnowledge(db, k.id);
    expect(audit(db).stale.total).toBe(0);
  });

  it('reports near-duplicates only inside compatible scopes', async () => {
    const db = createTestDb();
    addProject(db, { name: 'a' }); addProject(db, { name: 'b' });
    const k1 = addKnowledge(db, { scopeType: 'PROJECT', scopeId: 'project:a', statement: 'seafile sync runs on truenas' });
    const l1 = addLearning(db, { scopeType: 'PROJECT', scopeId: 'project:a', learning: 'truenas runs seafile sync on' });
    addKnowledge(db, { scopeType: 'PROJECT', scopeId: 'project:b', statement: 'seafile sync runs on truenas' });
    addKnowledge(db, { scopeType: 'PROJECT', scopeId: 'project:a', statement: 'videoapp is a tizen tv app' });
    await reindexEmbeddings(db, e);
    const d = audit(db).nearDuplicates;
    expect(d.total).toBe(1);
    expect(d.items[0]).toMatchObject({ a: { type: 'knowledge', id: k1.id }, b: { type: 'learning', id: l1.id } });
    expect(d.items[0]!.action).toContain(`brain learning retire ${l1.id}`);
  });

  it('finds exact duplicates without embeddings and says what it could not compare', () => {
    const db = createTestDb();
    addKnowledge(db, { scopeType: 'GLOBAL', statement: 'Use  UTC' });
    addLearning(db, { learning: 'use utc' });
    const r = audit(db);
    expect(r.nearDuplicates.items[0]!.similarity).toBe(1);
    expect(r.checked.withoutEmbedding).toBe(2);
    expect(r.notes.join(' ')).toContain('brain embed reindex');
  });

  it('reports never-used learnings and keeps new ones', () => {
    const db = createTestDb();
    const unused = addLearning(db, { scopeType: 'GLOBAL', learning: 'check the clock' });
    const used = addLearning(db, { scopeType: 'GLOBAL', learning: 'quote globs in zsh' });
    markLearningUseful(db, used.id);
    const r = audit(db).neverUsed;
    expect(r.items.map(i => i.id)).toEqual([unused.id]);
    expect(r.items[0]!.action).toContain('Keep it for now');
    expect(audit(db, { now: inDays(61) }).neverUsed.items[0]!.action).toContain(`brain learning retire ${unused.id}`);
  });

  it('reports each kind of inconsistent scope, with an action, and accepts good ones', () => {
    const db = createTestDb();
    addProject(db, { name: 'a' });
    addLearning(db, { scopeType: 'GLOBAL', learning: 'ok one' });
    addLearning(db, { scopeType: 'PROJECT', scopeId: 'project:a', learning: 'ok two' });
    const bad = [
      addLearning(db, { learning: 'no type' }),
      addLearning(db, { scopeType: 'project', scopeId: 'project:a', learning: 'lower case' }),
      addLearning(db, { scopeType: 'PROJECT', learning: 'no id' }),
      addLearning(db, { scopeType: 'PROJECT', scopeId: 'project:gone', learning: 'unregistered' }),
      addLearning(db, { scopeType: 'GOAL', scopeId: 'goal:GOAL-1999-0001', learning: 'missing goal' }),
      addLearning(db, { scopeType: 'GLOBAL', scopeId: 'project:a', learning: 'mismatch' }),
    ];
    const r = audit(db).inconsistentScopes;
    expect(r.items.map(i => i.id)).toEqual(bad.map(b => b.id));
    expect(r.items.every(i => i.problem && i.action)).toBe(true);
  });

  it('ignores invalid and retired entries, and caps items but not totals', () => {
    const db = createTestDb();
    invalidateKnowledge(db, addKnowledge(db, { scopeType: 'x', statement: 'old' }).id);
    retireLearning(db, addLearning(db, { learning: 'old' }).id);
    for (let i = 0; i < 5; i++) addLearning(db, { scopeType: 'GLOBAL', learning: `tip ${i}` });
    const r = audit(db, { limit: 2 });
    expect(r.checked).toMatchObject({ knowledge: 0, learnings: 5 });
    expect(r.neverUsed.total).toBe(5);
    expect(r.neverUsed.items).toHaveLength(2);
    expect(() => audit(db, { staleDays: NaN })).toThrow(/staleDays/);
    expect(() => audit(db, { limit: NaN })).toThrow(/limit/);
  });

  it('changes no row in the database', async () => {
    const db = createTestDb();
    addProject(db, { name: 'a' });
    addKnowledge(db, { scopeType: 'GLOBAL', statement: 'use utc' });
    addLearning(db, { scopeType: 'project', scopeId: 'project:a', learning: 'use utc' });
    await reindexEmbeddings(db, e);
    const before = dump(db);
    const changes = db.$client.prepare('SELECT total_changes() n').get();
    const r = audit(db, { now: inDays(90) });
    expect(r.stale.total).toBe(2);
    expect(dump(db)).toBe(before);
    expect(db.$client.prepare('SELECT total_changes() n').get()).toEqual(changes);
  });
});
