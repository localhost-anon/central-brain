import fs from 'node:fs';
import path from 'node:path';
import type { BrainDb } from '../db/connection.js';
import { createGoal, listGoals } from '../services/goals.js';
import { setGoalProject } from '../services/goal-project.js';
import { listProjects } from '../services/projects.js';
import type { DigestStats } from './digest.js';

/**
 * Night audit files, beside the Brain database: one JSON file per run, written once by the job, and
 * decisions.json, written only by the UI server. Two writers never share a file.
 */
export interface Evidence { session: string; sessionId: string; project: string; detail: string }
export interface Finding {
  id: string; title: string; kind: 'improve' | 'automate' | 'optimize'; project: string | null;
  problem: string; proposal: string; impact: 'high' | 'medium' | 'low'; effort: 'small' | 'medium' | 'large'; evidence: Evidence[];
}
export interface Report {
  id: string; createdAt: string; from: string; to: string; status: 'ok' | 'failed'; error?: string;
  summary: string; model: string; costUsd: number | null; stats: DigestStats | null; findings: Finding[];
}
export interface Decision { decision: 'approved' | 'rejected'; at: string; goalId?: string }
export type Decisions = Record<string, Decision>;

export const auditDir = (db: BrainDb): string => path.join(path.dirname(db.$client.name), 'night-audit');
const REPORT = /^\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/;

function writeAtomic(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export const reportId = (at: Date): string => at.toISOString().replace(/[:.]/g, '-');
export const saveReport = (dir: string, r: Report): void => writeAtomic(path.join(dir, `${r.id}.json`), r);

/** Newest first. A damaged file is left out, so that it cannot hide the other reports. */
export function listReports(dir: string): Report[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => REPORT.test(f)).sort().reverse().flatMap(f => {
    try { return [JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Report]; } catch { return []; }
  });
}

export function readDecisions(dir: string): Decisions {
  const file = path.join(dir, 'decisions.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) as Decisions : {};
}

export function findFinding(dir: string, id: string): Finding | undefined {
  return listReports(dir).flatMap(r => r.findings).find(f => f.id === id);
}

const marker = (id: string) => `Night audit finding ${id}`;

/**
 * Approve makes one draft goal, and a repeat returns that same goal. Reject can still turn into
 * approve (a wrong tap), but an approved finding already has a goal: cancel that goal instead.
 * Everything here is synchronous, so two requests to one server cannot interleave.
 */
export function decide(db: BrainDb, dir: string, id: string, decision: 'approved' | 'rejected', now = new Date()): Decision {
  const finding = findFinding(dir, id);
  if (!finding) throw new Error(`Finding not found: ${id}`);
  const all = readDecisions(dir);
  const before = all[id];
  if (before?.decision === decision) return before;
  if (before?.decision === 'approved') throw new Error(`This proposal is already approved as ${before.goalId}. Cancel that goal instead.`);
  const next: Decision = { decision, at: now.toISOString() };
  if (decision === 'approved') {
    // A stop between "goal created" and "decision saved" must not make a second goal on the next try.
    const existing = listGoals(db).find(g => g.objective?.includes(marker(id)));
    next.goalId = existing?.id ?? createFindingGoal(db, finding);
  }
  writeAtomic(path.join(dir, 'decisions.json'), { ...all, [id]: next });
  return next;
}

function createFindingGoal(db: BrainDb, f: Finding): string {
  const goal = createGoal(db, { title: f.title, objective: `${f.proposal}\n\nProblem: ${f.problem}\n\n${marker(f.id)}` });
  const project = f.project && listProjects(db).find(p => p.name.toLowerCase() === f.project!.toLowerCase());
  if (project) setGoalProject(db, goal.id, project.id);
  return goal.id;
}

export interface ReportView extends Omit<Report, 'findings'> { findings: (Finding & { decision: Decision | null })[] }

export function auditView(dir: string, limit = 30): { open: number; reports: ReportView[] } {
  const decisions = readDecisions(dir);
  const reports = listReports(dir).map(r => ({ ...r, findings: r.findings.map(f => ({ ...f, decision: decisions[f.id] ?? null })) }));
  return { open: reports.flatMap(r => r.findings).filter(f => !f.decision).length, reports: reports.slice(0, limit) };
}
