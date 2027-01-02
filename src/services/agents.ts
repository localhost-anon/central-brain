import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The coding agents that can create a goal and run a worker. */
export const AGENTS = ['claude', 'codex'] as const;
export type Agent = typeof AGENTS[number];

export const isAgent = (v: unknown): v is Agent => (AGENTS as readonly unknown[]).includes(v);

/** The agent behind an MCP connection, from the client name it sends ("claude-code", "codex-mcp-client"). */
export function agentFromClientName(name: string | undefined): Agent | undefined {
  return AGENTS.find(a => name?.toLowerCase().startsWith(a));
}

/** Variables that an agent sets for the commands it runs. */
const MARKERS: Record<Agent, string[]> = {
  claude: ['CLAUDECODE'],
  codex: ['CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CODEX_CI'],
};

/** The agent that runs this CLI command. Markers of both agents (one started the other) give no answer. */
export function agentFromEnv(env: NodeJS.ProcessEnv): Agent | undefined {
  const found = AGENTS.filter(a => MARKERS[a].some(k => env[k]));
  return found.length === 1 ? found[0] : undefined;
}

/** The environment without agent markers, so a worker's own commands show only the worker's agent. */
export function withoutAgentMarkers(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const drop = new Set(Object.values(MARKERS).flat());
  return Object.fromEntries(Object.entries(env).filter(([k]) => !drop.has(k)));
}

/** `defaultAgent` in config.json: the worker for a goal with no known creating agent. */
export function readDefaultAgent(configPath = path.join(os.homedir(), '.central-brain', 'config.json')): Agent {
  try {
    const v = JSON.parse(fs.readFileSync(configPath, 'utf8')).defaultAgent;
    return isAgent(v) ? v : 'claude';
  } catch { return 'claude'; }
}

/** The user's choice wins, then the agent that created the goal, then the default. */
export function agentForGoal(goal: { workerAgent: string | null; createdBy: string | null }, fallback: Agent): Agent {
  return [goal.workerAgent, goal.createdBy].find(isAgent) ?? fallback;
}
