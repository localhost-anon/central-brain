import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { redact } from './redact.js';

/**
 * Turns the Claude Code transcripts of one period into a short text: what the user and Claude said
 * (trimmed), and counts for the rest. Tool output never goes in, except the first line of an error.
 */
export interface SessionRef { ref: string; sessionId: string; project: string; cwd: string; start: string; end: string }
export interface DigestStats {
  sessions: number; userMessages: number; toolCalls: number; toolErrors: number; denials: number; interrupts: number;
  outputTokens: number; digestChars: number; fullChars: number;
}
export interface Digest { text: string; sessions: SessionRef[]; stats: DigestStats }
export interface DigestOptions { root: string; from: Date; to: Date; projectOf: (cwd: string) => string; budget?: number }

const USER_CHARS = 1500;
const CLAUDE_CHARS = 600;
export const DIGEST_BUDGET = 400_000;

interface Sess {
  id: string; cwd: string; start: string; end: string; lines: string[]; user: number;
  tokens: number; errors: Map<string, number>; denials: number; interrupts: number;
}
type Entry = Record<string, any>;

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.ceil(n * 0.7))} […] ${s.slice(-Math.floor(n * 0.3))}`);
const bump = <K>(m: Map<K, number>, k: K, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const top = (m: Map<string, number>, n: number, min = 1) =>
  [...m].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => `- ${c}x ${k}`).join('\n') || '- none';

/** Removes the text that Claude Code puts into user turns: the user did not write it. */
export function userText(raw: string): string {
  if (/^\s*(<task-notification|<local-command|<bash-std|Caveat:|<teammate-message|Base directory for this skill)/.test(raw)) return '';
  return raw
    .replace(/<system-reminder>[\s\S]*?(<\/system-reminder>|$)/g, '')
    .replace(/<command-name>(.*?)<\/command-name>/g, '$1')
    .replace(/<command-args>([\s\S]*?)<\/command-args>/g, ' $1')
    .replace(/<command-message>[\s\S]*?<\/command-message>/g, '')
    .trim();
}

const TELLING = /error|fail|denied|not found|no such|cannot|can't|invalid|refused|timed? ?out|unable|missing|fatal|exception/i;

/** One line for errors of the same kind, so that repeats add up. */
export function errorSignature(tool: string, text: string): string {
  const lines = text.replace(/<\/?tool_use_error>/g, '').split('\n').map(l => l.trim()).filter(l => l && !/^Exit code \d+$/.test(l));
  // A failed command prints its normal output too: prefer the line that tells what went wrong.
  const line = lines.find(l => TELLING.test(l)) ?? (tool === 'Bash' ? lines.at(-1) : lines[0]) ?? 'no message';
  const plain = redact(line)
    .replace(/\b[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}\b/gi, '<id>')
    .replace(/(?:\/[\w.@-]+){2,}/g, '<path>').replace(/\d+/g, '#');
  return `${tool}: ${plain.slice(0, 140)}`;
}

/** "git -C x status" and "git status" count as one command kind. Setup before the command does not count. */
export function commandKind(cmd: string): string {
  const step = cmd.split(/\n|&&|;/).map(x => x.trim().replace(/^(\w+=("[^"]*"|'[^']*'|\$\([^)]*\)|\S*)\s*)+/, ''))
    .find(x => x && !/^(#|cd\b|export\b|set\b|source\b|\.\s|mkdir\b|echo\b|for\b|while\b|if\b|do\b|done\b|then\b|fi\b|function\b|return\b|local\b|[\w-]+\s*\(\)|[{}])/.test(x));
  if (!step) return 'other';
  const words = step.split(/\s+/).filter((w, i, all) => !w.startsWith('-') && !/^-[Co]$/.test(all[i - 1] ?? ''));
  const name = (words[0] ?? '').split('/').pop()!;
  const sub = /^(git|npm|npx|gh|docker|brain|node|launchctl|ssh|claude|python3?|aws|pnpm|cargo)$/.test(name) && /^[\w$@./-]+$/.test(words[1] ?? '') ? words[1]! : '';
  return redact(`${name} ${sub.includes('/') ? path.basename(sub) : sub}`.trim()).slice(0, 80) || 'other';
}

function transcripts(dir: string, sinceMs: number): string[] {
  const found: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) found.push(...transcripts(p, sinceMs));
    else if (e.isFile() && p.endsWith('.jsonl') && fs.statSync(p).mtimeMs >= sinceMs) found.push(p);
  }
  return found;
}

const blockText = (c: unknown): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map(b => (b?.type === 'text' ? b.text : '')).filter(Boolean).join('\n') : '';

/** Gives every session its whole text when it fits, and an equal share of what is left when it does not. */
export function shareBudget(sizes: number[], budget: number): number[] {
  const out = new Array<number>(sizes.length).fill(0);
  let left = budget;
  const order = sizes.map((s, i) => [s, i] as const).sort((a, b) => a[0] - b[0]);
  order.forEach(([size, i], n) => {
    out[i] = Math.min(size, Math.floor(left / (order.length - n)));
    left -= out[i]!;
  });
  return out;
}

/** Keeps the start and, mostly, the end of a session: results and complaints come late. */
function fit(lines: string[], max: number): string {
  const all = lines.join('\n');
  if (all.length <= max) return all;
  const head: string[] = [], tail: string[] = [];
  let used = 60, h = 0, t = lines.length - 1;
  while (h <= t) {
    const fromHead = head.join('').length < max * 0.35;
    const line = fromHead ? lines[h]! : lines[t]!;
    if (used + line.length + 1 > max) break;
    used += line.length + 1;
    if (fromHead) { head.push(line); h++; } else { tail.unshift(line); t--; }
  }
  return [...head, `[… ${t - h + 1} messages left out …]`, ...tail].join('\n');
}

export async function buildDigest(o: DigestOptions): Promise<Digest> {
  const from = o.from.toISOString(), to = o.to.toISOString();
  const sessions = new Map<string, Sess>();
  const errors = new Map<string, number>(), commands = new Map<string, number>(), tools = new Map<string, number>();
  const denialKinds = new Map<string, number>(), tokensBy = new Map<string, number>();
  const seen = new Set<string>(), seenMessages = new Set<string>();
  let toolCalls = 0, toolErrors = 0;

  for (const file of fs.existsSync(o.root) ? transcripts(o.root, o.from.getTime()) : []) {
    const toolNames = new Map<string, string>();
    const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
      let e: Entry;
      try { e = JSON.parse(line); } catch { continue; } // a session may still be writing its last line
      if ((e.type !== 'user' && e.type !== 'assistant') || typeof e.timestamp !== 'string') continue;
      const blocks: Entry[] = Array.isArray(e.message?.content) ? e.message.content : [];
      // Tool names are needed for results inside the period, so read them before the time filter.
      if (e.type === 'assistant') for (const b of blocks) if (b.type === 'tool_use') toolNames.set(b.id, b.name);
      if (e.timestamp <= from || e.timestamp > to || !e.sessionId) continue;
      if (e.uuid) { if (seen.has(e.uuid)) continue; seen.add(e.uuid); } // resumed sessions copy old entries

      let s = sessions.get(e.sessionId);
      if (!s) {
        s = { id: e.sessionId, cwd: e.cwd ?? '', start: e.timestamp, end: e.timestamp, lines: [], user: 0, tokens: 0, errors: new Map(), denials: 0, interrupts: 0 };
        sessions.set(e.sessionId, s);
      }
      if (e.timestamp < s.start) s.start = e.timestamp;
      if (e.timestamp > s.end) s.end = e.timestamp;
      const side = e.isSidechain === true;

      if (e.type === 'assistant') {
        const u = e.message?.usage, mid = e.message?.id;
        if (u && mid && !seenMessages.has(mid)) { seenMessages.add(mid); s.tokens += u.output_tokens ?? 0; }
        for (const b of blocks) {
          if (b.type === 'tool_use') {
            toolCalls++;
            bump(tools, b.name);
            if (b.name === 'Bash' && typeof b.input?.command === 'string') bump(commands, commandKind(b.input.command));
          } else if (b.type === 'text' && !side && b.text?.trim()) {
            s.lines.push(`CLAUDE: ${clip(redact(b.text.trim()), CLAUDE_CHARS)}`);
          }
        }
        continue;
      }

      if (e.toolDenialKind) { s.denials++; bump(denialKinds, String(e.toolDenialKind)); }
      for (const b of blocks) {
        if (b.type !== 'tool_result' || !b.is_error) continue;
        const sig = errorSignature(toolNames.get(b.tool_use_id) ?? 'tool', blockText(b.content));
        toolErrors++;
        bump(errors, sig); bump(s.errors, sig);
        if (!side) s.lines.push(`ERROR: ${sig}`);
      }
      if (side || e.isMeta || e.isCompactSummary || e.isVisibleInTranscriptOnly) continue;
      const raw = blockText(e.message?.content);
      if (raw.startsWith('[Request interrupted')) { s.interrupts++; s.lines.push('USER STOPPED CLAUDE'); continue; }
      const text = userText(raw);
      if (!text) continue;
      s.user++;
      s.lines.push(`USER: ${clip(redact(text), USER_CHARS)}`);
    }
  }

  const list = [...sessions.values()].filter(s => s.lines.length).sort((a, b) => a.start.localeCompare(b.start));
  const refs: SessionRef[] = list.map((s, i) => ({ ref: `S${i + 1}`, sessionId: s.id, project: o.projectOf(s.cwd), cwd: s.cwd, start: s.start, end: s.end }));
  for (const s of sessions.values()) bump(tokensBy, o.projectOf(s.cwd), s.tokens);
  const sizes = list.map(s => s.lines.reduce((n, l) => n + l.length + 1, 0));
  const shares = shareBudget(sizes, o.budget ?? DIGEST_BUDGET);
  const parts = list.map((s, i) => {
    const r = refs[i]!;
    return `## ${r.ref} | project ${r.project} | ${r.start.slice(0, 16)} to ${r.end.slice(0, 16)} UTC | ${s.user} user messages, ${[...s.errors.values()].reduce((a, b) => a + b, 0)} tool errors, ${s.denials} denied calls, ${s.interrupts} stops\n${fit(s.lines, shares[i]!)}`;
  });
  const sum = (f: (s: Sess) => number) => [...sessions.values()].reduce((n, s) => n + f(s), 0);
  const text = `# Counts for the whole period
Tool errors, grouped:
${top(errors, 30, 2)}
Denied tool calls, by kind:
${top(denialKinds, 10)}
Most used tools:
${top(tools, 20)}
Most used shell commands:
${top(commands, 25, 3)}
Output tokens per project:
${top(tokensBy, 20)}

# Sessions
${parts.join('\n\n')}`;
  return {
    text, sessions: refs,
    stats: {
      sessions: list.length, userMessages: sum(s => s.user), toolCalls, toolErrors, denials: sum(s => s.denials), interrupts: sum(s => s.interrupts),
      outputTokens: sum(s => s.tokens), digestChars: text.length, fullChars: sizes.reduce((a, b) => a + b, 0),
    },
  };
}
