import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentEnv, agentStatus, bootout, bootstrap, xml, type AgentPaths } from '../web/agent.js';

/** launchd agent for the nightly audit. launchd runs a missed job when the Mac wakes up. */
export const AUDIT_LABEL = 'dev.central-brain.night-audit';
export const AUDIT_HOUR = 1;

export function auditAgentPaths(packageRoot: string): AgentPaths {
  return {
    node: process.execPath,
    cli: path.join(packageRoot, 'dist', 'cli', 'index.js'),
    plist: path.join(os.homedir(), 'Library', 'LaunchAgents', `${AUDIT_LABEL}.plist`),
    log: path.join(os.homedir(), '.central-brain', 'logs', 'night-audit.log'),
  };
}

export function buildAuditPlist(p: AgentPaths, env: Record<string, string>): string {
  // caffeinate -i: the Mac stays awake until the audit ends.
  const args = ['/usr/bin/caffeinate', '-i', p.node, p.cli, 'night-audit', 'run', '--push'].map(a => `    <string>${xml(a)}</string>`).join('\n');
  const envXml = Object.entries(env).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${AUDIT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>${AUDIT_HOUR}</integer>
    <key>Minute</key><integer>0</integer>
  </dict>
  <key>StandardOutPath</key><string>${xml(p.log)}</string>
  <key>StandardErrorPath</key><string>${xml(p.log)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
</dict>
</plist>
`;
}

/** Idempotent: an existing agent is replaced. Installing does not start an audit. */
export function installAuditAgent(p: AgentPaths) {
  if (!fs.existsSync(p.cli)) throw new Error(`${p.cli} not found — run npm run build first`);
  fs.mkdirSync(path.dirname(p.plist), { recursive: true });
  fs.mkdirSync(path.dirname(p.log), { recursive: true });
  bootout(AUDIT_LABEL);
  fs.writeFileSync(p.plist, buildAuditPlist(p, agentEnv()));
  bootstrap(p.plist);
  return { plist: p.plist, log: p.log, ...agentStatus(AUDIT_LABEL) };
}

export function uninstallAuditAgent(p: AgentPaths): { removed: boolean } {
  bootout(AUDIT_LABEL);
  const existed = fs.existsSync(p.plist);
  if (existed) fs.rmSync(p.plist);
  return { removed: existed };
}
