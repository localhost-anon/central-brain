// Stands in for `codex app-server` (JSON-RPC over stdio). FAKE_CODEX picks the scenario.
import fs from 'node:fs';
import readline from 'node:readline';

const log = (o) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(o) + '\n');
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const scenario = process.env.FAKE_CODEX ?? 'stall';
const threadId = 'codex-thread-1';
let turn = 0;
log({ argv: process.argv.slice(2), markers: ['CLAUDECODE', 'CODEX_THREAD_ID'].filter(k => process.env[k]) });

const note = (method, params) => out({ method, params: { threadId, ...params } });
const done = (status = 'completed', error = null) => note('turn/completed', { turn: { id: `turn-${turn}`, status, error } });

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  log(m);
  if (m.method === 'initialize') { out({ id: m.id, result: { userAgent: 'fake' } }); return; }
  if (m.method === 'thread/start' || m.method === 'thread/resume') {
    if (scenario === 'no-thread') { out({ id: m.id, error: { code: -32600, message: 'no rollout found' } }); return; }
    out({ id: m.id, result: { thread: { id: threadId } } });
    if (scenario === 'no-brain') note('mcpServer/startupStatus/updated', { name: 'central-brain', status: 'failed', error: 'boom' });
    return;
  }
  if (m.method === 'turn/steer') { out({ id: m.id, result: { turnId: `turn-${turn}` } }); done(); return; }
  if (m.method === 'turn/start') {
    turn += 1;
    out({ id: m.id, result: { turn: { id: `turn-${turn}` } } });
    note('turn/started', { turn: { id: `turn-${turn}` } });
    note('item/completed', { item: { type: 'agentMessage', id: `m${turn}`, text: `codex turn ${turn}` } });
    out('not json at all');
    if (scenario === 'failed-turn') { done('failed', { message: 'usage limit reached' }); return; }
    if (scenario === 'sub-agent') out({ method: 'turn/completed', params: { threadId: 'other', turn: { id: 'x', status: 'failed', error: { message: 'sub-agent' } } } });
    if (scenario === 'permission' && turn === 1) {
      out({ id: 0, method: 'item/commandExecution/requestApproval', params: { threadId, turnId: 'turn-1', itemId: 'c1', command: "/bin/zsh -lc 'git push'", cwd: '/tmp', reason: 'Push the branch' } });
      return;
    }
    if (scenario === 'brain-tool' && turn === 1) {
      out({ id: 7, method: 'mcpServer/elicitation/request', params: { threadId, turnId: 'turn-1', serverName: 'central-brain', mode: 'form', message: 'Allow?', _meta: { codex_approval_kind: 'mcp_tool_call' } } });
      return;
    }
    done();
    return;
  }
  if (m.id !== undefined && m.result && m.method === undefined) {
    // An answer to our request. After a denial with a note, the turn ends with the steer message.
    if (scenario === 'permission' && m.result.decision === 'decline' && process.env.FAKE_WAIT_STEER) return;
    done();
  }
});
process.stdin.on('end', () => process.exit(0));
