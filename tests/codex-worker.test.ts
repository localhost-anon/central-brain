import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestDb } from './helpers.js';
import { createGoal, setWorkerAgent } from '../src/services/goals.js';
import { addQuestion, answerQuestion } from '../src/services/questions.js';
import { getRun, listEvents, listRuns, pendingApprovals } from '../src/services/workers.js';
import { codexSession } from '../src/workers/codex.js';
import { WorkerManager } from '../src/workers/manager.js';
import { workerSystemPrompt } from '../src/workers/protocol.js';

const fixture = (name: string) => [process.execPath, path.join(process.cwd(), 'tests', 'fixtures', name)];
const managers: WorkerManager[] = [];
const VARS = ['FAKE_CODEX', 'FAKE_LOG', 'FAKE_WAIT_STEER', 'FAKE_SCENARIO'];
afterEach(() => { for (const m of managers.splice(0)) m.stopAll(); for (const v of VARS) delete process.env[v]; });

async function waitFor<T>(fn: () => T | undefined | false, ms = 8000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - start > ms) throw new Error('waitFor timed out');
    await new Promise(r => setTimeout(r, 25));
  }
}

function setup(scenario = 'stall', opts: { codexCommand?: string[]; defaultAgent?: 'claude' | 'codex' } = {}) {
  const db = createTestDb();
  const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brain-codex-')), 'log.jsonl');
  Object.assign(process.env, { FAKE_CODEX: scenario, FAKE_LOG: logFile, FAKE_SCENARIO: 'stall' });
  const m = new WorkerManager(db, {
    command: fixture('fake-claude.mjs'), codexCommand: fixture('fake-codex.mjs'), maxWorkers: 2, defaultCwd: os.tmpdir(), ...opts,
  });
  managers.push(m);
  const sent = (): any[] => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : []);
  const texts = () => sent().filter(s => s.method === 'turn/start').map(s => s.params.input[0].text as string);
  const ended = (id: string) => waitFor(() => { const r = getRun(db, id); return ['stopped', 'failed', 'completed'].includes(r.status) && r; });
  return { db, m, sent, texts, ended };
}
const goalBy = (db: ReturnType<typeof createTestDb>, createdBy?: 'claude' | 'codex') => createGoal(db, { title: 't', objective: 'o', createdBy });

describe('which agent runs a goal', () => {
  it('a goal goes to the worker of the agent that created it', async () => {
    const { db, m, sent, ended } = setup();
    const byCodex = m.start(goalBy(db, 'codex').id);
    expect(byCodex.agent).toBe('codex');
    await ended(byCodex.id);
    expect(sent()[0].argv).toEqual(['app-server']);
    const byClaude = m.start(goalBy(db, 'claude').id);
    expect(byClaude.agent).toBe('claude');
    await ended(byClaude.id);
    expect(sent().some(s => s.argv?.includes('stream-json'))).toBe(true);
  });

  it('a goal with no known creator goes to the default agent', () => {
    const a = setup();
    expect(a.m.start(goalBy(a.db).id).agent).toBe('claude');
    const b = setup('stall', { defaultAgent: 'codex' });
    expect(b.m.start(goalBy(b.db).id).agent).toBe('codex');
  });

  it('after a change of agent, resume starts a new session in the same folder', async () => {
    const { db, m, ended } = setup();
    const g = goalBy(db, 'codex');
    const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brain-cwd-')));
    const first = m.start(g.id, { cwd });
    await ended(first.id);
    await waitFor(() => m.runningCount() === 0);
    setWorkerAgent(db, g.id, 'claude');
    const next = m.resume(g.id);
    expect(next).toMatchObject({ agent: 'claude', cwd });
    expect(next.id).not.toBe(first.id);
    await ended(next.id);
    await waitFor(() => m.runningCount() === 0);
    setWorkerAgent(db, g.id, 'codex');
    expect(m.send(g.id, 'hello', {}).delivery).toBe('started');   // the last session is Claude's
    expect(listRuns(db, g.id)).toHaveLength(3);
  });
});

describe('codex worker', () => {
  it('starts a thread in the project folder, waits for answers, then continues', async () => {
    const { db, m, sent, texts } = setup();
    const g = goalBy(db, 'codex');
    const q = addQuestion(db, g.id, { question: 'Keep passwords?' });
    const run = m.start(g.id);
    const waiting = await waitFor(() => { const r = getRun(db, run.id); return r.status === 'waiting_answers' && r; });
    expect(waiting.sessionId).toBe('codex-thread-1');
    expect(sent().find(s => s.method === 'thread/start').params).toMatchObject({
      cwd: os.tmpdir(), sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user',
      config: { 'sandbox_workspace_write.network_access': false },
    });
    expect(texts()[0]).toContain(g.id);
    expect(listEvents(db, run.id).map(e => e.summary)).toContain('codex turn 1');
    answerQuestion(db, q.id, 'yes');
    m.answersUpdated(g.id);
    await waitFor(() => texts().some(t => t.includes('have been answered')));
  });

  it('nudges once, stops, and resumes the same thread', async () => {
    const { db, m, sent, texts, ended } = setup();
    const g = goalBy(db, 'codex');
    const run = m.start(g.id);
    expect((await ended(run.id)).exitReason).toBe('stalled');
    expect(texts()).toHaveLength(2);
    await waitFor(() => m.runningCount() === 0);
    expect(m.resume(g.id).id).toBe(run.id);
    await waitFor(() => sent().some(s => s.method === 'thread/resume'));
    expect(sent().find(s => s.method === 'thread/resume').params.threadId).toBe('codex-thread-1');
  });

  it('shows a command as an approval card and sends the decision', async () => {
    const { db, m, sent } = setup('permission');
    const run = m.start(goalBy(db, 'codex').id);
    const a = await waitFor(() => pendingApprovals(db)[0]);
    expect(a).toMatchObject({ toolName: 'Bash', riskLevel: 'HIGH', action: 'Bash: Push the branch — git push' });
    expect(getRun(db, run.id).status).toBe('waiting_approval');
    m.decide(a.id, 'allow');
    await waitFor(() => sent().some(s => s.id === 0 && s.result?.decision === 'accept'));
  });

  it('a denial with a note declines and gives the note to the running turn', async () => {
    process.env.FAKE_WAIT_STEER = '1';
    const { db, m, sent } = setup('permission');
    m.start(goalBy(db, 'codex').id);
    m.decide((await waitFor(() => pendingApprovals(db)[0])).id, 'deny', 'use a PR');
    const steer = await waitFor(() => sent().find(s => s.method === 'turn/steer'));
    expect(sent().find(s => s.id === 0 && s.result).result.decision).toBe('decline');
    expect(steer.params).toMatchObject({ expectedTurnId: 'turn-1' });
    expect(steer.params.input[0].text).toContain('use a PR');
  });

  it('runs Brain tools without an approval card', async () => {
    const { db, m, sent } = setup('brain-tool');
    m.start(goalBy(db, 'codex').id);
    await waitFor(() => sent().some(s => s.id === 7 && s.result?.action === 'accept'));
    expect(pendingApprovals(db)).toHaveLength(0);
  });

  it('a sub-agent thread does not end the run', async () => {
    const { db, m, ended } = setup('sub-agent');
    const run = m.start(goalBy(db, 'codex').id);
    expect((await ended(run.id)).exitReason).toBe('stalled');
  });

  it('stop ends the process', async () => {
    const { db, m } = setup('permission');
    const run = m.start(goalBy(db, 'codex').id);
    await waitFor(() => pendingApprovals(db)[0]);
    expect(m.stop(run.id).status).toBe('stopped');
    await waitFor(() => m.runningCount() === 0);
  });

  it('does not give the worker the markers of the agent that started the UI', async () => {
    const before = process.env.CLAUDECODE;
    process.env.CLAUDECODE = '1';
    try {
      const { db, m, sent } = setup();
      m.start(goalBy(db, 'codex').id);
      await waitFor(() => sent().length > 0);
      expect(sent()[0].markers).toEqual([]);
    } finally { if (before === undefined) delete process.env.CLAUDECODE; else process.env.CLAUDECODE = before; }
  });
});

describe('codex errors end the run as failed with a reason', () => {
  it.each([
    ['failed-turn', 'Codex stopped: usage limit reached'],
    ['no-thread', 'Codex refused thread/start: no rollout found'],
    ['no-brain', 'Codex could not start the central-brain MCP server: boom'],
  ])('%s', async (scenario, reason) => {
    const { db, m, ended } = setup(scenario);
    const run = m.start(goalBy(db, 'codex').id);
    expect(await ended(run.id)).toMatchObject({ status: 'failed', exitReason: reason });
    expect(listEvents(db, run.id).map(e => e.summary)).toContain(reason);
    await waitFor(() => m.runningCount() === 0);
  });

  it('codex is not installed', async () => {
    const { db, m, ended } = setup('stall', { codexCommand: ['/nonexistent/codex'] });
    const r = await ended(m.start(goalBy(db, 'codex').id).id);
    expect(r.status).toBe('failed');
    expect(r.exitReason).toContain('/nonexistent/codex');
  });
});

describe('codex session messages', () => {
  const ready = () => {
    const s = codexSession({ cwd: '/w', systemPrompt: 'p' });
    const line = (o: unknown) => s.onLine(JSON.stringify(o));
    s.open(); line({ id: 1, result: {} }); line({ id: 2, result: { thread: { id: 'T' } } });
    return { s, line };
  };

  it('grants only the requested permissions, for the turn', () => {
    const { s, line } = ready();
    const permissions = { network: { enabled: true }, fileSystem: null };
    const ask = () => line({ id: 4, method: 'item/permissions/requestApproval', params: { threadId: 'T', permissions, cwd: '/w', reason: 'r' } });
    expect(ask().messages[0]).toMatchObject({ kind: 'permission', toolName: 'Permissions' });
    expect(s.decide('4', 'allow', {})).toEqual([{ id: 4, result: { permissions: { network: { enabled: true } }, scope: 'turn' } }]);
    ask();
    expect(s.decide('4', 'deny', {})).toEqual([{ id: 4, result: { permissions: {}, scope: 'turn' } }]);
  });

  it('names the files of a file change and the host of a network request', () => {
    const { line } = ready();
    line({ method: 'item/started', params: { threadId: 'T', item: { type: 'fileChange', id: 'f', changes: [{ path: '/etc/a' }] } } });
    expect(line({ id: 1, method: 'item/fileChange/requestApproval', params: { threadId: 'T', itemId: 'f' } }).messages[0])
      .toMatchObject({ toolName: 'Edit', input: { file_path: '/etc/a' } });
    expect(line({ id: 2, method: 'item/commandExecution/requestApproval', params: { threadId: 'T', itemId: 'c', networkApprovalContext: { host: 'example.com', protocol: 'https' } } }).messages[0])
      .toMatchObject({ input: { command: 'Network access to example.com' } });
  });

  it('asks the user about tools of other MCP servers, and refuses what it does not know', () => {
    const { line } = ready();
    expect(line({ id: 1, method: 'mcpServer/elicitation/request', params: { threadId: 'T', serverName: 'mail', message: 'Send?', _meta: { codex_approval_kind: 'mcp_tool_call' } } }).messages[0])
      .toMatchObject({ kind: 'permission', toolName: 'mcp__mail', description: 'Send?' });
    expect(line({ id: 2, method: 'mcpServer/elicitation/request', params: { threadId: 'T', serverName: 'central-brain', message: 'Name?' } }).send[0]).toMatchObject({ result: { action: 'decline' } });
    expect(line({ id: 3, method: 'new/thing', params: {} }).send[0]).toMatchObject({ id: 3, error: { code: -32601 } });
  });

  it('takes the message out of a raw provider error', () => {
    const { line } = ready();
    const error = { message: JSON.stringify({ error: { message: 'model not available' } }) };
    expect(line({ method: 'turn/completed', params: { threadId: 'T', turn: { id: 't', status: 'failed', error } } }).messages)
      .toEqual([{ kind: 'fatal', reason: 'Codex stopped: model not available' }]);
  });

  it('the codex prompt spells out the Brain flow; the claude prompt points to CLAUDE.md', () => {
    const codex = workerSystemPrompt('G', 'codex');
    for (const t of ['brain_goal_intake', 'brain_principle_ack', 'brain_work_create', 'brain_goal_converge']) expect(codex).toContain(t);
    expect(codex).not.toContain('CLAUDE.md');
    expect(workerSystemPrompt('G')).toContain('CLAUDE.md');
  });
});
