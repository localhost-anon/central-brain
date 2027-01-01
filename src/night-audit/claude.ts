import { spawn } from 'node:child_process';
import { redact } from './redact.js';

/** One headless Claude call that can only read its prompt and answer: no tools, MCP, hooks or skills. */
export interface ClaudeAnswer { output: unknown; costUsd: number | null }

export function claudeArguments(model: string, system: string, schema: object): string[] {
  return [
    '-p', '--model', model, '--output-format', 'json', '--json-schema', JSON.stringify(schema), '--system-prompt', system,
    '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
  ];
}

export function askClaude(o: {
  prompt: string; system: string; schema: object; model: string; cwd: string; command?: string[]; timeoutMs?: number;
}): Promise<ClaudeAnswer> {
  const [bin, ...pre] = o.command ?? ['claude'];
  return new Promise((resolve, reject) => {
    const child = spawn(bin!, [...pre, ...claudeArguments(o.model, o.system, o.schema)], {
      cwd: o.cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: o.timeoutMs ?? 20 * 60_000,
    });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.stdin.on('error', () => { /* the exit handler reports why the process went away */ });
    child.on('error', e => reject(new Error(`Claude did not start: ${e.message}`)));
    child.on('close', (code, signal) => {
      let r: Record<string, any> | undefined;
      try { r = JSON.parse(out); } catch { /* reported below */ }
      if (signal) return reject(new Error(`Claude was stopped (${signal}), probably by the time limit`));
      if (code !== 0 || !r || r.is_error) {
        const why = String(r?.result ?? '') || err.trim() || 'no output';
        return reject(new Error(`Claude failed (exit ${code}): ${redact(why).slice(0, 300)}`));
      }
      if (!r.structured_output) return reject(new Error('Claude gave no structured answer'));
      resolve({ output: r.structured_output, costUsd: typeof r.total_cost_usd === 'number' ? r.total_cost_usd : null });
    });
    child.stdin.end(o.prompt);
  });
}
