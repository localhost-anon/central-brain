<p align="center">
  <img src="docs/media/icon.svg" width="112" alt="Central Brain icon">
</p>

<h1 align="center">Central Brain</h1>

<p align="center">
  <strong>Learn it in one project. Use it in the next.</strong><br>
  One local knowledge base for Claude Code, Codex and other MCP agents across all your projects.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
  <a href="https://github.com/localhost-anon/central-brain/stargazers"><img src="https://img.shields.io/github/stars/localhost-anon/central-brain?style=flat&logo=github" alt="GitHub stars"></a>
  <a href="https://github.com/localhost-anon/central-brain/network/members"><img src="https://img.shields.io/github/forks/localhost-anon/central-brain?style=flat&logo=github" alt="GitHub forks"></a>
  <a href="https://github.com/localhost-anon/central-brain/commits/main"><img src="https://img.shields.io/github/last-commit/localhost-anon/central-brain?logo=github" alt="Last commit"></a>
  <br>
  <a href="https://github.com/localhost-anon/central-brain/actions/workflows/ci.yml"><img src="https://github.com/localhost-anon/central-brain/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/localhost-anon/central-brain/actions/workflows/github-code-scanning/codeql"><img src="https://github.com/localhost-anon/central-brain/actions/workflows/github-code-scanning/codeql/badge.svg" alt="CodeQL"></a>
  <a href="#quickstart"><img src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white" alt="Node.js 20+"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs welcome"></a>
</p>

<p align="center">
  <a href="#how-it-works">How it works</a> ·
  <a href="#see-what-your-agents-know">Memory</a> ·
  <a href="#night-audit">Night Audit</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#quickstart">Quickstart</a> ·
  <a href="#connect-your-agents">Connect agents</a> ·
  <a href="#command-reference">Commands</a> ·
  <a href="#data-and-safety">Data &amp; safety</a>
</p>

**“Didn't we fix this already?”**

You did. Three weeks ago, in another repo, with another agent.

Say Claude Code helps you track down duplicate orders in your checkout service. The payment provider sent the same webhook twice. Claude Code saves the lesson in Central Brain.

> Payment providers can send the same webhook twice. Store the event ID and skip duplicates.

Weeks later, you ask Codex to build billing in a different repo. It searches Central Brain for `duplicate webhook`, finds that lesson, skips repeat events and adds a test that sends the same event twice. Only one invoice gets created.

You didn't have to remember the fix or which repo it was in.

## How it works

1. **Remember.** Your agent saves a lesson once. Every connected project can use it.
2. **Recall.** The [session hook](#wire-the-hooks) brings in context from your active goal and current project first. With each prompt, another hook reminds the agent to search across projects for details it needs.
3. **Improve.** Optional [Night Audit](#night-audit) looks across Claude Code sessions for recurring problems, including ones nobody thought to record.

Once the lesson above is saved, you can find it yourself. Search on the [Memory page](#see-what-your-agents-know), or run `brain context search "duplicate webhook"`.

The first search downloads a small model. After that, search runs locally.
New entries match by keyword right away. To find them by meaning too, run `brain embed reindex` after you add them.

### What carries over

- **Knowledge and lessons** capture how a project works and what you learned by working on it.
- **Decisions** preserve what you chose and why.
- **Failures** track errors, attempted fixes and how you checked them. MCP failure search returns the error text only. To see the saved fix, open the [Memory page](#see-what-your-agents-know) or run `brain failure show <id>`.
- **Principles** guide agents in one project or across all of them.
- **[Goals](#how-a-goal-flows)** preserve the agreed outcome and unfinished work. Closing a goal requires evidence unless you force it with a reason.

Use [memory upkeep](#memory-upkeep) to find stale or duplicate entries.

## See what your agents know

**What did Claude Code and Codex learn this month?**

Open the **Memory** page in the [web UI](#web-ui-and-phone-access). It lists what your agents saved, from every project, in one place.

<p align="center">
  <a href="docs/media/memory.png"><img src="docs/media/memory.png" width="800" alt="The Memory page: a search box, a project filter and type filters above a list with a decision and its reason, a learning used 6 times, and a solved failure with its verified fix"></a>
</p>

- **Search everything at once.** One box covers learnings, knowledge, decisions and failures.
- **Get the fix with the error.** Each failure shows the fixes your agents tried, and which one was verified.
- **See what gets reused.** Each learning shows how often it was marked useful.
- **Trace it back.** Each entry shows its project and date. Where a goal is linked, you can open it.

Filter by type or project. The page is view only, and it hides retired and replaced entries. Use [memory upkeep](#memory-upkeep) to clean up the rest.

## Night Audit

**What about the lessons nobody thought to save?**

Imagine you and Claude Code spend ten minutes getting the checkout tests running. The test database was offline, so you started it yourself. Later that day, the same thing happens in a fresh session. Both times the tests pass in the end, so nobody records the setup problem.

With Night Audit enabled, Claude reviews a redacted digest of your Claude Code sessions overnight. It looks for repeated corrections, recurring errors and manual work worth automating. Here's one proposal you might see in the morning.

> **Start the test database from the checkout test script.**
>
> In both sessions, the first test run failed because the database was offline. You started it manually and waited for it to accept connections. Add those steps to the test script so the next session can run the suite with one command.

Each report includes up to five proposals, with the conversations behind each one. **Approve** creates a draft goal. You decide when to start it. **Reject** hides the proposal.

Night Audit is optional and currently reads Claude Code sessions only. [Preview what goes to Claude](#night-audit-setup) before scheduling a run.

## Architecture

Every connected project and agent shares one SQLite file, `~/.central-brain/brain.db`. That's why a lesson saved in checkout is available in billing.
Agents access it through the MCP server. You can use the CLI or open the optional [web UI](#web-ui-and-phone-access) to review their work.

> **The database stays on your machine.** If your agent uses a hosted model, its provider sees any entries the agent includes in the model's context.
> Optional workers use their agent's model provider. [Night Audit](#night-audit) sends redacted conversation text to Claude, and phone notifications go to an ntfy server you choose.

<p align="center">
  <a href="docs/media/architecture.svg"><img src="docs/media/architecture.svg" width="640" alt="Architecture: agents use the hooks and the MCP server, and you use the CLI and the web UI. All four use the services, which read and write brain.db. The worker manager starts Claude Code or Codex sessions. Night Audit sends redacted text to Claude. The web UI can send phone pushes."></a>
</p>

| Part | What it does | Source |
|---|---|---|
| **Hooks** | Add Brain context and reminders to a session. The session start hook calls the CLI, and the prompt hook reads the active goal from the database. | `hooks/` |
| **MCP server** | Gives agents the `brain_*` tools over stdio. Each client starts its own copy. | `src/mcp/` |
| **CLI** | Gives you and your scripts the same operations as `brain` commands. | `src/cli/` |
| **Web UI** | Shows goals, approvals and chat. It sees changes from every agent, because it checks the database each second. | `src/web/`, `web/` |
| **Services** | Hold the rules: the goal contract, evidence, memory, search and projects. | `src/services/` |
| **Worker manager** | Runs inside the web UI process. It starts one Claude Code or Codex session for a goal and records its activity. | `src/workers/` |
| **Night Audit** | Reads your Claude Code conversations and saves proposals. launchd starts it. | `src/night-audit/` |
| **Database** | One SQLite file with full-text indexes and embeddings. | `src/db/`, `drizzle/` |

The full design is in [ARCHITECTURE.md](ARCHITECTURE.md), and the agent operating rules are in [CLAUDE.md](CLAUDE.md).

## Quickstart

### Requirements

- Node.js 20+.
- An agent that supports MCP: Claude Code, Codex or another.
- `jq` and `sqlite3` on `PATH`. The prompt hook uses them.
- For workers in the web UI: Claude Code, Codex or both.
- For Night Audit: Claude Code.
- For the background agents: macOS, because they use launchd.

### Install

```bash
git clone https://github.com/localhost-anon/central-brain.git ~/Projects/central-brain
cd ~/Projects/central-brain
npm install
npm run build
npm link            # optional: puts `brain` on your PATH
brain init          # creates ~/.central-brain/brain.db and applies migrations
```

The hook scripts assume the repo lives at `~/Projects/central-brain`. If you clone it somewhere else, edit the paths in `hooks/` and `bin/brain-claude`.

Next, [connect your agents](#connect-your-agents).

Optionally, register your projects with `brain project scan ~/Projects`, and run `brain embed reindex` to enable search by meaning. The first search or reindex downloads a small embedding model to `~/.central-brain/models`.

## Connect your agents

Claude Code, Codex and any other LLM agent that supports MCP can share one Brain.
All of them read and write the same `~/.central-brain/brain.db`.
A lesson that Claude Code saves today is there when Codex searches tomorrow.

There are three parts. Only the first is required:

| Part | What it gives the agent | Works with |
|---|---|---|
| **MCP server** | The `brain_*` tools to search and record | Any client that can start a local (stdio) MCP server |
| **Hooks** | Brain context and reminders, without a tool call | Claude Code (all four events), Codex (two events) |
| **Instructions** | The rule to search Brain first and record results | Any agent that reads an instruction file |

### Register the MCP server

The server runs on your machine over stdio. It needs no port, account or API key. Each client starts its own copy.

**Claude Code**, for every project:

```bash
claude mcp add --scope user central-brain -- node ~/Projects/central-brain/dist/mcp/server.js
```

**Codex**:

```bash
codex mcp add central-brain -- node ~/Projects/central-brain/dist/mcp/server.js
```

This command adds the server to `~/.codex/config.toml`:

```toml
[mcp_servers.central-brain]
command = "node"
args = ["/absolute/path/to/central-brain/dist/mcp/server.js"]
```

**Other MCP clients**: many use this JSON shape. Check your client's documentation for the file location, and use an absolute path:

```json
{
  "mcpServers": {
    "central-brain": {
      "command": "node",
      "args": ["/absolute/path/to/central-brain/dist/mcp/server.js"]
    }
  }
}
```

To use a different database, set the `BRAIN_DB` environment variable for the server and the hooks. Restart the agent after you register the server or rebuild Brain.

### What the tools do

The server has 54 tools. These are the main ones:

| To do this | Use these tools |
|---|---|
| Find what Brain knows | `brain_context_search`, `brain_context_get`, `brain_knowledge_search`, `brain_learning_search`, `brain_failure_search` |
| Save what you learned | `brain_knowledge_add`, `brain_learning_add`, `brain_decision_add`, `brain_observation_add` |
| Record an error and its fix | `brain_failure_record`, `brain_failure_solution_add` |
| Run a goal | `brain_goal_create`, `brain_goal_intake`, `brain_goal_lock`, `brain_goal_start`, `brain_goal_converge`, `brain_goal_complete` |
| Plan and prove the work | `brain_requirement_add`, `brain_work_create`, `brain_work_update`, `brain_verification_record` |
| Know your projects | `brain_project_list`, `brain_project_scan`, `brain_goal_link_project` |
| Keep memory clean | `brain_audit`, `brain_knowledge_supersede`, `brain_knowledge_invalidate`, `brain_learning_retire` |

`brain_goal_create` and `brain_context_get` use the folder where the server started to find the current project.

### Wire the hooks

| Event | Script | What it prints | Claude Code | Codex |
|---|---|---|:---:|:---:|
| `SessionStart` | `hooks/session-start.sh` | JSON text: the active goal, decisions, knowledge and learnings (current project first), stale goals | ✓ | ✓ |
| `UserPromptSubmit` | `hooks/user-prompt.sh` | Hook JSON: a reminder to search Brain first, and the active goal | ✓ | ✓ |
| `Stop`, `PreCompact` | `hooks/stop.sh` | Plain text: a reminder to save decisions, learnings and verification | ✓ | – |

If the Brain database is missing, the hooks do not block the session.

**Claude Code**: add the hooks to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart":     [{ "hooks": [{ "type": "command", "command": "~/Projects/central-brain/hooks/session-start.sh" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "~/Projects/central-brain/hooks/user-prompt.sh" }] }],
    "Stop":             [{ "hooks": [{ "type": "command", "command": "~/Projects/central-brain/hooks/stop.sh" }] }],
    "PreCompact":       [{ "hooks": [{ "type": "command", "command": "~/Projects/central-brain/hooks/stop.sh" }] }]
  }
}
```

**Codex**: add the first two hooks to `~/.codex/hooks.json`:

```json
{
  "hooks": {
    "SessionStart":     [{ "hooks": [{ "type": "command", "command": "echo 'Central Brain context:'; /absolute/path/to/central-brain/hooks/session-start.sh" }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "/absolute/path/to/central-brain/hooks/user-prompt.sh" }] }]
  }
}
```

Keep the `echo` in the first command. Without it, the output starts with `{`, and Codex rejects it as invalid hook JSON.
Codex also cuts the middle out of long hook output, so the agent must use `brain_context_search` for the details.

Then run `/hooks` in Codex and trust both hooks. Codex skips new or changed hooks until you do.
Do not add `stop.sh` to Codex: its `Stop` event accepts only JSON, and its `PreCompact` event ignores plain text ([Codex hooks documentation](https://learn.chatgpt.com/docs/hooks)).

If a hooks file already has entries, merge these into it. Do not replace the file.

### Tell the agent to use it

Tools help only when the agent calls them. Put this in the instruction file that your agent reads in every project, such as `~/.claude/CLAUDE.md` for Claude Code or `~/.codex/AGENTS.md` for Codex:

```markdown
Central Brain is the shared memory for all projects.
- Before you act, run `brain_context_search` with the key terms of the request.
- Before you fix an error, run `brain_failure_search`.
- Before you change anything, create a goal with `brain_goal_create` and run `brain_goal_intake`.
- When you finish, record decisions, fixes and learnings. Never store secrets.
```

The full operating rules are in [CLAUDE.md](CLAUDE.md) and [AGENTS.md](AGENTS.md). For an agent without hooks, this file is the only reminder.

### Check the connection

Ask the agent: "Search Central Brain for recent decisions." It must call `brain_context_search`.
An agent without MCP can use the same Brain from a shell: `brain context search "<words>"`.

## How a goal flows

```
create → intake → lock → plan (work units) → start → work → verify → converge → complete
```

1. **Create.** Run `brain goal create "<title>" -o "<objective>"`.
2. **Intake.** Run `brain goal intake <id>`. It surfaces related memory and contract gaps, and asks two standing questions:
   - `review:behaviour`: which user-visible choices does this involve?
   - `review:coverage`: which areas still need contract lines? The areas are behaviour, data, failure modes, edge cases, non-functional, integration and completion.

   Sessions may add at most **5** material questions of their own, each with a recommended answer. Ask them in one batch.
3. **Lock.** Run `brain goal lock <id>`. Lock refuses unless:
   - the contract is complete;
   - every required success criterion states **one claim** and has a **verify method** (`test | command | api | inspection | manual`);
   - every applicable **principle** is acknowledged (see Principles below).
4. **Plan and start.** Create work units with `--serves <criterion ids>`. `brain goal start` refuses while any required criterion has no work unit serving it.
5. **Verify.** For each criterion, run `brain verify add … --verdict verified|partial|failed` with the real observed output. `partial` never counts as passing, and a `verified` verdict needs actual output plus a verification type that matches the criterion's verify method.
6. **Converge.** Run `brain goal converge <id>`. It lists typed findings:
   - missing, partial or contradicting evidence;
   - stale evidence (recorded before later work finished);
   - unfinished work;
   - open failures;
   - uncovered criteria.

   Fix them until it reports **converged**.
7. **Complete.** `brain goal complete <id>` refuses while CRITICAL or HIGH findings remain. `--force` needs `--reason`; the reason is recorded as a decision and the goal is permanently marked as force-completed. A goal that was never locked cannot complete without force.

### Failures

Failures resolve only with a solution that has `--verdict verified` and a `--reproduction` note saying how the original symptom was re-checked. Passing tests alone count as `partial`.

### Principles

Principles are durable rules stored as knowledge with category `principle`, scoped either GLOBAL or to a project (for example "sandbox first"). Link a goal to its project with `brain goal link-project`. Then acknowledge each principle with `brain principle ack`, either as `honoured` or as an `exception` with a reason; an exception is recorded as a decision.

### Rules versions

Goals locked before these rules shipped stay on `rules_version 0` and keep the original, simpler completion check. Every goal locked afterwards gets `rules_version 1`.

### Stale goals

Open goals with no activity for `BRAIN_STALE_DAYS` (default 7) are skipped by `brain goal current` and listed at session start. Close them with `goal complete`, or retire them with `brain goal cancel <id> <reason>`.

## Memory upkeep

| What | How it works |
| --- | --- |
| Order | Session context shows entries of the current goal first, then the project of the current folder, then global ones. Learnings rank by times used, then newest. |
| `brain audit` | Lists entries that need attention and suggests a command for each. It is read-only. The default stale limit is 60 days. |
| Near-duplicates | The audit compares embeddings. Run `brain embed reindex` first, so that older entries have one. |
| `brain learning retire` | Hides a learning from search and session context. `brain learning restore` undoes it. |

Approve each entry before you retire or invalidate it.

## Web UI and phone access

Open `brain ui` when you want to inspect evidence, review a decision or see what a worker is doing. [Take the screen tour](#screen-tour).

| Page | What you do there |
|---|---|
| **Goals** | See every goal by state: Needs you, Running, Stuck, No worker, Done, Failed or Cancelled. A wide screen shows a map, where each goal is a line with one point for each success criterion. A phone shows a board of tiles with the criteria count. |
| **Needs you** | Allow or deny a worker's request, with a note if you want. Accept the recommended answer to a question, or write your own. |
| **Goal** | Read the contract, the evidence for each criterion and the activity. Start or stop the worker, and [chat with it](#chat-with-a-worker). |
| **Memory** | Search the [learnings, knowledge, decisions and failures](#see-what-your-agents-know) your agents saved, with the fix for each solved failure. |
| **Night audit** | Approve or reject the proposals of [Night Audit](#night-audit). |
| **New goal** | Create a goal, and choose its project and its worker. |

### Screen tour

<p align="center">
  <a href="docs/media/goals.png"><img src="docs/media/goals.png" width="800" alt="The goal map: each goal is a line with one point for each success criterion, grouped by state, beside two decisions that wait for the user"></a>
</p>

**Goal page** · Answer the worker, and see the evidence for each criterion.

[![A goal page: an approval card with Allow and Deny, the worker controls, the activity list, and four criteria, two of them with evidence](docs/media/goal.png)](docs/media/goal.png)

**Memory** · Search what your agents saved, in every project. [See the page](#see-what-your-agents-know).

**Night audit** · Approve a proposal to make a draft goal, or reject it.

[![The night audit page with two proposals, each with Approve and Reject](docs/media/audit.png)](docs/media/audit.png)

**Phone** · The same goals, as a board of tiles.

| Board | Needs you | Memory | Chat with a worker |
| --- | --- | --- | --- |
| [![Phone view: a tile for each goal with its criteria count and state, above the decision cards](docs/media/phone-goals.png)](docs/media/phone-goals.png) | [![Phone view of an approval card with Allow and Deny, and a question with a recommended answer](docs/media/phone-needs.png)](docs/media/phone-needs.png) | [![Phone view of the Memory page: search, filters, a decision, a learning and a failure](docs/media/phone-memory.png)](docs/media/phone-memory.png) | [![Phone view of a chat with a worker, which now waits for an approval](docs/media/phone-chat.png)](docs/media/phone-chat.png) |
| See the state of each goal. | Approve an action or answer a question. | Look up a lesson or a fix. | Send a message while the worker runs. |

*Screenshots show the real web UI with a demo database and a scripted worker.
Select any screenshot to open it full size.*

### Which agent runs a goal

The agent that created the goal runs it. Claude Code runs the goals that Claude Code created, and Codex runs the goals that Codex created.

- **Unknown creator.** A goal that you make in the web UI uses `defaultAgent` in `~/.central-brain/config.json`: `"claude"` (the default) or `"codex"`. Older goals with no recorded creator use it too. Restart the UI after you change it.
- **Your choice wins.** Choose another agent in the new goal form or on the goal page. On the goal page, stop the worker first. The new agent starts a new session and continues from the goal state in Brain.
- **You start the work.** No worker starts when an agent creates a goal. Start it on the goal page, or with "Start a worker now" in the new goal form.

**Codex workers** need the `codex` command, a Codex login, and the [`central-brain` MCP server](#register-the-mcp-server) in `~/.codex/config.toml`. They use the model from your Codex config.

- A Codex worker writes freely in the project folder and the temporary folders. Network access and changes outside them become approval cards.
- Brain tools run without a card. Tools of other MCP servers show a card when Codex asks for approval.
- When a worker starts, Codex marks the project folder as trusted in `~/.codex/config.toml`.

### Projects

The sidebar groups goals by project. On a phone, select "Find goals" to open it. A goal's project is set in these ways:

- A goal that you create through MCP or `brain goal create` links to the registered project that contains the current folder. `--project <name>` overrides it.
- You can change the project with the picker on the goal page, or with `brain goal set-project <id> <project|none>`.
- `brain project infer-goals [--dry-run]` links existing goals once. It uses paths in the contract, project-scoped records, the worker's folder, or a project name in the title. It never changes an existing link, and it leaves unclear goals in "No project".

### Addresses

The UI listens on `127.0.0.1:4410`. It can also listen on your Mac's **Tailscale IP**, while that address exists on a local interface (Tailscale is up). It never listens on `0.0.0.0`.

> **Set your own addresses.** The built-in defaults for the Tailscale IP and the allowlist belong to the author's devices.
> Pass your own with `--host` and `--allow-ip`, or use `--host none` for localhost only.

### Reach it from a phone

Turn Tailscale on in the phone. Find both addresses with `tailscale status`, then start the UI:

```bash
brain ui --host <mac-tailnet-ip> --allow-ip <mac-tailnet-ip> --allow-ip <phone-tailnet-ip>
```

Open `http://<mac-tailnet-ip>:4410` on the phone. Use the IP: the Host check accepts IP addresses only, not the MagicDNS name. The phone connects to the Mac directly over the tailnet, with no subnet router in the path, so it works on any network.

### Source-IP allowlist

Only `127.0.0.1` and the addresses on the allowlist can connect. Every other address gets `403`, and `~/.central-brain/logs/ui.log` records it as `refused <ip> …`. `--allow-ip` replaces the default list, so repeat it for every device you want to keep.

Configure it with `--host <ip|none>`, `--port <n>` and `--allow-ip <ip>` (repeatable), or with the env vars `BRAIN_UI_HOST`, `BRAIN_UI_PORT` and `BRAIN_UI_ALLOW_IPS`.

> **No login.** Anything that can connect from an allowed address can launch Claude Code and Codex workers on the Mac. The allowlist is the only gate. A Tailscale ACL that lets only the phone reach `<mac-tailnet-ip>:4410` adds a second gate.

### Keep it running

`brain ui install-agent` installs a launchd agent that starts `brain ui` at login and restarts it if it stops. The agent runs under `caffeinate -s`, so the Mac does not sleep while on AC power. Check it with `brain ui agent-status`, and remove it with `brain ui uninstall-agent`.

Install the agent from the checkout you run day to day, because the plist stores absolute paths to `node` and `dist/`. Run `install-agent` again after you upgrade Node or change any flag.

A MacBook still sleeps when you close the lid. To keep it awake with the lid closed, run `sudo pmset -a disablesleep 1` yourself, and use `sudo pmset -a disablesleep 0` to undo it. Brain never runs sudo.

### Phone pushes (ntfy)

`brain ui` sends a push to a self-hosted [ntfy](https://ntfy.sh) server when:

| Event | Priority |
|---|---|
| A worker waits for your answers or an approval | high |
| A worker finished | normal |
| A worker failed | high |
| A goal completed (also from terminal sessions) | normal |

A push shows the project, the goal title and the reason. It never shows question text, paths or logs. Tap it to open the goal. State that exists when the UI starts sends nothing, and a stopped worker sends nothing.

The notifier reads `~/.central-brain/ntfy.json` (keep it mode 600; it holds the token):

```json
{ "url": "http://<ntfy-server>:2586", "topic": "brain", "token": "tk_…", "uiUrl": "http://<mac-tailnet-ip>:4410" }
```

Without the file, the notifier is off and `ui.log` says `notifier off`. If ntfy is unreachable, the UI keeps running and logs `push failed`. There are no retries. Restart the agent after you change the file (`brain ui install-agent`).

On the phone, install the ntfy app, add the server URL, log in, and subscribe to the topic. If the server is on your tailnet only, pushes arrive while Tailscale is on.

### Chat with a worker

Each goal page has a message box under the thread. Type a message and tap Send (Cmd/Ctrl+Enter on a keyboard). Messages are 1 to 4000 characters.

| Worker state | What happens to your message |
|---|---|
| Live, between turns | The worker gets it at once. |
| Mid-turn (working or waiting for an approval) | The worker gets it when the current turn ends. It goes before the automatic "continue" nudge. |
| Stopped, finished or failed | Brain resumes the last worker session with your message as the first input. |
| Never started | Brain starts a worker with the goal brief plus your message. |

The thread shows your messages as "You", the full text replies as "Worker", and tool calls as one-line events. It covers every run of the goal. A message sends no push.

Your messages and worker replies render basic markdown: bold, italic, inline code, code blocks, bullet and numbered lists, links, and headings (as bold lines). Pipe tables stay as monospace text. Only `http`, `https` and `mailto` links are clickable, and they open in a new tab. All message text is HTML-escaped first, so a message cannot inject markup. Brain stores the original text unchanged. When a message cannot reach the worker (the process is gone, or it is still shutting down), the UI shows the error and Brain stores nothing.

## Night Audit setup

Night Audit reads Claude Code conversations from `~/.claude/projects`. You can run it once or schedule it on macOS.

1. At 01:00, launchd starts the audit. If the Mac sleeps then, the audit runs when it wakes.
2. The audit collects the conversations since the last good run: 24 hours for the first run, and 7 days at most.
3. It redacts secrets, then sends the text to one headless Claude call that has no tools, MCP servers or hooks.
4. It saves one report with at most 5 proposals in `~/.central-brain/night-audit/`. Each proposal names the conversations that support it.
5. You decide on the Night audit page. **Approve** makes a draft goal, and no work starts until you start it. **Reject** hides the proposal.

The audit itself changes no code, goals or memory. Redaction uses patterns, so it can miss an unusual secret. Before the first run, read the exact text that would go to Claude:

```bash
brain night-audit run --dry-run     # print the text and stop; nothing is sent
brain night-audit run               # run it once now
brain night-audit install-agent     # run it each night at 01:00
```

The scheduled run also sends one [phone push](#phone-pushes-ntfy) with the result, if you set up ntfy. ntfy holds it until 07:00. For a manual run, add `--push`.

`brain night-audit` and `brain audit` are different. Night Audit reads conversations and proposes work. [`brain audit`](#memory-upkeep) checks the entries in Brain's memory, and it sends nothing out.

## Command reference

`brain <group> --help` shows every option. Every command prints JSON.

| Group | Commands |
|---|---|
| Setup | `init`, `migrate` (snapshot, then apply pending migrations), `backup` (to `~/.central-brain/backups/`) |
| `goal` | `create`, `list`, `show`, `current`, `intake`, `set --risk/--autonomy`, `lock [--force --reason]`, `start`, `block`, `converge`, `complete [--force --reason]`, `cancel`, `resume`, `link-project`, `set-project <id> <project\|none>` |
| `goal requirement` | `add <goalId> <text> --type <type> [--verify <method>] [--coverage <category>]`, `status` |
| `goal question` | `add [--detail] [--recommended <answer>]`, `answer [--as <type> --verify --coverage]`, `dismiss`, `list [--open]` |
| `principle` | `ack <goalId> <knowledgeId> honoured\|exception <note>` |
| `work` | `create <goalId> <title> [--serves <ids>] [--depends-on …]`, `update --status`, `list`, `ready` |
| `verify` | `add [--verdict verified\|partial\|failed] [--type] [--actual]`, `goal <goalId>` (verification state) |
| `failure` | `add`, `search`, `show`, `solution <id> <fix> --verdict … --reproduction …`, `resolve <id> <reason>` |
| `decision` | `add`, `list` |
| `observe` | `observe <text> [-g <goalId>]` |
| `approval` | `add`, `resolve` (gates for irreversible actions) |
| `knowledge` | `add`, `search`, `verify`, `invalidate`, `supersede` |
| `learning` | `add`, `search`, `useful`, `retire` (hide from search and session context), `restore` |
| `audit` | `audit [--stale-days 60] [--limit 20]`: read-only report of stale, near-duplicate, never-used and badly scoped memory |
| `night-audit` | `run [--hours <n>] [--model <name>] [--push] [--dry-run]`, `list`, `install-agent [--dry-run]`, `uninstall-agent`, `agent-status` |
| `project` / `repo` | `project add\|list\|show\|scan\|infer-goals`, `repo add\|list` |
| `context` | `get [--current] [--budget N]`, `search <query>` |
| `embed` | `reindex` (local ONNX embeddings; all searches are hybrid FTS + vector) |
| `import` | `claude-mem` (one-time, idempotent) |
| `model` | `recommend` (model tier for a goal); `bin/brain-claude` launches Claude Code with it |
| `ui` | `ui [--host --port --allow-ip]`, `ui install-agent [--dry-run]`, `ui uninstall-agent`, `ui agent-status` |

The MCP server exposes the same operations as `brain_*` tools. Examples include `brain_goal_intake`, `brain_goal_converge`, `brain_principle_ack`, `brain_audit` and `brain_failure_solution_add`. Their descriptions carry the rules above, so sessions learn them from the tool list.

## Configuration

Brain works without a configuration file. Use these settings to change a default.

| Environment variable | What it sets | Default |
|---|---|---|
| `BRAIN_DB` | The database file | `~/.central-brain/brain.db` |
| `BRAIN_STALE_DAYS` | Days without activity before an open goal is stale | `7` |
| `BRAIN_UI_PORT` | The port of the web UI | `4410` |
| `BRAIN_UI_HOST` | The second address of the web UI, or `none` | See [Addresses](#addresses) |
| `BRAIN_UI_ALLOW_IPS` | The addresses that can connect, with commas between them | See [Source-IP allowlist](#source-ip-allowlist) |

Two optional files are in `~/.central-brain`:

| File | Key | What it sets | Default |
|---|---|---|---|
| `config.json` | `defaultAgent` | The worker for a goal with no known creator: `"claude"` or `"codex"` | `"claude"` |
| `config.json` | `maxWorkers` | How many workers can run at the same time | `2` |
| `config.json` | `modelMap` | The model that `brain model recommend` gives for each complexity | Built in |
| `ntfy.json` | `url`, `topic`, `token`, `uiUrl` | [Phone pushes](#phone-pushes-ntfy) | Off |

Restart the web UI after you change a file.

## Data and safety

- **Location.** The database is at `~/.central-brain/brain.db`. Override it with `BRAIN_DB`. The database never lives in the repo.
- **No secrets.** Do not store secrets in Brain. Reference environment variable or credential names instead.
- **Migrations.** The session hooks and the MCP server never migrate an existing database. After you pull schema changes, run `npm run build` and `brain migrate`, which takes a snapshot first. Until then, `context get` and `audit` return a "schema update pending" notice. Most other `brain` commands also apply pending migrations, after the same snapshot. To test a new migration, set `BRAIN_DB` to a copy.
- **Check migrations on a copy.** `npx tsx scripts/check-migration-on-copy.ts` migrates a copy of your database and confirms that all goals and learnings are unchanged.

## Development

```bash
npm test            # vitest (in-memory and temp-file databases only)
npx tsc --noEmit    # type check
npm run build       # compile to dist/
npm run db:generate # generate a drizzle migration after editing src/db/schema.ts
```

The code is organised as follows:

- `src/services/`: one module per concern.
- `src/services/contract-rules.ts`: every gate rule, as pure functions.
- `src/workers/`: the Claude Code and Codex workers.
- `src/night-audit/`: Night Audit.
- `web/`: the web UI, with no framework and no build step.
- `src/cli/` and `src/mcp/`: thin wrappers over the services.
- `drizzle/`: migrations. They must be additive.

## Contributing

`main` is protected. All changes, including the owner's, go through a pull request. The build, the tests and the secret scan must pass before it merges. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Open a branch, keep `npm test` and `npx tsc --noEmit` green, and describe the outcome in the PR.

Report security problems as [SECURITY.md](SECURITY.md) describes, not in a public issue.

## License

[MIT](LICENSE)
