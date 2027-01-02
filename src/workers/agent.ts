import type { Agent } from '../services/agents.js';
import type { WorkerRun } from '../services/workers.js';
import { codexSession } from './codex.js';
import { claudeSession, workerArgs, workerSystemPrompt, type WorkerMessage } from './protocol.js';

/**
 * The protocol state of one worker process. A session does no I/O: each method returns the JSON
 * messages to write to the process, one per line.
 */
export interface AgentSession {
  /** Messages to write right after the process starts. */
  open(): unknown[];
  /** Messages that give the agent a user message and start a turn. */
  turn(text: string): unknown[];
  /** Reads one output line: what happened, and what to answer at once without the user. */
  onLine(line: string): { messages: WorkerMessage[]; send: unknown[] };
  /** Messages that carry the user's decision on a permission request. */
  decide(requestId: string, decision: 'allow' | 'deny', input: Record<string, unknown>, note?: string): unknown[];
}

/** The arguments and the session for a run, by the agent stored on the run. */
export function agentLaunch(run: WorkerRun): { args: string[]; session: AgentSession } {
  const systemPrompt = workerSystemPrompt(run.goalId, run.agent as Agent);
  const resumeSessionId = run.sessionId ?? undefined;
  return run.agent === 'codex'
    ? { args: ['app-server'], session: codexSession({ cwd: run.cwd, systemPrompt, resumeSessionId }) }
    : { args: workerArgs({ systemPrompt, resumeSessionId }), session: claudeSession() };
}
