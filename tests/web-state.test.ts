import { describe, it, expect } from 'vitest';
// @ts-expect-error plain browser JS module without types
import { approvalTitle, grouped, groupOf, latestEvidence, requestText, stateIcon, stateText } from '../web/state.js';

const goal = (o: Record<string, unknown> = {}) => ({
  id: 'g', status: 'EXECUTING', openQuestions: 0, pendingApprovals: 0, run: null, updatedAt: '2027-01-01', ...o,
});
const run = (status: string) => ({ status });

describe('goal groups', () => {
  it('puts what waits on the user before every other state', () => {
    expect(groupOf(goal({ openQuestions: 1, status: 'BLOCKED', run: run('working') }))).toBe('needs');
    expect(groupOf(goal({ pendingApprovals: 1 }))).toBe('needs');
  });
  it('separates running, stuck, finished and idle goals', () => {
    expect(groupOf(goal({ run: run('working') }))).toBe('running');
    expect(groupOf(goal({ status: 'BLOCKED' }))).toBe('stuck');
    expect(groupOf(goal({ run: run('failed') }))).toBe('stuck');
    expect(groupOf(goal({ status: 'COMPLETED', run: run('failed') }))).toBe('done');
    expect(groupOf(goal({ run: run('stopped') }))).toBe('idle');
  });
  it('keeps failed and cancelled goals apart from done goals', () => {
    expect(groupOf(goal({ status: 'FAILED' }))).toBe('failed');
    expect(groupOf(goal({ status: 'CANCELLED' }))).toBe('cancelled');
  });
  it('names the state the same way everywhere, and never "in progress" without a worker', () => {
    const text = (o: Record<string, unknown>) => stateText(goal(o));
    expect(text({})).toBe('No worker');
    expect(text({ run: run('stopped') })).toBe('Worker stopped');
    expect(text({ run: run('failed') })).toBe('Worker failed');
    expect(text({ status: 'BLOCKED' })).toBe('Blocked');
    expect(text({ status: 'FAILED' })).toBe('Failed');
    expect(text({ status: 'COMPLETED' })).toBe('Done');
    expect(text({ openQuestions: 1 })).toBe('1 question');
    expect(text({ openQuestions: 1, pendingApprovals: 1 })).toBe('2 decisions');
    expect(stateIcon(goal({ run: run('failed') }))).toBe('alert');
    expect(stateIcon(goal({ status: 'BLOCKED' }))).toBe('stuck');
  });
  it('orders groups by urgency and goals by newest change, and drops empty groups', () => {
    const out = grouped([goal({ id: 'a' }), goal({ id: 'b', updatedAt: '2027-01-02' }), goal({ id: 'c', openQuestions: 2 })]);
    expect(out.map((x: { key: string }) => x.key)).toEqual(['needs', 'idle']);
    expect(out[1].goals.map((g: { id: string }) => g.id)).toEqual(['b', 'a']);
  });
});

describe('approval request', () => {
  it('shows a plain command as the command', () => {
    expect(requestText('{"command":"git push","description":"Push it"}')).toBe('git push\n\n# Push it');
  });
  it('shows every field when the request holds more than a command', () => {
    expect(requestText('{"command":"rm x","dangerouslyDisableSandbox":true}')).toContain('"dangerouslyDisableSandbox": true');
    expect(requestText('{"file_path":"a","content":"b"}')).toContain('"content": "b"');
    expect(requestText('not json')).toBe('not json');
    expect(requestText(null)).toBe('');
  });
  it('leaves the command out of the heading only when it shows in full below', () => {
    const requestJson = '{"command":"git push origin x"}';
    expect(approvalTitle({ toolName: 'Bash', action: 'Bash: Push the branch — git push origin x', requestJson })).toBe('Push the branch');
    expect(approvalTitle({ toolName: 'Bash', action: 'Bash: Push the branch — something else', requestJson })).toBe('Push the branch — something else');
    expect(approvalTitle({ toolName: 'Bash', action: 'Bash: git push origin x', requestJson })).toBe('git push origin x');
  });
});

it('picks the newest evidence of a criterion', () => {
  const v = [{ id: 1, requirementId: 5 }, { id: 3, requirementId: 5 }, { id: 4, requirementId: 6 }];
  expect(latestEvidence(v, 5).id).toBe(3);
  expect(latestEvidence(v, 7)).toBeUndefined();
});
