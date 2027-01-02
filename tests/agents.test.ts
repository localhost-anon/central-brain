import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createTestDb } from './helpers.js';
import { buildServer } from '../src/mcp/server.js';
import { agentForGoal, agentFromClientName, agentFromEnv, readDefaultAgent, withoutAgentMarkers } from '../src/services/agents.js';
import { createGoal, setWorkerAgent } from '../src/services/goals.js';

async function createOverMcp(clientName: string, extra: Record<string, unknown> = {}) {
  const client = new Client({ name: clientName, version: '0.0.0' });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await Promise.all([buildServer(createTestDb()).connect(st), client.connect(ct)]);
  const res: any = await client.callTool({ name: 'brain_goal_create', arguments: { title: 't', objective: 'o', ...extra } });
  return JSON.parse(res.content[0].text);
}

describe('creating agent', () => {
  it('a goal created over MCP stores the client agent', async () => {
    expect((await createOverMcp('claude-code')).createdBy).toBe('claude');
    expect((await createOverMcp('codex-mcp-client')).createdBy).toBe('codex');
    expect((await createOverMcp('some-other-client')).createdBy).toBeNull();
  });

  it('a caller cannot set the creating agent through tool arguments', async () => {
    expect((await createOverMcp('claude-code', { createdBy: 'codex' })).createdBy).toBe('claude');
  });

  it('a goal created with the CLI stores the agent that ran the command', { timeout: 120000 }, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-agent-'));
    const base = { ...withoutAgentMarkers(process.env), BRAIN_DB: path.join(dir, 'brain.db') };
    const brain = (env: NodeJS.ProcessEnv, ...args: string[]) =>
      execFileSync('npx', ['tsx', 'src/cli/index.ts', ...args], { env: { ...base, ...env }, encoding: 'utf8' });
    brain({}, 'init');
    const by = (env: NodeJS.ProcessEnv) => JSON.parse(brain(env, 'goal', 'create', 't', '-o', 'o')).createdBy;
    expect(by({ CLAUDECODE: '1' })).toBe('claude');
    expect(by({ CODEX_THREAD_ID: 'x' })).toBe('codex');
    expect(by({})).toBeNull();
  });

  it('reads the agent from a client name or the environment', () => {
    expect(agentFromClientName(undefined)).toBeUndefined();
    expect(agentFromEnv({ CLAUDECODE: '1', CODEX_THREAD_ID: 'x' })).toBeUndefined();
    expect(withoutAgentMarkers({ PATH: '/bin', CLAUDECODE: '1', CODEX_THREAD_ID: 'x' })).toEqual({ PATH: '/bin' });
  });
});

describe('agent for a goal', () => {
  it('the user choice wins, then the creator, then the default', () => {
    const db = createTestDb();
    const byCodex = createGoal(db, { title: 't', objective: 'o', createdBy: 'codex' });
    expect(agentForGoal(byCodex, 'claude')).toBe('codex');
    expect(agentForGoal(setWorkerAgent(db, byCodex.id, 'claude'), 'codex')).toBe('claude');
    const unknown = createGoal(db, { title: 't', objective: 'o' });
    expect(agentForGoal(unknown, 'claude')).toBe('claude');
    expect(agentForGoal(unknown, 'codex')).toBe('codex');
  });

  it('reads defaultAgent from config.json and uses Claude Code for a missing or wrong value', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'brain-cfg-')), 'config.json');
    expect(readDefaultAgent(file)).toBe('claude');
    fs.writeFileSync(file, '{"defaultAgent":"codex"}');
    expect(readDefaultAgent(file)).toBe('codex');
    fs.writeFileSync(file, '{"defaultAgent":"gemini"}');
    expect(readDefaultAgent(file)).toBe('claude');
  });
});
