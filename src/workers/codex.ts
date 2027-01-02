// The only module that knows the `codex app-server` protocol: JSON-RPC over stdio, one object per
// line, without the "jsonrpc" field (confirmed by probe, Codex CLI 0.172.0).
import { randomUUID } from 'node:crypto';
import type { AgentSession } from './agent.js';
import type { WorkerMessage } from './protocol.js';

const BRAIN = 'central-brain';
const DENIED = 'The user denied this in the Brain UI.';
const NO_USER_INPUT = 'The user cannot answer here. Record the question with brain_question_add, then end your turn.';

type Obj = Record<string, any>;
const input = (text: string) => [{ type: 'text', text, text_elements: [] }];
/** Codex passes on some provider errors as the raw JSON body. */
function plainMessage(message: unknown): unknown {
  try { return JSON.parse(String(message))?.error?.message ?? message; } catch { return message; }
}
const errorText = (e: Obj | null | undefined, fallback: string) =>
  [plainMessage(e?.message), e?.additionalDetails].filter(Boolean).join(' — ') || fallback;

/**
 * Codex reports `/bin/zsh -lc 'git push'`; the user needs to see `git push`. Only a system shell with
 * one complete quoted argument is unwrapped. Anything else shows unchanged, because a shortened text
 * could hide what really runs: another program named `sh`, more arguments, or an expansion.
 */
function bareCommand(command: unknown): string {
  const c = String(command ?? '');
  const m = c.match(/^(?:\/usr)?\/bin\/(?:zsh|bash|sh) -l?c (?:'((?:[^']|'\\''|'"'"')*)'|"((?:[^"\\$`]|\\[\s\S])*)")$/);
  if (!m) return c;
  return m[1] !== undefined ? m[1].replace(/'\\''|'"'"'/g, "'") : m[2]!.replace(/\\(["\\$`])/g, '$1');
}

export function codexSession(o: { cwd: string; systemPrompt: string; resumeSessionId?: string }): AgentSession {
  let nextId = 0;
  let threadId: string | undefined;
  let turnId: string | undefined;
  /** A turn asked for before the thread is ready. */
  let held: string | undefined;
  /** Requests we sent, by id, until their response arrives. */
  const sent = new Map<number, string>();
  /** Approval requests from Codex that wait for the user. */
  const asked = new Map<string, { id: unknown; method: string; params: Obj }>();
  /** Codex counts its request ids from 0 in every process, so a card of an earlier process must not match. */
  const processKey = randomUUID();
  /** Files of a file change, by thread and item: its approval request names only the item. */
  const files = new Map<string, string[]>();

  const itemKey = (p: Obj, itemId: unknown) => JSON.stringify([p.threadId, itemId]);

  const request = (method: string, params: Obj) => {
    const id = ++nextId;
    sent.set(id, method);
    return { id, method, params };
  };
  const startTurn = (text: string) => request('turn/start', { threadId, input: input(text) });

  const openThread = () => {
    const params = {
      cwd: o.cwd, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'workspace-write',
      // Wider access in the user's own Codex config must not skip the approval cards.
      config: { 'sandbox_workspace_write.network_access': false, 'sandbox_workspace_write.writable_roots': [] },
      developerInstructions: o.systemPrompt,
    };
    return o.resumeSessionId
      ? request('thread/resume', { ...params, threadId: o.resumeSessionId })
      : request('thread/start', params);
  };

  function onResponse(m: Obj): { messages: WorkerMessage[]; send: unknown[] } {
    const method = sent.get(m.id);
    sent.delete(m.id);
    if (m.error) {
      // A note that arrives after its turn ended is not a reason to stop the worker.
      if (!method || method === 'turn/steer') return { messages: [], send: [] };
      return { messages: [{ kind: 'fatal', reason: `Codex refused ${method}: ${errorText(m.error, 'unknown error')}` }], send: [] };
    }
    if (method === 'initialize') return { messages: [], send: [{ method: 'initialized' }, openThread()] };
    if (method === 'thread/start' || method === 'thread/resume') {
      threadId = String(m.result.thread.id);
      const send = held === undefined ? [] : [startTurn(held)];
      held = undefined;
      return { messages: [{ kind: 'init', sessionId: threadId }], send };
    }
    if (method === 'turn/start') turnId = m.result?.turn?.id ?? turnId;
    return { messages: [], send: [] };
  }

  /** A request from Codex: an approval for the user, or something to answer at once. */
  function onRequest(m: Obj): { messages: WorkerMessage[]; send: unknown[] } {
    const p: Obj = m.params ?? {};
    const answer = (result: unknown) => ({ messages: [], send: [{ id: m.id, result }] });
    const ask = (toolName: string, toolInput: Obj, description?: string | null) => {
      const requestId = `${processKey}:${m.id}`;
      asked.set(requestId, { id: m.id, method: m.method, params: p });
      return {
        messages: [{ kind: 'permission' as const, requestId, toolName, input: toolInput, ...(description ? { description } : {}) }],
        send: [],
      };
    };
    // Nobody can judge a request without a target, so it gets no card.
    const declineUnknown = (what: string) => ({
      messages: [{ kind: 'tool_result' as const, isError: true, text: `Declined: Codex did not say ${what}.` }],
      send: [{ id: m.id, result: { decision: 'decline' } }],
    });
    switch (m.method) {
      case 'item/commandExecution/requestApproval': {
        const net = p.networkApprovalContext;
        const command = p.command ? bareCommand(p.command) : '';
        const host = net ? `Network access to ${net.host}` : '';
        if (!command && !host) return declineUnknown('which command it wants to run');
        const raw = command && command !== p.command ? { raw_command: p.command } : {};
        return ask('Bash', { command: command || host, ...raw, ...(p.cwd ? { cwd: p.cwd } : {}) }, [command && host, p.reason].filter(Boolean).join(' — '));
      }
      case 'item/fileChange/requestApproval': {
        const paths = files.get(itemKey(p, p.itemId)) ?? [];
        if (!paths.length) return declineUnknown('which files it wants to change');
        return ask('Edit', { file_path: paths.join(', '), ...(p.grantRoot ? { grantRoot: p.grantRoot } : {}) }, p.reason);
      }
      case 'item/permissions/requestApproval':
        return ask('Permissions', { permissions: p.permissions, cwd: p.cwd }, p.reason);
      case 'mcpServer/elicitation/request':
        if (p._meta?.codex_approval_kind !== 'mcp_tool_call') return answer({ action: 'decline', content: null, _meta: null });
        // Brain tools are how the worker does its job, and Claude workers do not ask for them either.
        if (p.serverName === BRAIN) return answer({ action: 'accept', content: {}, _meta: null });
        return ask(`mcp__${p.serverName}`, { arguments: p._meta?.tool_params ?? null }, p.message);
      case 'item/tool/requestUserInput':
        return answer({ answers: Object.fromEntries((p.questions ?? []).map((q: Obj) => [q.id, { answers: [NO_USER_INPUT] }])) });
      default:
        return { messages: [], send: [{ id: m.id, error: { code: -32601, message: `Not supported by the Brain UI: ${m.method}` } }] };
    }
  }

  const changedPaths = (item: Obj): string[] => (item.changes ?? []).filter((c: Obj) => c.path)
    .map((c: Obj) => (c.kind?.move_path ? `${c.path} → ${c.kind.move_path}` : String(c.path)));

  function onItemStarted(item: Obj): WorkerMessage[] {
    const tool = (name: string, toolInput: Obj): WorkerMessage[] => [{ kind: 'assistant', texts: [], tools: [{ name, input: toolInput }] }];
    switch (item.type) {
      case 'commandExecution': return tool('Bash', { command: bareCommand(item.command) });
      case 'fileChange': {
        return tool('Edit', { file_path: changedPaths(item).join(', ') });
      }
      case 'mcpToolCall': return tool(`mcp__${item.server}__${item.tool}`, item.arguments ?? {});
      case 'webSearch': return tool('WebSearch', { pattern: item.query ?? '' });
      default: return [];
    }
  }

  function onItemCompleted(item: Obj): WorkerMessage[] {
    const failed = (text: string): WorkerMessage[] => [{ kind: 'tool_result', isError: true, text }];
    switch (item.type) {
      case 'agentMessage': return item.text?.trim() ? [{ kind: 'assistant', texts: [item.text.trim()], tools: [] }] : [];
      case 'commandExecution':
        return item.status === 'failed' ? failed(item.aggregatedOutput?.trim() || `Command failed with exit code ${item.exitCode ?? 'unknown'}`) : [];
      case 'mcpToolCall': return item.status === 'failed' ? failed(errorText(item.error, `${item.tool} failed`)) : [];
      case 'fileChange': return item.status === 'failed' ? failed('File change failed') : [];
      default: return [];
    }
  }

  function onNotification(m: Obj): WorkerMessage[] {
    const p: Obj = m.params ?? {};
    if (m.method === 'mcpServer/startupStatus/updated') {
      const ours = !p.threadId || !threadId || p.threadId === threadId;
      return ours && p.name === BRAIN && p.status === 'failed'
        ? [{ kind: 'fatal', reason: `Codex could not start the ${BRAIN} MCP server: ${p.error ?? 'unknown error'}` }] : [];
    }
    // A sub-agent can ask to change files too, so its paths count before its other messages are dropped.
    if (p.item?.type === 'fileChange') {
      if (m.method === 'item/started') files.set(itemKey(p, p.item.id), changedPaths(p.item));
      if (m.method === 'item/completed') files.delete(itemKey(p, p.item.id));
    }
    // Codex can run sub-agents in threads of their own; only this worker's thread drives the run.
    if (!threadId || p.threadId !== threadId) return [];
    switch (m.method) {
      case 'turn/started': turnId = p.turn?.id; return [];
      case 'item/started': return onItemStarted(p.item ?? {});
      case 'item/completed': return onItemCompleted(p.item ?? {});
      case 'turn/completed':
        turnId = undefined;
        return p.turn?.status === 'failed'
          ? [{ kind: 'fatal', reason: `Codex stopped: ${errorText(p.turn.error, 'the turn failed')}` }]
          : [{ kind: 'result', sessionId: threadId, isError: p.turn?.status !== 'completed', text: '' }];
      default: return [];
    }
  }

  return {
    open: () => [request('initialize', { clientInfo: { name: 'central-brain-ui', title: 'Central Brain', version: '0.1.0' }, capabilities: null })],
    turn(text) {
      if (threadId) return [startTurn(text)];
      held = text;
      return [];
    },
    onLine(line) {
      let m: Obj;
      try { m = JSON.parse(line); } catch { return { messages: [], send: [] }; }
      if (!m || typeof m !== 'object') return { messages: [], send: [] };
      if (typeof m.method === 'string') return m.id === undefined ? { messages: onNotification(m), send: [] } : onRequest(m);
      return m.id === undefined ? { messages: [], send: [] } : onResponse(m);
    },
    decide(requestId, decision, _input, note) {
      const req = asked.get(requestId);
      if (!req) return [];
      asked.delete(requestId);
      const allow = decision === 'allow';
      const result = req.method === 'item/permissions/requestApproval'
        ? { permissions: allow ? Object.fromEntries(Object.entries(req.params.permissions ?? {}).filter(([, v]) => v !== null)) : {}, scope: 'turn' }
        : req.method === 'mcpServer/elicitation/request'
          ? { action: allow ? 'accept' : 'decline', content: allow ? {} : null, _meta: null }
          : { decision: allow ? 'accept' : 'decline' };
      const out: unknown[] = [{ id: req.id, result }];
      // The protocol has no field for a reason, so the note goes into the running turn.
      if (!allow && note && turnId) out.push(request('turn/steer', { threadId, expectedTurnId: turnId, input: input(`${DENIED} Their note: ${note}`) }));
      return out;
    },
  };
}
