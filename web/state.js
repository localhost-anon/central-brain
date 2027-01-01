// Pure display rules for goals and approvals. No DOM here, so the tests can import it.
export const TERMINAL = ['COMPLETED', 'FAILED', 'CANCELLED'];
export const ACTIVE_RUN = ['queued', 'starting', 'working', 'waiting_answers', 'waiting_approval'];
export const GROUPS = [
  ['needs', 'Needs you'], ['running', 'Running'], ['stuck', 'Stuck'], ['idle', 'No worker'], ['done', 'Done'],
  ['failed', 'Failed'], ['cancelled', 'Cancelled'],
];

export const waits = g => g.openQuestions + g.pendingApprovals;

/** The one group a goal belongs to. What waits on the user wins over every other state. */
export function groupOf(g) {
  if (waits(g) > 0) return 'needs';
  if (TERMINAL.includes(g.status)) return g.status === 'COMPLETED' ? 'done' : g.status.toLowerCase();
  if (g.run && ACTIVE_RUN.includes(g.run.status)) return 'running';
  if (g.status === 'BLOCKED' || g.run?.status === 'failed') return 'stuck';
  return 'idle';
}

/** The state of one goal in words. The board, the map and the goal page all use this, so they always agree. */
export function stateText(g) {
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  switch (groupOf(g)) {
    case 'needs': return g.pendingApprovals && g.openQuestions ? count(waits(g), 'decision')
      : g.pendingApprovals ? count(g.pendingApprovals, 'approval') : count(g.openQuestions, 'question');
    case 'running': return 'Running';
    case 'stuck': return g.status === 'BLOCKED' ? 'Blocked' : 'Worker failed';
    case 'idle': return { stopped: 'Worker stopped', completed: 'Worker finished' }[g.run?.status] ?? 'No worker';
    case 'failed': return 'Failed';
    case 'cancelled': return 'Cancelled';
    default: return 'Done';
  }
}

/** The icon of that state: a worker that crashed gets the alert, not the pause of a blocked goal. */
export const stateIcon = g => (groupOf(g) === 'stuck' && g.status !== 'BLOCKED' ? 'alert' : groupOf(g));

/** Goals in group order, newest first inside a group; empty groups are left out. */
export function grouped(goals) {
  return GROUPS.map(([key, label]) => ({
    key, label,
    goals: goals.filter(g => groupOf(g) === key).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  })).filter(x => x.goals.length);
}

/**
 * What an approval asks for, in full. A plain shell command shows as the command itself; any request
 * with other fields shows as JSON, so nothing that the user allows is ever hidden.
 */
export function requestText(requestJson) {
  if (!requestJson) return '';
  let v;
  try { v = JSON.parse(requestJson); } catch { return String(requestJson); }
  if (v && typeof v === 'object' && typeof v.command === 'string'
    && Object.keys(v).every(k => k === 'command' || k === 'description')) {
    return typeof v.description === 'string' && v.description ? `${v.command}\n\n# ${v.description}` : v.command;
  }
  return JSON.stringify(v, null, 2);
}

/**
 * The heading of an approval. The server writes "Tool: description — command"; the tool name and a command
 * that shows in full right below are left out of the heading.
 */
export function approvalTitle(a) {
  let t = String(a.action ?? '');
  if (a.toolName && t.startsWith(`${a.toolName}: `)) t = t.slice(a.toolName.length + 2);
  const cut = t.indexOf(' — ');
  if (cut > 0 && requestText(a.requestJson).startsWith(t.slice(cut + 3).replace(/(…|\.\.\.)$/, ''))) t = t.slice(0, cut);
  return t || 'Action';
}

/** The newest verification of a criterion, or undefined. */
export const latestEvidence = (verifications, requirementId) =>
  verifications.filter(v => v.requirementId === requirementId).sort((a, b) => b.id - a.id)[0];
