import { describe, it, expect, afterEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestDb } from './helpers.js';
import { fakeEmbedder } from '../src/services/embedder.js';
import { addProject } from '../src/services/projects.js';
import { createGoal } from '../src/services/goals.js';
import { listQuestions, addQuestion, answerQuestion, dismissQuestion } from '../src/services/questions.js';
import { addEvent, createRun, createPermissionApproval, updateRun } from '../src/services/workers.js';
import { addDecision } from '../src/services/decisions.js';
import { addFailure, addSolution } from '../src/services/failures.js';
import { addKnowledge, addLearning, markLearningUseful, retireLearning, supersedeKnowledge } from '../src/services/knowledge.js';
import { startUiServer } from '../src/web/server.js';
import { goalProject, setGoalProject } from '../src/services/goal-project.js';
import type { WorkerControl } from '../src/workers/manager.js';

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of closers.splice(0)) await c(); });

function stubWorkers() {
  const calls: unknown[][] = [];
  const w: WorkerControl = {
    start: (...a) => { calls.push(['start', ...a]); return { id: 'RUN-x', status: 'queued' } as never; },
    stop: (...a) => { calls.push(['stop', ...a]); return {} as never; },
    resume: (...a) => { calls.push(['resume', ...a]); return {} as never; },
    answersUpdated: (...a) => { calls.push(['answersUpdated', ...a]); },
    decide: (...a) => { calls.push(['decide', ...a]); return { id: a[0], status: 'approved' } as never; },
    send: (...a) => { calls.push(['send', ...a]); return { delivery: 'sent', run: { id: 'RUN-x' } } as never; },
    stopAll: () => { calls.push(['stopAll']); },
  };
  return { w, calls };
}

async function boot(tweak?: (w: WorkerControl) => void) {
  const db = createTestDb();
  const webRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-web-'));
  fs.writeFileSync(path.join(webRoot, 'index.html'), '<title>Central Brain</title>');
  fs.writeFileSync(path.join(webRoot, 'app.js'), 'console.log(1)');
  const { w, calls } = stubWorkers();
  tweak?.(w);
  const s = await startUiServer({ db, workers: w, embedder: () => fakeEmbedder(), port: 0, webRoot, defaultCwd: '/tmp/projects' });
  closers.push(s.close);
  const origin = `http://127.0.0.1:${s.port}`;
  const req = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; json: any; text: string; type: string }>((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const r = http.request({ host: '127.0.0.1', port: s.port, method, path: p, headers: {
        host: `127.0.0.1:${s.port}`, ...(method !== 'GET' ? { origin, 'content-type': 'application/json' } : {}), ...headers,
      } }, res => {
        let t = ''; res.on('data', c => (t += c)); res.on('end', () => {
          let json: any = null; try { json = JSON.parse(t); } catch { /* not json */ }
          resolve({ status: res.statusCode!, json, text: t, type: String(res.headers['content-type']) });
        });
      });
      r.on('error', reject); if (data) r.write(data); r.end();
    });
  return { db, s, calls, req, origin };
}

describe('web API', () => {
  it('serves the static UI and refuses path traversal', async () => {
    const { req } = await boot();
    expect((await req('GET', '/')).text).toContain('Central Brain');
    expect((await req('GET', '/app.js')).type).toContain('javascript');
    expect((await req('GET', '/../package.json')).status).toBe(404);
  });

  it('rejects foreign Host (DNS rebinding) and foreign Origin on writes', async () => {
    const { req } = await boot();
    expect((await req('GET', '/api/goals', undefined, { host: 'evil.example:80' })).status).toBe(403);
    expect((await req('POST', '/api/goals', { title: 't', objective: 'o' }, { origin: 'http://evil.example' })).status).toBe(403);
  });

  it('creates a goal: intake runs, worker starts in the chosen project', async () => {
    const { db, req, calls } = await boot();
    const p = addProject(db, { name: 'KidTube', rootPath: '/Users/x/kidtube' });
    const r = await req('POST', '/api/goals', { title: 'Resume videos', objective: 'Resume where left off', projectId: p.id, startWorker: true });
    expect(r.status).toBe(201);
    expect(r.json.goal.id).toMatch(/^GOAL-/);
    expect(listQuestions(db, r.json.goal.id).map(q => q.checkKey)).toContain('review:behaviour');
    expect(calls).toContainEqual(['start', r.json.goal.id, { cwd: '/Users/x/kidtube' }]);
    expect((await req('POST', '/api/goals', { title: ' ', objective: 'o' })).status).toBe(400);
  });

  it('worker launch failure still creates the goal once and reports workerError', async () => {
    const { req } = await boot(w => { w.start = () => { throw new Error('claude not found'); }; });
    const r = await req('POST', '/api/goals', { title: 'Solo', objective: 'o', startWorker: true });
    expect(r.status).toBe(201);
    expect(r.json.workerError).toBe('claude not found');
    expect(r.json.run).toBeNull();
    const list = (await req('GET', '/api/goals')).json;
    expect(list.filter((x: any) => x.id === r.json.goal.id)).toHaveLength(1);
  });

  it('lists goals with counts, returns detail with timeline, 404s unknown ids (Review Focus 4)', async () => {
    const { db, req } = await boot();
    const g = createGoal(db, { title: 'Alpha', objective: 'first' });
    const list = await req('GET', '/api/goals');
    expect(list.json.find((x: any) => x.id === g.id)).toMatchObject({ title: 'Alpha', status: 'DRAFT', openQuestions: 0, criteria: { passed: 0, total: 0 } });
    const d = await req('GET', `/api/goals/${g.id}`);
    expect(d.json.goal.id).toBe(g.id);
    expect(d.json.timeline.some((t: any) => t.kind === 'goal' && t.text.includes('created'))).toBe(true);
    expect((await req('GET', '/api/goals/nope')).status).toBe(404);
    expect((await req('GET', '/api/goals/%E0%A4%A')).status).toBe(404);
  });

  it('puts each answer on its question in the timeline, with no separate answer item', async () => {
    const { db, req } = await boot();
    const g = createGoal(db, { title: 'Q', objective: 'o' });
    const a = addQuestion(db, g.id, { question: 'Which colour?' });
    const b = addQuestion(db, g.id, { question: 'Which size?' });
    const c = addQuestion(db, g.id, { question: 'Which font?' });
    answerQuestion(db, a.id, 'Blue');
    dismissQuestion(db, b.id, 'not needed');
    const t = (await req('GET', `/api/goals/${g.id}`)).json.timeline;
    const qs = t.filter((x: any) => x.kind === 'question');
    expect(qs.find((x: any) => x.text === 'Which colour?')).toMatchObject({ answer: 'Blue', note: null });
    expect(qs.find((x: any) => x.text === 'Which size?')).toMatchObject({ answer: null, note: 'Dismissed: not needed' });
    expect(qs.find((x: any) => x.text === 'Which font?')).toMatchObject({ answer: null, note: null });
    expect(t.some((x: any) => x.kind === 'answer')).toBe(false);
    void c;
  });

  it('filters goals by project and names the project on each row (criterion 256)', async () => {
    const { db, req } = await boot();
    const market = addProject(db, { name: 'market', rootPath: '/Users/x/market' });
    const brain = addProject(db, { name: 'central-brain', rootPath: '/Users/x/central-brain' });
    const a = createGoal(db, { title: 'Spread card', objective: 'o' });
    const b = createGoal(db, { title: 'UI', objective: 'o' });
    const c = createGoal(db, { title: 'Loose', objective: 'o' });
    setGoalProject(db, a.id, market.id);
    setGoalProject(db, b.id, brain.id);
    const m = (await req('GET', `/api/goals?project=${market.id}`)).json;
    expect(m.map((x: any) => x.id)).toEqual([a.id]);
    expect(m[0].project).toEqual({ id: market.id, name: 'market' });
    expect((await req('GET', '/api/goals?project=unassigned')).json.map((x: any) => x.id)).toEqual([c.id]);
    expect((await req('GET', '/api/goals')).json).toHaveLength(3);
    expect((await req('GET', `/api/goals/${a.id}`)).json.project).toEqual({ id: market.id, name: 'market' });
  });

  it('sets, changes and clears a goal project; rejects unknown projects (criterion 259)', async () => {
    const { db, req } = await boot();
    const market = addProject(db, { name: 'market', rootPath: '/Users/x/market' });
    const g = createGoal(db, { title: 'Spread card', objective: 'o' });
    const r = await req('POST', `/api/goals/${g.id}/project`, { projectId: market.id });
    expect(r.status).toBe(200);
    expect(goalProject(db, g.id)).toEqual({ id: market.id, name: 'market' });
    expect((await req('POST', `/api/goals/${g.id}/project`, { projectId: 'nope' })).status).toBe(400);
    expect(goalProject(db, g.id)?.id).toBe(market.id);
    expect((await req('POST', `/api/goals/${g.id}/project`, { projectId: null })).status).toBe(200);
    expect(goalProject(db, g.id)).toBeNull();
    expect((await req('POST', `/api/goals/${g.id}/project`, { projectId: 5 })).status).toBe(400);
  });

  it('starts a worker in the goal project folder and links the project on create', async () => {
    const { db, req, calls } = await boot();
    const market = addProject(db, { name: 'market', rootPath: '/Users/x/market' });
    const created = (await req('POST', '/api/goals', { title: 'T', objective: 'o', projectId: market.id, startWorker: false })).json;
    expect(goalProject(db, created.goal.id)?.id).toBe(market.id);
    await req('POST', `/api/goals/${created.goal.id}/worker`, { action: 'start' });
    expect(calls).toContainEqual(['start', created.goal.id, { cwd: '/Users/x/market' }]);
  });

  it('message API: sends trimmed text with the project folder; 400 on empty or over 4000 chars; 409 when the worker refuses (criteria 306, 312)', async () => {
    let refuse = false;
    const { db, req, calls } = await boot(w => {
      const orig = w.send;
      w.send = (...a) => { if (refuse) throw new Error('Worker for G is still shutting down; try again in a moment.'); return orig(...a); };
    });
    addProject(db, { name: 'proj', rootPath: '/tmp/proj' });
    const g = createGoal(db, { title: 'M', objective: 'o' });
    setGoalProject(db, g.id, 'proj');
    expect((await req('POST', `/api/goals/${g.id}/message`, { text: '  hi there ' })).status).toBe(200);
    expect(calls).toContainEqual(['send', g.id, 'hi there', { cwd: '/tmp/proj' }]);
    for (const text of ['', '   ', 'x'.repeat(4001), 42]) {
      expect((await req('POST', `/api/goals/${g.id}/message`, { text })).status).toBe(400);
    }
    expect(calls.filter(c => c[0] === 'send')).toHaveLength(1); // refused messages never reach the worker control
    refuse = true;
    const r = await req('POST', `/api/goals/${g.id}/message`, { text: 'again' });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/still shutting down/);
    expect((await req('POST', '/api/goals/GOAL-nope/message', { text: 'x' })).status).toBe(404);
  });

  it('timeline shows user messages and full worker replies in time order (criterion 307)', async () => {
    const { db, req } = await boot();
    const g = createGoal(db, { title: 'T', objective: 'o' });
    const run = createRun(db, { goalId: g.id, cwd: '/tmp' });
    const long = `Here is the plan. ${'word '.repeat(120)}end.`;
    addEvent(db, run.id, { kind: 'user', summary: 'What next?', detail: 'What next?' });
    addEvent(db, run.id, { kind: 'text', summary: long, detail: long });
    addEvent(db, run.id, { kind: 'tool', summary: 'Bash: ls', detail: '{"command":"ls"}' });
    const t = (await req('GET', `/api/goals/${g.id}`)).json.timeline.filter((x: any) => x.kind.startsWith('worker-'));
    expect(long.length).toBeGreaterThan(300);
    expect(t.map((x: any) => [x.kind, x.text])).toEqual([
      ['worker-user', 'What next?'], ['worker-text', long], ['worker-tool', 'Bash: ls'],
    ]);
    // A later run (e.g. after a failed start) does not hide the earlier run's messages.
    const run2 = createRun(db, { goalId: g.id, cwd: '/tmp' });
    addEvent(db, run2.id, { kind: 'user', summary: 'Second try', detail: 'Second try' });
    const t2 = (await req('GET', `/api/goals/${g.id}`)).json.timeline.filter((x: any) => x.kind === 'worker-user');
    expect(t2.map((x: any) => x.text)).toEqual(['What next?', 'Second try']);
  });

  it('answer/dismiss call answersUpdated; approvals and worker actions reach the worker control', async () => {
    const { db, req, calls } = await boot();
    const g = (await req('POST', '/api/goals', { title: 'T', objective: 'O', startWorker: false })).json.goal;
    const [q1, q2] = listQuestions(db, g.id);
    expect((await req('POST', `/api/questions/${q1.id}/answer`, { answer: 'auth only', as: 'scope' })).status).toBe(200);
    expect((await req('POST', `/api/questions/${q2.id}/dismiss`, { reason: 'n/a' })).status).toBe(200);
    expect(calls.filter(c => c[0] === 'answersUpdated')).toHaveLength(2);
    const run = createRun(db, { goalId: g.id, cwd: '/tmp' });
    const a = createPermissionApproval(db, { goalId: g.id, runId: run.id, requestId: 'r1', toolName: 'Bash', input: { command: 'ls' } });
    expect((await req('GET', '/api/needs-you')).json.approvals.map((x: any) => x.id)).toContain(a.id);
    const detailApproval = (await req('GET', `/api/goals/${g.id}`)).json.approvals[0];
    expect(detailApproval).toMatchObject({ id: a.id, runId: run.id, toolName: 'Bash', status: 'pending' });
    expect(JSON.parse(detailApproval.requestJson)).toEqual({ command: 'ls' });
    await req('POST', `/api/approvals/${a.id}`, { decision: 'allow' });
    expect(calls).toContainEqual(['decide', a.id, 'allow', undefined]);
    await req('POST', `/api/goals/${g.id}/worker`, { action: 'resume' });
    expect(calls).toContainEqual(['resume', g.id]);
    expect((await req('POST', `/api/goals/${g.id}/worker`, { action: 'explode' })).status).toBe(400);
  });

  it('shows the agent of a goal and lets the user choose it', async () => {
    const { db, req } = await boot();
    expect((await req('GET', '/api/agents')).json).toEqual({ agents: ['claude', 'codex'], defaultAgent: 'claude' });
    const agentOf = async (id: string) => (await req('GET', `/api/goals/${id}`)).json.agent;
    const post = (body: object) => req('POST', '/api/goals', { title: 'T', objective: 'O', startWorker: false, ...body });
    expect(await agentOf((await post({})).json.goal.id)).toBe('claude');
    expect(await agentOf((await post({ agent: 'codex' })).json.goal.id)).toBe('codex');
    expect((await post({ agent: 'other' })).status).toBe(400);
    expect(await agentOf(createGoal(db, { title: 't', objective: 'o', createdBy: 'codex' }).id)).toBe('codex');
  });

  it('changes the agent only while no worker is active', async () => {
    const { db, req } = await boot();
    const g = createGoal(db, { title: 't', objective: 'o', createdBy: 'codex' });
    const set = (agent: unknown, id = g.id) => req('POST', `/api/goals/${id}/agent`, { agent });
    expect((await set('claude')).json).toEqual({ goalId: g.id, agent: 'claude' });
    expect((await req('GET', `/api/goals/${g.id}`)).json.agent).toBe('claude');
    expect((await set('other')).status).toBe(400);
    expect((await set('codex', 'GOAL-none')).status).toBe(404);
    const run = createRun(db, { goalId: g.id, cwd: '/tmp', agent: 'claude' });
    expect((await set('codex')).status).toBe(409);
    updateRun(db, run.id, { status: 'stopped' });
    expect((await set('codex')).status).toBe(200);
  });

  it('pushes goal-changed over SSE after a write', async () => {
    const { db, s, req } = await boot();
    const g = (await req('POST', '/api/goals', { title: 'T', objective: 'O', startWorker: false })).json.goal;
    const got = new Promise<string>((resolve) => {
      http.get({ host: '127.0.0.1', port: s.port, path: '/api/events', headers: { host: `127.0.0.1:${s.port}` } }, res => {
        let buf = '';
        res.on('data', c => { buf += c; if (buf.includes('event: goal-changed')) { res.destroy(); resolve(buf); } });
      });
    });
    await new Promise(r => setTimeout(r, 100));
    const [q] = listQuestions(db, g.id);
    await req('POST', `/api/questions/${q.id}/dismiss`, { reason: 'x' });
    expect(await got).toContain(g.id);
  });
});

describe('memory API', () => {
  async function seeded() {
    const b = await boot();
    const shop = addProject(b.db, { name: 'shop' });
    const g = createGoal(b.db, { title: 'Fix checkout', objective: 'o' });
    setGoalProject(b.db, g.id, shop.id);
    const l = addLearning(b.db, { learning: 'Payment providers can send the same webhook twice' });
    markLearningUseful(b.db, l.id);
    retireLearning(b.db, addLearning(b.db, { learning: 'Retired webhook advice' }).id);
    const old = addKnowledge(b.db, { scopeType: 'PROJECT', scopeId: `project:${shop.id}`, statement: 'The shop uses MySQL' });
    supersedeKnowledge(b.db, old.id, { statement: 'The shop uses PostgreSQL' });
    addDecision(b.db, { decision: 'Store the event ID', reason: 'It skips duplicates', goalId: g.id });
    const f = addFailure(b.db, { errorMessage: 'Duplicate order created', goalId: g.id });
    addSolution(b.db, f.id, { solution: 'Add a unique index', verdict: 'verified', reproduction: 'Sent the event again' });
    addFailure(b.db, { errorMessage: 'Port is busy' });
    const get = async (qs = '') => (await b.req('GET', `/api/memory${qs}`)).json;
    const texts = async (qs: string) => (await get(qs)).entries.map((e: { text: string }) => e.text);
    return { ...b, shop, g, get, texts };
  }

  it('returns active entries of the four types with project, goal, date and fixes', async () => {
    const { get, shop, g } = await seeded();
    const r = await get();
    expect(r.counts).toEqual({ learning: 1, knowledge: 1, decision: 1, failure: 2 });
    expect(r.total).toBe(5);
    expect(r.projects).toEqual([{ id: shop.id, name: 'shop' }]);
    const by = (t: string) => r.entries.find((e: { text: string }) => e.text.startsWith(t));
    expect(by('Payment')).toMatchObject({ type: 'learning', global: true, project: null, timesUsed: 1 });
    expect(by('The shop')).toMatchObject({ text: 'The shop uses PostgreSQL', global: false, project: { name: 'shop' } });
    expect(by('Store')).toMatchObject({ reason: 'It skips duplicates', project: { name: 'shop' }, goal: { id: g.id, title: 'Fix checkout' } });
    expect(by('Duplicate')).toMatchObject({ resolved: true, project: { name: 'shop' }, fixes: [{ text: 'Add a unique index', verdict: 'verified' }] });
    expect(by('Port')).toMatchObject({ resolved: false, project: null, global: false, fixes: [] });
    for (const e of r.entries) expect(e.createdAt).toMatch(/^\d{4}-/);
  });

  it('filters by text, type and project, and finds a failure by its fix', async () => {
    const { texts, get, shop } = await seeded();
    expect((await texts('?q=webhook'))[0]).toContain('same webhook twice');
    expect(await texts('?q=webhook')).not.toContain('Retired webhook advice');
    expect(await texts('?q=unique%20index')).toContain('Duplicate order created');
    expect(await texts('?type=decision')).toEqual(['Store the event ID']);
    expect((await texts(`?project=${shop.id}`)).sort()).toEqual(['Duplicate order created', 'Store the event ID', 'The shop uses PostgreSQL']);
    expect((await texts('?project=none')).sort()).toEqual(['Payment providers can send the same webhook twice', 'Port is busy']);
    const f = await get(`?project=${shop.id}&type=failure`);
    expect(f.total).toBe(1);
    expect(f.counts).toEqual({ learning: 0, knowledge: 1, decision: 1, failure: 1 });   // the other filters keep their counts
    const cut = await get('?limit=2');
    expect([cut.entries.length, cut.total]).toEqual([2, 5]);
  });

  it('refuses an unknown type, a bad limit and writes', async () => {
    const { req } = await seeded();
    expect((await req('GET', '/api/memory?type=goal')).status).toBe(400);
    expect((await req('GET', '/api/memory?limit=x')).status).toBe(400);
    expect((await req('POST', '/api/memory', {})).status).toBe(404);
  });

  it('falls back to keyword search when the model does not load', async () => {
    const { db } = await seeded();
    const { memoryView } = await import('../src/services/memory.js');
    const r = await memoryView(db, () => { throw new Error('no model'); }, { q: 'webhook' });
    expect(r.entries.map(e => e.type)).toEqual(['learning']);
  });
});
