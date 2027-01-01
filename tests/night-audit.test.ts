import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTestDb } from './helpers.js';
import { fakeEmbedder } from '../src/services/embedder.js';
import { addProject } from '../src/services/projects.js';
import { addLearning } from '../src/services/knowledge.js';
import { createGoal, getGoal, listGoals } from '../src/services/goals.js';
import { goalProject } from '../src/services/goal-project.js';
import { startUiServer } from '../src/web/server.js';
import { redact } from '../src/night-audit/redact.js';
import { buildDigest, commandKind, errorSignature, shareBudget, userText } from '../src/night-audit/digest.js';
import { auditPush, auditWindow, runAudit, similarTitle, MAX_FINDINGS } from '../src/night-audit/run.js';
import { auditView, decide, listReports, saveReport, type Report } from '../src/night-audit/store.js';
import { buildAuditPlist } from '../src/night-audit/agent.js';

const FAKE = ['node', path.resolve('tests/fixtures/fake-audit-claude.mjs')];
const NOW = new Date('2027-01-02T01:00:00.000Z');
let dir: string, root: string, log: string;

beforeEach(() => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'night-audit-'));
  dir = path.join(tmp, 'out'); root = path.join(tmp, 'projects'); log = path.join(tmp, 'call.json');
  fs.mkdirSync(path.join(root, 'p', 's1', 'subagents'), { recursive: true });
  process.env.FAKE_AUDIT_LOG = log;
});
afterEach(() => { for (const k of ['FAKE_AUDIT_LOG', 'FAKE_AUDIT_ANSWER', 'FAKE_AUDIT_FAIL']) delete process.env[k]; });

let n = 0;
const entry = (type: 'user' | 'assistant', content: unknown, extra: Record<string, unknown> = {}) => ({
  type, uuid: `u${n++}`, sessionId: 's1', cwd: '/work/shop', timestamp: '2027-01-01T20:00:00.000Z', message: { id: `m${n}`, content }, ...extra,
});
const write = (entries: unknown[], file = 's1.jsonl') => {
  const p = path.join(root, 'p', file);
  fs.writeFileSync(p, entries.map(e => JSON.stringify(e)).join('\n'));
  fs.utimesSync(p, new Date('2027-01-03'), new Date('2027-01-03')); // the audit skips files that did not change in the period
};
const digest = (o = {}) => buildDigest({ root, from: new Date('2027-01-01T01:00:00Z'), to: NOW, projectOf: () => 'shop', ...o });
const finding = (title: string, session = 'S1') => ({ title, kind: 'automate', project: 'shop', problem: 'p', proposal: 'do it', impact: 'high', effort: 'small', evidence: [{ session, detail: 'seen' }] });
const answer = (...findings: unknown[]) => { process.env.FAKE_AUDIT_ANSWER = JSON.stringify({ summary: 'ok', findings }); };
const report = (o: Partial<Report> = {}): Report => ({ id: '2027-01-01T01-00-00-000Z', createdAt: '', from: '', to: '2027-01-01T01:00:00.000Z', status: 'ok', summary: '', model: 'opus', costUsd: 0, stats: null, findings: [], ...o });

// Joined at run time, so that secret scanners do not report this file.
const SECRETS = [
  ['sk-', 'ant-api03-abcdefghijklmnopqrstuv'], ['ghp', '_abcdefghijklmnopqrstuvwxyz0123456789'], ['AK', 'IAABCDEFGHIJKLMNOP'],
  ['ey', 'JhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcDEF123456'], ['tk', '_abcdefghijk12345'], ['nv', 'api-abcdefghijk12345'],
  ['a1b2c3d4e5f60718', '293a4b5c6d7e8f90'], ['Zx9Kq2Lm7Pw4Rt8V', 'b3Nc6Yd1Hf5Jg0S'],
].map(p => p.join(''));

describe('redact', () => {
  it.each(SECRETS)('hides a known secret format: %s', (s) => {
    expect(redact(`value ${s} end`)).not.toContain(s);
    expect(redact(`value ${s} end`)).toContain('end');
  });
  it.each([
    'DB_PASSWORD=hunter22', '"password": "hunter22"', 'the password is hunter22', '--password hunter22', 'postgres://app:hunter22@db/x',
    'Authorization: Bearer hunter22xyz', 'api_key: hunter22', "export MY_SECRET='hunter22'", 'PIN is hunter22', 'Password: hunter22',
  ])('hides the value in: %s', (s) => { expect(redact(s)).not.toContain('hunter22'); });
  it.each([
    'the demo password starts with a plant and then comes q7#w8e9r0', 'Type `fern` and then `q7#w8e9r0` as the password',
    'q7#w8e9r0', 'use `q7#w8e9r0`.', 'I typed fern-q7#w8e9r0 there',
  ])('hides a password that stands apart from its name: %s', (s) => { expect(redact(s)).not.toContain('w8e9r0'); });
  it.each([
    'password: "maple river stone"', "DB_PASSWORD='maple river stone'", '--password "maple river stone"', 'the password is maple river stone',
    'passphrase = maple, river; stone)', '{"password":"maple \\"river\\" stone"}', '{\\"password\\":\\"maple river stone\\"}', 'password: "maple river stone',
    '--passphrase=`maple river stone`', 'secret: "maple, river; stone)"',
  ])('hides every word of a passphrase: %s', (s) => { expect(redact(s)).not.toMatch(/maple|river|stone/); });
  it.each(['password', 'passwd', 'secret', 'token', 'api_key', 'access_key', 'private_key', 'client_secret', 'credentials'])('hides a plain word after %s', (name) => {
    for (const s of [`${name}=maple`, `${name}: maple`, `"${name}": "maple"`, `${name.toUpperCase()}=maple`, `${name} is "maple"`]) expect(redact(s)).not.toContain('maple');
  });
  it.each([
    'authorization: bearer maplemaple', 'Authorization: basic bWFwbGU6bWFwbGU=', 'AUTHORIZATION: Digest maple', 'Proxy-Authorization: maple', 'Cookie: a=maple; b=maple',
    'x-api-key: maple', 'X-Auth-Token: maple', "curl -H 'x-api-key: maple'", '{"authorization":"maple x"}', 'sent bearer maplemaple', 'BASIC bWFwbGU6bWFwbGU=',
  ])('hides a login header in any letter case: %s', (s) => { expect(redact(s)).not.toMatch(/maple|bWFwbGU/); });
  it.each([
    'Authorization: Token token="maple"', 'Authorization: Digest username="maple", response="river"', 'Cookie: a="maple"; b=river', `curl -H 'Cookie: a="maple"; b=river' https://a.b`,
    `password='ma'\\''maple river'`, `password='a'"'"'maple river'`, 'password="maple""river stone"', 'token = "maple" + "river stone"', `--password=maple${SECRETS[4]}river`,
    '["--password", "maple river"]', "headers['Authorization'] = 'Token maple'", "set('token', 'maple river')", "'token' => 'maple'", 'token=map\\ maple',
  ])('hides the complete value: %s', (s) => { expect(redact(s)).not.toMatch(/maple|river|stone/); });
  it('hides a value after a login scheme or a second name', () => {
    const leaks: string[] = [];
    for (const first of ['token: ', 'secret=', 'credentials: ', '--token ', '--secret=', 'api_key = ', 'credentials: {"', 'url?token=abcd&'])
      for (const then of ['Bearer ', 'Basic ', 'Token ', 'Digest ', 'password: ', 'password = ', 'password=', 'password is ', 'passphrase: ', 'token: ', 'api_key=', 'secret: token: ', 'password": "', 'token: Bearer '])
        for (const v of ['maplemaple', 'bWFwbGU6bWFwbGU=', '"maple river"', "'maple'\\''river stone'", ...(/pass/.test(then) ? ['maple river stone', 'hunter22'] : [])]) {
          if (/[{]"$/.test(first) !== /": "$/.test(then) || (/": "$/.test(then) && /["']/.test(v))) continue;
          const line = first + then + v, r = redact(line);
          if (/maple|river|stone|bWFw|hunter/.test(r) || /maple|river|stone|bWFw|hunter/.test(redact(r))) leaks.push(`${line}  =>  ${r}`);
        }
    expect(leaks).toEqual([]);
  });
  it('hides an unquoted password with spaces after a flag, and keeps the next option', () => {
    expect(redact('db --password=maple river --host db')).toBe('db --password=[secret] --host db');
    expect(redact(`token: ${'secret' + 'maple1234'}=`)).toBe('token: [secret]');
    expect(redact('pin_password = maple river')).toBe('pin_password = [secret]');
  });
  it('keeps the password rule on a line where another rule hides the word', () => {
    expect(redact('token: password hunter22')).not.toContain('hunter22');
    expect(redact('Bearer\nmaplemaple1\nthe password was hunter22')).not.toMatch(/maple|hunter/);
  });
  it('hides every value that a shell or JSON can quote, up to three levels deep', () => {
    const sh = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`, sh2 = (v: string) => `'${v.replace(/'/g, `'"'"'`)}'`, dq = (v: string) => `"${v.replace(/[\\"$`]/g, '\\$&')}"`;
    const leaks: string[] = [];
    for (const a of [' ', "'", '"', '\\', ', ', '; ', "' ", '" ', '\\ ', "\\' ", '\\" ', ' = ', '}', "''", '""'])
      for (const b of [' ', "' ", '" ', "\\' ", '\\" '])
        for (const q of [sh, sh2, dq, JSON.stringify]) {
          const v = `maple${a}river${b}stone`;
          for (const line of [`token=${q(v)}`, `x --password ${q(v)} --host db`, `--secret=${q(v)}`, `export DB_PASSWORD=${q(v)}`, `curl -H ${q(`X-Api-Key: ${v}`)} url`, `curl -H ${q(`Cookie: a="${v}"`)} url`, JSON.stringify({ password: v, user: 'kim' }), JSON.stringify({ authorization: v })]) {
            let t = line;
            for (let depth = 0; depth < 4; depth++) {
              const r = redact(t);
              if (/maple|river|stone/.test(r) || redact(r) !== r) leaks.push(`${t}  =>  ${r}`);
              t = JSON.stringify({ cmd: t });
            }
          }
        }
    expect(leaks.slice(0, 5)).toEqual([]);
  });
  it('stays fast on hostile text', () => {
    const start = performance.now();
    for (const s of ['password: "' + 'a\\'.repeat(20_000), 'token'.repeat(20_000), 'x-' + 'key-'.repeat(20_000), 'token="a'.repeat(5_000), 'cookie: '.repeat(10_000), "token is 'b ".repeat(5_000), 'a-'.repeat(40_000), '\\'.repeat(80_000), 'token=\\"'.repeat(8_000), 'token is '.repeat(8_000), 'token: bearer '.repeat(6_000), '--password=a '.repeat(6_000)]) redact(s);
    expect(performance.now() - start).toBeLessThan(3000);
  });
  it('keeps the rest of a command after a secret', () => {
    expect(redact('psql --password "maple river" --host db')).toBe('psql --password "[secret]" --host db');
    expect(redact('curl -H "X-Api-Key: maple" https://a.b/c')).toBe('curl -H "X-Api-Key: [secret]" https://a.b/c');
  });
  it('keeps the other fields next to a quoted secret', () => {
    expect(redact('{"password":"maple river","user":"kim"}')).toBe('{"password":"[secret]","user":"kim"}');
  });
  it('gives the same text when it runs twice', () => {
    for (const s of ['password: "maple river"', 'token=maple', 'x-api-key: maple', '--password "maple river" --host a', 'the token is missing, a basic understanding helps']) expect(redact(redact(s))).toBe(redact(s));
  });
  it('hides a PIN written anywhere on the line', () => { expect(redact('for the TV use 4821, that is the PIN')).not.toContain('4821'); });
  it('hides a private key block, also when it is cut off', () => {
    const head = ['-----BEGIN OPENSSH PRIVATE', ' KEY-----'].join('');
    expect(redact(`${head}\nabc\ndef`)).toBe('[secret]');
  });
  it('hides email addresses', () => { expect(redact('mail a.b@example.com now')).toBe('mail [email] now'); });
  it('keeps normal text', () => {
    const t = 'The token is missing. Run npm test in /Users/me/Projects/central-brain and open GOAL-2027-0066 with ssh admin_user@192.168.1.20.';
    expect(redact(t)).toBe(t);
  });
});

describe('digest', () => {
  it('keeps what people said and leaves out tool output, hidden text, thinking and other periods', async () => {
    write([
      entry('user', 'Fix the login page<system-reminder>HIDDEN</system-reminder>'),
      entry('user', 'OLD', { timestamp: '2026-12-31T00:00:00.000Z' }),
      entry('user', 'META', { isMeta: true }), entry('user', 'SUMMARY', { isCompactSummary: true }),
      entry('assistant', [{ type: 'thinking', thinking: 'THINKING' }, { type: 'text', text: 'I fixed it' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cat /etc/hosts' } }]),
      entry('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'TOOL OUTPUT' }]),
      entry('user', 'SIDE', { isSidechain: true }),
    ]);
    const d = await digest();
    expect(d.text).toContain('USER: Fix the login page');
    expect(d.text).toContain('CLAUDE: I fixed it');
    for (const hidden of ['HIDDEN', 'OLD', 'META', 'SUMMARY', 'THINKING', 'TOOL OUTPUT', 'SIDE', '/etc/hosts']) expect(d.text).not.toContain(hidden);
    expect(d.stats).toMatchObject({ sessions: 1, userMessages: 1, toolCalls: 1 });
  });

  it('replaces secrets in user text, Claude text and errors', async () => {
    const s = SECRETS[0]!;
    write([
      entry('user', `use ${s}`),
      entry('assistant', [{ type: 'text', text: `I use ${s}` }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: `TOKEN=${s} curl x` } }]),
      entry('user', [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: `bad key ${s}` }]),
    ]);
    const d = await digest();
    expect(d.text).not.toContain(s);
    expect(d.text.match(/\[secret\]/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it('groups repeated errors, and counts a copied entry once', async () => {
    const use = (id: string) => entry('assistant', [{ type: 'tool_use', id, name: 'Edit', input: {} }]);
    const fail = (id: string, line: number) => entry('user', [{ type: 'tool_result', tool_use_id: id, is_error: true, content: `String not found in /a/b/c.ts line ${line}` }]);
    const entries = [entry('user', 'go'), use('a'), fail('a', 1), use('b'), fail('b', 22)];
    write(entries); write(entries, 's1-resumed.jsonl');
    const d = await digest();
    expect(d.text).toContain('- 2x Edit: String not found in <path> line #');
    expect(d.stats).toMatchObject({ toolErrors: 2, userMessages: 1 });
  });

  it('survives a half-written last line', async () => {
    write([entry('user', 'hello')]);
    fs.appendFileSync(path.join(root, 'p', 's1.jsonl'), '\n{"type":"user","mess');
    expect((await digest()).stats.userMessages).toBe(1);
  });

  it('stays within the budget and says what it left out', async () => {
    write(Array.from({ length: 200 }, (_, i) => entry('user', `message ${i} ${'x '.repeat(100)}`)));
    const d = await digest({ budget: 5000 });
    expect(d.text.length).toBeLessThan(6500);
    expect(d.text).toMatch(/\[… \d+ messages left out …\]/);
    expect(d.text).toContain('message 0 ');
    expect(d.text).toContain('message 199 ');
  });

  it('small helpers', () => {
    expect(shareBudget([10, 1000, 1000], 210)).toEqual([10, 100, 100]);
    expect(userText('<task-notification>x</task-notification>')).toBe('');
    expect(userText('<command-message>ship</command-message><command-name>/ship</command-name><command-args>now</command-args>')).toBe('/ship now');
    expect(commandKind('cd /a && git -C /x status --short')).toBe('git status');
    expect(errorSignature('Bash', 'Exit code 1\nboom 12')).toBe('Bash: boom #');
    expect(errorSignature('Bash', 'total 3\nls: no such file\ndone')).toBe('Bash: ls: no such file');
    expect(errorSignature('X', 'not found: 0a1b2c3d-1111-2222-3333-444455556666')).toBe('X: not found: <id>');
    expect(commandKind('. ./env.sh\nexport A=1\nS=/tmp/x\nnpm test')).toBe('npm test');
    expect(commandKind('cd /a')).toBe('other');
  });
});

describe('runAudit', () => {
  it('calls Claude without tools, settings, MCP or a saved session', async () => {
    write([entry('user', 'hello')]); answer();
    await runAudit(createTestDb(), { now: NOW, root, dir, command: FAKE });
    const { args } = JSON.parse(fs.readFileSync(log, 'utf8'));
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('');
    expect(args).toEqual(expect.arrayContaining(['-p', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']));
    expect(args.join(' ')).not.toMatch(/dangerously|bypass|allowed/i);
  });

  it('sends no secret to Claude and stores none from the answer', async () => {
    const s = SECRETS[1]!;
    const db = createTestDb();
    createGoal(db, { title: `Rotate ${s}`, objective: 'x' });
    write([entry('user', `my key is ${s}`)]); answer({ ...finding('Move the key'), problem: `the key ${s}` });
    await runAudit(db, { now: NOW, root, dir, command: FAKE });
    expect(fs.readFileSync(log, 'utf8')).not.toContain(s);
    for (const f of fs.readdirSync(dir)) expect(fs.readFileSync(path.join(dir, f), 'utf8')).not.toContain(s);
  });

  it('hides a secret in a learning before it shortens the learning', async () => {
    const db = createTestDb();
    addLearning(db, { learning: `${'x '.repeat(104)}${SECRETS[0]} tail` }); // the cut at 220 falls inside the key
    write([entry('user', 'hello')]); answer();
    await runAudit(db, { now: NOW, root, dir, command: FAKE });
    const { prompt } = JSON.parse(fs.readFileSync(log, 'utf8'));
    expect(prompt).toContain('# Known learnings\n- x x');
    expect(prompt).not.toContain(SECRETS[0]!.slice(0, 8));
  });

  it('keeps at most 5 findings and drops those without real evidence', async () => {
    write([entry('user', 'hello')]);
    answer(finding('Invented proof', 'S99'), ...['alpha one', 'bravo two', 'charlie three', 'delta four', 'echo five', 'foxtrot six', 'golf seven'].map(t => finding(t)));
    const r = await runAudit(createTestDb(), { now: NOW, root, dir, command: FAKE });
    expect(r.findings).toHaveLength(MAX_FINDINGS);
    expect(r.findings.map(f => f.title)).not.toContain('Invented proof');
    expect(r.findings[0]!.evidence[0]).toMatchObject({ sessionId: 's1', project: 'shop' });
  });

  it('does not propose a rejected finding again', async () => {
    const db = createTestDb();
    write([entry('user', 'hello')]); answer(finding('Add a hook that runs the tests'));
    const first = await runAudit(db, { now: NOW, root, dir, command: FAKE });
    decide(db, dir, first.findings[0]!.id, 'rejected');
    write([entry('user', 'again', { timestamp: '2027-01-02T12:00:00.000Z' })]); answer(finding('Add a hook that runs all the tests'));
    const second = await runAudit(db, { now: new Date('2027-01-03T01:00:00Z'), root, dir, command: FAKE });
    expect(second.findings).toEqual([]);
    expect(JSON.parse(fs.readFileSync(log, 'utf8')).prompt).toContain('Add a hook that runs the tests (rejected)');
  });

  it('covers the same period again after a failed run', async () => {
    const db = createTestDb();
    saveReport(dir, report());
    write([entry('user', 'work of the first day')]);
    process.env.FAKE_AUDIT_FAIL = '1';
    const failed = await runAudit(db, { now: NOW, root, dir, command: FAKE });
    expect(failed).toMatchObject({ status: 'failed', findings: [] });
    expect(failed.error).toContain('usage limit reached');
    delete process.env.FAKE_AUDIT_FAIL; answer();
    const next = await runAudit(db, { now: new Date('2027-01-03T01:00:00Z'), root, dir, command: FAKE });
    expect(next).toMatchObject({ status: 'ok', from: '2027-01-01T01:00:00.000Z' });
    expect(JSON.parse(fs.readFileSync(log, 'utf8')).prompt).toContain('work of the first day');
  });

  it('looks back at most 7 days, and 1 day on the first run', () => {
    expect(auditWindow([], NOW).from.toISOString()).toBe('2027-01-01T01:00:00.000Z');
    expect(auditWindow([report({ to: '2026-11-01T00:00:00.000Z' })], NOW).from.toISOString()).toBe('2026-12-26T01:00:00.000Z');
  });

  it('does not call Claude when there were no conversations', async () => {
    const r = await runAudit(createTestDb(), { now: NOW, root, dir, command: FAKE });
    expect(r.status).toBe('ok');
    expect(fs.existsSync(log)).toBe(false);
  });

  it('refuses a second audit while one runs, and ignores the lock of a dead process', async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'run.lock'), String(process.pid));
    await expect(runAudit(createTestDb(), { now: NOW, root, dir, command: FAKE })).rejects.toThrow('already running');
    fs.writeFileSync(path.join(dir, 'run.lock'), '999999');
    await expect(runAudit(createTestDb(), { now: NOW, root, dir, command: FAKE })).resolves.toMatchObject({ status: 'ok' });
    expect(fs.existsSync(path.join(dir, 'run.lock'))).toBe(false);
  });

  it('a push that fails does not fail the audit', async () => {
    const messages: string[] = [];
    const r = await runAudit(createTestDb(), { now: NOW, root, dir, command: FAKE, log: m => messages.push(m), push: { uiUrl: 'http://ui', send: async () => { throw new Error('offline'); } } });
    expect(r.status).toBe('ok');
    expect(messages).toEqual(['push failed: offline']);
  });
});

describe('push and schedule', () => {
  it('holds the push until 07:00 and never shows the text of a proposal', () => {
    const r = report({ findings: [{ ...finding('Private title'), id: 'x.1' } as never] });
    const night = auditPush(r, 'http://ui', new Date(2027, 0, 2, 1, 10));
    expect(night.delay).toBe(String(new Date(2027, 0, 2, 7).getTime() / 1000));
    expect(night).toMatchObject({ message: '1 proposal waits for your decision', click: 'http://ui/#/audit' });
    expect(JSON.stringify(night)).not.toContain('Private');
    expect(auditPush(r, 'http://ui', new Date(2027, 0, 2, 9)).delay).toBeUndefined();
  });
  it('builds a plist for 01:00 that does not run at load', () => {
    const p = buildAuditPlist({ node: '/n', cli: '/c & d', plist: '', log: '/l' }, { PATH: '/bin' });
    expect(p).toContain('<key>Hour</key><integer>1</integer>');
    expect(p).toContain('<string>/c &amp; d</string>');
    expect(p).toContain('<string>--push</string>');
    expect(p).not.toMatch(/RunAtLoad|KeepAlive/);
  });
  it('compares titles by their words', () => {
    expect(similarTitle('Add a hook for lint', 'Add one hook for lint')).toBe(true);
    expect(similarTitle('Add a hook for lint', 'Cache the goal list')).toBe(false);
  });
});

describe('decisions', () => {
  const ID = '2027-01-01T01-00-00-000Z.1';
  const seed = () => saveReport(dir, report({ findings: [{ ...finding('Cache the goal list'), id: ID } as never] }));

  it('approve makes one draft goal with its project, also after a repeat or a lost decision file', () => {
    const db = createTestDb();
    const project = addProject(db, { name: 'Shop' });
    seed();
    const a = decide(db, dir, ID, 'approved');
    expect(decide(db, dir, ID, 'approved')).toEqual(a);
    fs.rmSync(path.join(dir, 'decisions.json'));
    expect(decide(db, dir, ID, 'approved').goalId).toBe(a.goalId);
    expect(listGoals(db)).toHaveLength(1);
    expect(getGoal(db, a.goalId!)).toMatchObject({ title: 'Cache the goal list', status: 'DRAFT' });
    expect(goalProject(db, a.goalId!)?.id).toBe(project.id);
  });
  it('a rejected one can be approved later, an approved one cannot be rejected', () => {
    const db = createTestDb();
    seed();
    expect(auditView(dir).open).toBe(1);
    decide(db, dir, ID, 'rejected');
    expect(auditView(dir).open).toBe(0);
    expect(decide(db, dir, ID, 'approved').goalId).toBeTruthy();
    expect(() => decide(db, dir, ID, 'rejected')).toThrow('already approved');
  });
  it('a damaged report does not hide the others', () => {
    seed();
    fs.writeFileSync(path.join(dir, '2027-01-02T01-00-00-000Z.json'), '{');
    expect(listReports(dir)).toHaveLength(1);
  });

  it('works through the web API and starts no worker', async () => {
    const db = createTestDb();
    seed();
    let started = 0;
    const s = await startUiServer({ db, workers: { start: () => { started++; } } as never, embedder: () => fakeEmbedder(), port: 0, webRoot: root, defaultCwd: '/tmp', auditDir: dir });
    const base = `http://127.0.0.1:${s.port}`;
    const post = (id: string, body: unknown, origin = base) => fetch(`${base}/api/night-audit/${id}`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    try {
      expect(await (await fetch(`${base}/api/night-audit`)).json()).toMatchObject({ open: 1, reports: [{ findings: [{ id: ID, decision: null }] }] });
      expect((await post(ID, { decision: 'approved' }, 'http://evil.example')).status).toBe(403);
      expect((await post(ID, { decision: 'maybe' })).status).toBe(400);
      expect((await post('nope.1', { decision: 'approved' })).status).toBe(404);
      expect((await post(ID, { decision: 'approved' })).status).toBe(200);
      expect((await post(ID, { decision: 'approved' })).status).toBe(200);
      expect((await post(ID, { decision: 'rejected' })).status).toBe(409);
      expect(listGoals(db)).toHaveLength(1);
      expect(started).toBe(0);
    } finally { await s.close(); }
  });
});
