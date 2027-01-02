import { Command } from 'commander';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  openDb, migrateDb, resolveDbPath, appliedMigrations, pendingMigrations, type BrainDb,
  packageRoot,
} from '../db/connection.js';
import { WorkerManager } from '../workers/manager.js';
import { ChangeFeed } from '../web/change-feed.js';
import { startUiServer } from '../web/server.js';
import { Notifier, loadNtfyConfig, ntfySender, NTFY_CONFIG_PATH } from '../web/notifier.js';
import { backupDb } from '../db/backup.js';
import { agentFromEnv, readDefaultAgent } from '../services/agents.js';
import * as goals from '../services/goals.js';
import * as work from '../services/work.js';
import * as projects from '../services/projects.js';
import * as knowledge from '../services/knowledge.js';
import * as decisions from '../services/decisions.js';
import * as context from '../services/context.js';
import { auditMemory, STALE_DAYS } from '../services/audit.js';
import { recommendModel, type Complexity } from '../services/model.js';
import { scanProjects } from '../services/scanner.js';
import * as fail from '../services/failures.js';
import { recordVerification, goalVerificationState } from '../services/verification.js';
import { resumeGoal } from '../services/resume.js';
import { createFastEmbedder } from '../services/embedder.js';
import { reindexEmbeddings } from '../services/embedding-store.js';
import { hybridSearch } from '../services/hybrid-search.js';
import { importClaudeMem } from '../services/import-claude-mem.js';
import { buildIntakeReport } from '../services/intake.js';
import * as questions from '../services/questions.js';
import { convergeGoal } from '../services/converge.js';
import * as principles from '../services/principles.js';
import * as goalProjects from '../services/goal-project.js';
import { resolveUiConfig } from '../web/config.js';
import { prepareAudit, runAudit } from '../night-audit/run.js';
import { auditDir, auditView } from '../night-audit/store.js';
import { AUDIT_LABEL, auditAgentPaths, buildAuditPlist, installAuditAgent, uninstallAuditAgent } from '../night-audit/agent.js';
import { agentStatus, buildPlist, agentEnv, defaultAgentPaths, installAgent, uninstallAgent } from '../web/agent.js';

function db(opts: { migrate?: boolean } = {}): BrainDb {
  const handle = openDb();
  // Explicit commands auto-migrate (with snapshot). Passive callers only initialise a brand-new DB.
  if (opts.migrate !== false || appliedMigrations(handle) === 0) migrateDb(handle);
  return handle;
}

const out = (v: unknown) => console.log(JSON.stringify(v, null, 2));

function run(fn: () => void): void {
  try { fn(); } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}

// Lazy: the embedder (ONNX model) is only initialised by commands that need it,
// so hot paths like `context get` (SessionStart hook) pay no model-load cost.
let embedderSingleton: ReturnType<typeof createFastEmbedder> | undefined;
const embedder = () => (embedderSingleton ??= createFastEmbedder());

async function runAsync(fn: () => Promise<void>): Promise<void> {
  try { await fn(); } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}

const program = new Command('brain').description('Central Brain CLI');

program.command('init').description('Create the database and apply migrations')
  .action(() => run(() => { db(); out({ ok: true, database: resolveDbPath() }); }));

program.command('backup').description('Snapshot the database (VACUUM INTO)')
  .action(() => run(() => out({ backup: backupDb(db()) })));

program.command('migrate').description('Snapshot, then apply pending schema migrations')
  .action(() => run(() => {
    const d = openDb();
    const before = pendingMigrations(d);
    migrateDb(d);
    out({ applied: before - pendingMigrations(d), pending: pendingMigrations(d) });
  }));

// ---- goal ----
const goal = program.command('goal');
goal.command('create <title>').option('-o, --objective <text>')
  .option('--risk <level>').option('--autonomy <level>')
  .option('--complexity <level>', 'trivial|low|medium|high|critical')
  .option('--project <idOrName>', 'project (default: the registered project of the current folder)')
  .action((title, o) => run(() => {
    const d = db();
    if (o.project) projects.getProject(d, o.project); // an unknown project fails before a goal is created
    const g = goals.createGoal(d, { title, objective: o.objective ?? title, riskLevel: o.risk, autonomyLevel: o.autonomy, complexity: o.complexity, createdBy: agentFromEnv(process.env) });
    out({ ...g, project: goalProjects.linkGoalToCwd(d, g.id, { cwd: process.cwd(), project: o.project }) });
  }));
goal.command('set-project <id> <project>').description('Set the goal\'s project ("none" clears it)')
  .action((id, project) => run(() => out(goalProjects.setGoalProject(db(), id, project === 'none' ? null : project))));
goal.command('list').option('--status <status>')
  .action((o) => run(() => out(goals.listGoals(db(), { status: o.status }))));
goal.command('show <id>').action((id) => run(() => {
  const d = db();
  out({ ...goals.getGoal(d, id), requirements: goals.listRequirements(d, id) });
}));
goal.command('current').action(() => run(() => out(goals.currentGoal(db()) ?? null)));
goal.command('lock <id>').option('--force', 'lock despite contract gaps (requires --reason)')
  .option('--reason <text>', 'why force-locking is acceptable (recorded as a decision)')
  .action((id, o) => run(() => out(goals.lockGoal(db(), id, { force: o.force, reason: o.reason }))));
goal.command('set <id>').description('Set contract fields on an unlocked goal')
  .option('--risk <level>', 'LOW|MEDIUM|HIGH|IRREVERSIBLE').option('--autonomy <level>')
  .action((id, o) => run(() => out(goals.setGoalFields(db(), id, { riskLevel: o.risk, autonomyLevel: o.autonomy }))));
goal.command('intake <id>').description('Intake report: context, gaps, review items, duplicates (§8)')
  .action((id) => runAsync(async () => out(await buildIntakeReport(db(), embedder(), id))));

const question = goal.command('question');
question.command('add <goalId> <text>').option('--detail', 'record only; never blocks lock')
  .option('--recommended <answer>', 'recommended answer to offer the user')
  .action((goalId, text, o) => run(() => out(questions.addQuestion(db(), goalId, {
    question: text, materiality: o.detail ? 'detail' : 'material', recommended: o.recommended,
  }))));
question.command('answer <id> <answer>')
  .option('--as <type>', 'constraint|exclusion|assumption|scope|permission|success_criterion')
  .option('--verify <method>', 'test|command|api|inspection|manual (with --as)')
  .option('--coverage <category>', 'behaviour|data|failure_modes|edge_cases|non_functional|integration|completion (with --as)')
  .action((id, answer, o) => run(() => out(questions.answerQuestion(db(), Number(id), answer, { as: o.as, verifyMethod: o.verify, coverage: o.coverage }))));
question.command('dismiss <id> <reason>')
  .action((id, reason) => run(() => out(questions.dismissQuestion(db(), Number(id), reason))));
question.command('list <goalId>').option('--open', 'pending only')
  .action((goalId, o) => run(() => out(questions.listQuestions(db(), goalId, { open: o.open }))));
goal.command('start <id>').action((id) => run(() => out(goals.startGoal(db(), id))));
goal.command('block <id> <reason>').action((id, reason) => run(() => out(goals.blockGoal(db(), id, reason))));
goal.command('complete <id>').option('--force').option('--reason <text>')
  .action((id, o) => run(() => out(goals.completeGoal(db(), id, { force: o.force, reason: o.reason }))));
goal.command('converge <id>').description('Converge report: findings blocking completion')
  .action((id) => run(() => out(convergeGoal(db(), id))));
goal.command('cancel <id> <reason>').action((id, reason) => run(() => out(goals.cancelGoal(db(), id, reason))));
goal.command('link-project <goalId> <project>')
  .action((goalId, project) => run(() => out(principles.linkGoalProject(db(), goalId, project))));
const principle = program.command('principle');
principle.command('ack <goalId> <knowledgeId> <mode> <note>')
  .action((goalId, k, mode, note) => run(() => out(principles.ackPrinciple(db(), { goalId, knowledgeId: Number(k), mode, note }))));
goal.command('resume <id>').description('Full resume state + next recommended action (§72)')
  .action((id) => run(() => out(resumeGoal(db(), id))));

const req = goal.command('requirement');
req.command('add <goalId> <description>')
  .option('-t, --type <type>', 'objective|constraint|success_criterion|exclusion|assumption|scope|permission', 'success_criterion')
  .option('-p, --priority <p>', 'required|optional', 'required')
  .option('--verify <method>', 'test|command|api|inspection|manual')
  .option('--coverage <category>', 'behaviour|data|failure_modes|edge_cases|non_functional|integration|completion')
  .action((goalId, description, o) => run(() =>
    out(goals.addRequirement(db(), goalId, {
      type: o.type, description, priority: o.priority, verifyMethod: o.verify, coverage: o.coverage,
    }))));
req.command('status <id> <status>').option('-r, --reason <text>')
  .action((id, status, o) => run(() => {
    goals.setRequirementStatus(db(), Number(id), status, o.reason);
    out({ ok: true });
  }));

// ---- work ----
const workCmd = program.command('work');
workCmd.command('create <goalId> <title>')
  .option('-d, --description <text>').option('--type <workType>')
  .option('--complexity <level>', 'trivial|low|medium|high|critical')
  .option('--priority <n>').option('--depends-on <ids>', 'comma-separated work unit ids')
  .option('--serves <ids>', 'comma-separated requirement ids this unit serves')
  .action((goalId, title, o) => run(() => out(work.createWorkUnit(db(), {
    goalId, title, description: o.description, workType: o.type,
    complexity: o.complexity,
    priority: o.priority ? Number(o.priority) : undefined,
    dependsOn: o.dependsOn ? String(o.dependsOn).split(',') : undefined,
    serves: o.serves ? String(o.serves).split(',').map(Number) : undefined,
  }))));
workCmd.command('update <id>').option('--status <status>').option('--title <t>')
  .action((id, o) => run(() => out(work.updateWorkUnit(db(), id, { status: o.status, title: o.title }))));
workCmd.command('list <goalId>').action((goalId) => run(() => out(work.listWorkUnits(db(), goalId))));
workCmd.command('ready <goalId>').action((goalId) => run(() => out(work.readyWorkUnits(db(), goalId))));

// ---- project / repo ----
const proj = program.command('project');
proj.command('add <name>').option('--path <rootPath>').option('-d, --description <text>')
  .action((name, o) => run(() => out(projects.addProject(db(), { name, rootPath: o.path, description: o.description }))));
proj.command('list').action(() => run(() => out(projects.listProjects(db()))));
proj.command('show <idOrName>').action((idOrName) => run(() => out(projects.getProject(db(), idOrName))));
proj.command('infer-goals').description('Link goals that have no project to their inferred project (never overwrites)')
  .option('--dry-run', 'report only')
  .action((o) => run(() => out(goalProjects.inferGoalProjects(db(), { dryRun: o.dryRun }))));
proj.command('scan <dir>').description('Discover and register projects under a directory (§54)')
  .action((dir) => run(() => out(scanProjects(db(), dir))));

const repo = program.command('repo');
repo.command('add <name>').option('--project <projectId>').option('--path <path>')
  .option('--remote <url>').option('--branch <branch>').option('--language <lang>').option('--framework <fw>')
  .action((name, o) => run(() => out(projects.addRepo(db(), {
    name, projectId: o.project, path: o.path, remoteUrl: o.remote,
    defaultBranch: o.branch, language: o.language, framework: o.framework,
  }))));
repo.command('list').option('--project <projectId>')
  .action((o) => run(() => out(projects.listRepos(db(), o.project))));

// ---- knowledge / learning ----
const know = program.command('knowledge');
know.command('add <statement>')
  .option('-s, --scope <scopeType>', 'GLOBAL|PROJECT|REPOSITORY|SERVICE|ENVIRONMENT|MACHINE|FILE|MODULE|GOAL', 'GLOBAL')
  .option('--scope-id <prefixedId>').option('-c, --category <cat>')
  .option('--confidence <n>').option('--source <sourceType>').option('--source-ref <ref>')
  .action((statement, o) => run(() => out(knowledge.addKnowledge(db(), {
    scopeType: o.scope, scopeId: o.scopeId, category: o.category, statement,
    confidence: o.confidence ? Number(o.confidence) : undefined,
    sourceType: o.source, sourceReference: o.sourceRef,
  }))));
know.command('search <query>').option('-n, --limit <n>')
  .action((query, o) => runAsync(async () => out(await hybridSearch(db(), embedder(), query, {
    types: ['knowledge'], limit: o.limit ? Number(o.limit) : undefined,
  }))));
know.command('verify <id>').action((id) => run(() => out(knowledge.verifyKnowledge(db(), Number(id)))));
know.command('invalidate <id>').action((id) => run(() => out(knowledge.invalidateKnowledge(db(), Number(id)))));
know.command('supersede <id> <statement>')
  .action((id, statement) => run(() => out(knowledge.supersedeKnowledge(db(), Number(id), { statement }))));

const learn = program.command('learning');
learn.command('add <learning>').option('-s, --scope <scopeType>').option('--scope-id <prefixedId>').option('--trigger <text>')
  .action((text, o) => run(() => out(knowledge.addLearning(db(), {
    learning: text, scopeType: o.scope, scopeId: o.scopeId, trigger: o.trigger,
  }))));
learn.command('search <query>')
  .action((query) => runAsync(async () => out(await hybridSearch(db(), embedder(), query, { types: ['learning'] }))));
learn.command('useful <id>').action((id) => run(() => out(knowledge.markLearningUseful(db(), Number(id)))));
learn.command('retire <id>').description('hide a learning from search and session context (nothing is deleted)')
  .action((id) => run(() => out(knowledge.retireLearning(db(), Number(id)))));
learn.command('restore <id>').description('undo a retire')
  .action((id) => run(() => out(knowledge.restoreLearning(db(), Number(id)))));

// ---- decision / observation / approval ----
const dec = program.command('decision');
dec.command('add <decision>').option('-g, --goal <goalId>').option('-r, --reason <text>')
  .option('--alternatives <text>').option('--risk <level>').option('--irreversible')
  .action((text, o) => run(() => out(decisions.addDecision(db(), {
    decision: text, goalId: o.goal, reason: o.reason, alternatives: o.alternatives,
    riskLevel: o.risk, reversible: !o.irreversible,
  }))));
dec.command('list').option('-g, --goal <goalId>')
  .action((o) => run(() => out(decisions.listDecisions(db(), { goalId: o.goal }))));

program.command('observe <observation>').option('-g, --goal <goalId>')
  .option('-s, --scope <scopeType>').option('--scope-id <prefixedId>')
  .action((text, o) => run(() => out(decisions.addObservation(db(), {
    observation: text, goalId: o.goal, scopeType: o.scope, scopeId: o.scopeId,
  }))));

const appr = program.command('approval');
appr.command('add <action>').option('--risk <level>', 'risk level', 'IRREVERSIBLE').option('-g, --goal <goalId>')
  .action((action, o) => run(() => out(decisions.addApproval(db(), { action, riskLevel: o.risk, goalId: o.goal }))));
appr.command('resolve <id> <status>')
  .action((id, status) => run(() => out(decisions.resolveApproval(db(), Number(id), status))));

// ---- context ----
const ctx = program.command('context');
ctx.command('get').option('-g, --goal <goalId>').option('--current')
  .option('-b, --budget <n>', 'max items', '30')
  .action((o) => run(() => {
    // getContext returns { schemaPending: true, notice } instead of querying a stale schema.
    out(context.getContext(db({ migrate: false }), { goalId: o.goal, budget: Number(o.budget), cwd: process.cwd() }));
  }));
ctx.command('search <query>').option('-n, --limit <n>')
  .action((query, o) => runAsync(async () => out(await hybridSearch(db(), embedder(), query, {
    limit: o.limit ? Number(o.limit) : undefined,
  }))));

// ---- audit ----
program.command('audit').description('report stale, near-duplicate, never-used and badly scoped memory (read-only)')
  .option('--stale-days <n>', 'days since verified or created', String(STALE_DAYS))
  .option('-n, --limit <n>', 'max items listed per section', '20')
  .action((o) => run(() => out(auditMemory(db({ migrate: false }), {
    model: embedder().model, staleDays: Number(o.staleDays), limit: Number(o.limit),
  }))));

// ---- failures ----
const failCmd = program.command('failure');
failCmd.command('add <errorMessage>').option('-g, --goal <goalId>')
  .option('--type <failureType>').option('--context <text>').option('--work-unit <id>')
  .action((errorMessage, o) => run(() => out(fail.addFailure(db(), {
    errorMessage, goalId: o.goal, failureType: o.type, context: o.context, workUnitId: o.workUnit,
  }))));
failCmd.command('search <query>').option('-n, --limit <n>')
  .action((query, o) => runAsync(async () => out(await hybridSearch(db(), embedder(), query, {
    types: ['failure'], limit: o.limit ? Number(o.limit) : undefined,
  }))));
failCmd.command('show <id>').action((id) => run(() => out(fail.getFailure(db(), Number(id)))));
failCmd.command('resolve <id> <reason>').action((id, reason) => run(() => out(fail.resolveFailure(db(), Number(id), reason))));
failCmd.command('solution <failureId> <solution>').option('--successful')
  .option('--verdict <verdict>', 'verified|partial|failed').option('--reproduction <text>', 'how the original symptom was re-checked')
  .action((failureId, solution, o) => run(() => out(fail.addSolution(db(), Number(failureId), {
    solution, successful: o.successful, verdict: o.verdict, reproduction: o.reproduction,
  }))));

// ---- verification ----
const verifyCmd = program.command('verify');
verifyCmd.command('add').requiredOption('-g, --goal <goalId>')
  .option('-r, --requirement <id>').option('--type <verificationType>')
  .option('--command <cmd>').option('--expected <text>').option('--actual <text>')
  .option('--passed').option('--failed').option('--verdict <verdict>', 'verified|partial|failed')
  .action((o) => run(() => {
    if (!o.verdict && o.passed === o.failed) throw new Error('Specify exactly one of --passed or --failed, or --verdict');
    if (o.verdict && (o.passed || o.failed)) throw new Error('Use --verdict alone, not with --passed/--failed');
    out(recordVerification(db(), {
      passed: o.verdict ? undefined : Boolean(o.passed), verdict: o.verdict, goalId: o.goal,
      requirementId: o.requirement ? Number(o.requirement) : undefined,
      verificationType: o.type, command: o.command,
      expectedResult: o.expected, actualResult: o.actual,
    }));
  }));
verifyCmd.command('goal <goalId>').action((goalId) => run(() => out(goalVerificationState(db(), goalId))));

// ---- embeddings & import ----
const embedCmd = program.command('embed');
embedCmd.command('reindex').description('Embed all missing/stale rows locally (ONNX)')
  .action(() => runAsync(async () => out(await reindexEmbeddings(db(), embedder(), {
    onProgress: (done, total) => process.stderr.write(`embedded ${done}/${total}\n`),
  }))));

const importCmd = program.command('import');
importCmd.command('claude-mem [path]').description('One-time idempotent claude-mem import (§79)')
  .action((p) => runAsync(async () => { out(importClaudeMem(db(), p)); }));

// ---- model routing ----
const modelCmd = program.command('model');
modelCmd.command('recommend').description('Recommend a Claude model (§12.1)')
  .option('-g, --goal <goalId>').option('-c, --complexity <level>')
  .action((o) => run(() => out(recommendModel(db(), {
    goalId: o.goal, complexity: o.complexity as Complexity | undefined,
  }))));

// ---- web UI ----
const collect = (v: string, acc: string[] = []) => [...acc, v];
// install-agent shares --host/--port/--allow-ip with ui: without positional options the parent
// command swallows them and the plist silently gets the defaults.
program.enablePositionalOptions();
const uiCmd = program.command('ui')
  .enablePositionalOptions()
  .description('Start the Brain web UI on 127.0.0.1 and the LAN IP (launches Claude Code and Codex workers)')
  .option('--port <n>', 'port (default 4410, env BRAIN_UI_PORT)')
  .option('--host <ip>', 'extra address to listen on (the Mac\'s Tailscale IP), or "none" (default 100.92.71.97, env BRAIN_UI_HOST)')
  .option('--allow-ip <ip>', 'source IP allowed to connect; repeatable; replaces the default list (env BRAIN_UI_ALLOW_IPS)', collect)
  .option('--no-open', 'do not open the browser')
  .action((o) => runAsync(async () => {
    const cfg = resolveUiConfig({ port: o.port, host: o.host, allowIp: o.allowIp });
    const d = db();
    let ui: Awaited<ReturnType<typeof startUiServer>> | null = null;
    const defaultAgent = readDefaultAgent();
    const manager = new WorkerManager(d, {
      defaultCwd: path.join(os.homedir(), 'Projects'),
      defaultAgent,
      // Test hooks: BRAIN_WORKER_COMMAND='["node","tests/fixtures/fake-claude.mjs"]' swaps the real claude binary,
      // BRAIN_CODEX_COMMAND does the same for codex.
      command: process.env.BRAIN_WORKER_COMMAND ? JSON.parse(process.env.BRAIN_WORKER_COMMAND) : undefined,
      codexCommand: process.env.BRAIN_CODEX_COMMAND ? JSON.parse(process.env.BRAIN_CODEX_COMMAND) : undefined,
      onEvent: (e) => {
        if (!ui) return;
        if (e.type === 'worker-event') ui.broadcast('worker-event', e);
        else { ui.broadcast('run-changed', e); ui.announce(e.goalId); }
      },
    });
    const feed = new ChangeFeed(d);
    const server = ui = await startUiServer({
      db: d, workers: manager, defaultAgent, feed, embedder, port: cfg.port, host: cfg.host, allowIps: cfg.allowIps,
      webRoot: path.join(packageRoot(), 'web'), defaultCwd: path.join(os.homedir(), 'Projects'),
    });
    manager.recoverStale(); // only after the port is ours (a losing second instance exits above)
    const uiLog = (m: string) => console.error(`[brain ui] ${m}`);
    const ntfy = loadNtfyConfig();
    if (ntfy) {
      new Notifier(d, ntfySender(ntfy), ntfy.uiUrl, uiLog).attach(feed);
      uiLog(`notifier on: topic "${ntfy.topic}" at ${ntfy.url}`);
    } else uiLog(`notifier off: no ${NTFY_CONFIG_PATH}`);
    feed.start();
    out({ url: server.url, lanUrl: server.lanUrl(), lanHost: cfg.host, allowIps: cfg.allowIps });
    if (o.open && process.platform === 'darwin') spawn('open', [server.url], { stdio: 'ignore', detached: true }).unref();
    const shutdown = async () => { manager.stopAll(); feed.stop(); await server.close(); process.exit(0); };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }));

const agentOptions = (c: typeof uiCmd) => c
  .option('--port <n>', 'port (default 4410)')
  .option('--host <ip>', 'extra listen address, or "none" (default 100.92.71.97)')
  .option('--allow-ip <ip>', 'source IP allowed to connect; repeatable', collect);
agentOptions(uiCmd.command('install-agent')
  .description('Install a launchd agent that keeps `brain ui` running under caffeinate -s (idempotent)'))
  .option('--dry-run', 'print the plist instead of installing it')
  .action((o) => run(() => {
    const cfg = resolveUiConfig({ port: o.port, host: o.host, allowIp: o.allowIp });
    const paths = defaultAgentPaths(packageRoot());
    if (o.dryRun) { process.stdout.write(buildPlist(cfg, paths, agentEnv())); return; }
    out({ ...installAgent(cfg, paths), ...agentStatus() });
  }));
uiCmd.command('uninstall-agent').description('Stop and remove the launchd agent')
  .action(() => run(() => out(uninstallAgent(defaultAgentPaths(packageRoot())))));
uiCmd.command('agent-status').description('launchd state of the brain ui agent')
  .action(() => run(() => out(agentStatus())));

// ---- night audit ----
const auditCmd = program.command('night-audit').description('Nightly audit of the Claude conversations: proposals for you to approve');
auditCmd.command('run').description('Audit the conversations since the last good run (read only; writes one report)')
  .option('--hours <n>', 'look back this many hours instead')
  .option('--model <name>', 'Claude model', 'opus')
  .option('--push', 'send the morning push (07:00, or at once when later)')
  .option('--dry-run', 'print the exact text that would go to Claude, and stop')
  .action((o) => runAsync(async () => {
    const hours = o.hours === undefined ? undefined : Number(o.hours);
    if (hours !== undefined && !(hours > 0)) throw new Error('--hours must be a number above 0');
    const now = new Date();
    const from = hours ? new Date(now.getTime() - hours * 3_600_000) : undefined;
    const d = db({ migrate: false });
    if (o.dryRun) { process.stdout.write((await prepareAudit(d, { now, from })).prompt); return; }
    const ntfy = o.push ? loadNtfyConfig() : null;
    const r = await runAudit(d, {
      now, from, model: o.model, log: (m) => console.error(`[night audit] ${m}`),
      push: ntfy ? { send: ntfySender(ntfy), uiUrl: ntfy.uiUrl } : undefined,
      // Same kind of test hook as the workers have.
      command: process.env.BRAIN_AUDIT_COMMAND ? JSON.parse(process.env.BRAIN_AUDIT_COMMAND) : undefined,
    });
    out({ id: r.id, status: r.status, error: r.error, from: r.from, to: r.to, costUsd: r.costUsd, stats: r.stats, findings: r.findings.map(f => f.title) });
    if (r.status === 'failed') process.exitCode = 1;
  }));
auditCmd.command('list').description('Reports and your decisions')
  .action(() => run(() => out(auditView(auditDir(db({ migrate: false }))))));
auditCmd.command('install-agent').description('Run the audit each night at 01:00 (launchd; safe to repeat)')
  .option('--dry-run', 'print the plist instead of installing it')
  .action((o) => run(() => {
    const paths = auditAgentPaths(packageRoot());
    if (o.dryRun) { process.stdout.write(buildAuditPlist(paths, agentEnv())); return; }
    out(installAuditAgent(paths));
  }));
auditCmd.command('uninstall-agent').description('Stop the nightly audit').action(() => run(() => out(uninstallAuditAgent(auditAgentPaths(packageRoot())))));
auditCmd.command('agent-status').description('launchd state of the nightly audit').action(() => run(() => out(agentStatus(AUDIT_LABEL))));

await program.parseAsync();
