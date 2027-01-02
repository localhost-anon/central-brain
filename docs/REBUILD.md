# Central Brain — Rebuild Specification

This document is a complete specification for rebuilding Central Brain from an empty folder. It describes what to build, the exact data model, every rule the gates enforce, every CLI command and MCP tool, the web UI, and the global Claude Code wiring (hooks, MCP registration and the global `CLAUDE.md` block).

It is a specification, not a source dump. Rebuild the code from it. Where a value is exact (a table, a column, a constant, an error rule), copy it exactly: other parts depend on it.

Generated on 2026-12-10 from `main` at commit `f3afee5`.

---

## Contents

1. [What Central Brain is](#1-what-central-brain-is)
2. [Technology and repository layout](#2-technology-and-repository-layout)
3. [Build order](#3-build-order)
4. [Database layer](#4-database-layer)
5. [Data model (every table)](#5-data-model-every-table)
6. [Full-text search migrations](#6-full-text-search-migrations)
7. [Identifiers](#7-identifiers)
8. [Goal lifecycle and status machine](#8-goal-lifecycle-and-status-machine)
9. [Contract rules (the gates)](#9-contract-rules-the-gates)
10. [Services (one per concern)](#10-services-one-per-concern)
11. [Search: FTS, embeddings and hybrid](#11-search-fts-embeddings-and-hybrid)
12. [Context for sessions](#12-context-for-sessions)
13. [CLI (`brain`)](#13-cli-brain)
14. [MCP server (`brain_*` tools)](#14-mcp-server-brain_-tools)
15. [Web UI server and API](#15-web-ui-server-and-api)
16. [Headless workers](#16-headless-workers)
17. [Phone notifications (ntfy)](#17-phone-notifications-ntfy)
18. [launchd agent](#18-launchd-agent)
19. [Front end (`web/`)](#19-front-end-web)
20. [Tests](#20-tests)
21. [Global Claude Code wiring](#21-global-claude-code-wiring)
22. [Install and verify a rebuild](#22-install-and-verify-a-rebuild)
23. [Safety rules](#23-safety-rules)
- [Appendix A — hook scripts (verbatim)](#appendix-a--hook-scripts-verbatim)
- [Appendix B — `bin/` launchers (verbatim)](#appendix-b--bin-launchers-verbatim)
- [Appendix C — global `~/.claude/CLAUDE.md` block (verbatim)](#appendix-c--global-claudeclaudemd-block-verbatim)

---

## 1. What Central Brain is

Central Brain is a durable memory and work ledger for Claude Code. Claude sessions forget everything when they end. Central Brain gives every session, in every project, one shared store to read and write.

Three ideas drive the design:

- **Goals, not tasks.** Each piece of work is a goal with a locked contract: objective, scope, constraints and success criteria.
- **Evidence, not claims.** A goal completes only when each required criterion has verified evidence and the converge report has no CRITICAL or HIGH findings.
- **Memory compounds.** Decisions, failures and their fixes, learnings and project knowledge are stored, searched and reused.

Delivery surfaces:

| Surface | Consumer | Notes |
|---|---|---|
| SQLite DB `~/.central-brain/brain.db` | everything | `BRAIN_DB` overrides the path. Never inside the repo. |
| CLI `brain` | the user, hooks, scripts | Every command prints JSON. |
| MCP server (stdio) | Claude Code sessions | Exposes the same operations as `brain_*` tools. |
| Hooks | Claude Code | Inject context at session start and a "Brain first" reminder on each prompt. |
| Web UI `brain ui` | the user (desktop + phone over Tailscale) | Goal list, contract, timeline, answers, approvals, headless workers (Claude Code or Codex). |

Design constraints:

- **No external services.** Search is SQLite FTS5 plus local ONNX embeddings.
- **No LLM inside Brain.** Every gate is a deterministic pure function. The session supplies judgement.
- **Thin wrappers.** CLI and MCP are thin layers over one service layer.
- **Additive migrations only.** Never auto-migrate the live DB from a passive path.

---

## 2. Technology and repository layout

| Item | Value |
|---|---|
| Runtime | Node.js 20+ (ESM, `"type": "module"`) |
| Language | TypeScript, `strict`, target ES2022, `module`/`moduleResolution` = `NodeNext` |
| DB driver | `better-sqlite3` |
| ORM / migrations | `drizzle-orm` (sqlite-core, better-sqlite3 driver, migrator) + `drizzle-kit` |
| CLI | `commander` |
| MCP | `@modelcontextprotocol/sdk` (`McpServer`, `StdioServerTransport`) |
| Validation | `zod` (MCP input schemas) |
| Embeddings | `fastembed` (model `BGESmallENV15`, published as `bge-small-en-v1.5`) |
| IDs | `nanoid` (worker run ids) |
| Tests | `vitest` |
| Dev runner | `tsx` |
| Host tools used by hooks | `jq`, `sqlite3` |

`package.json` essentials:

```json
{
  "name": "central-brain",
  "version": "0.1.0",
  "license": "MIT",
  "type": "module",
  "bin": { "brain": "bin/brain.js", "brain-claude": "bin/brain-claude" },
  "scripts": {
    "brain": "tsx src/cli/index.ts",
    "mcp": "tsx src/mcp/server.ts",
    "build": "tsc",
    "test": "vitest run",
    "db:generate": "drizzle-kit generate"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.30.0", "better-sqlite3": "^13.0.3", "commander": "^15.0.0",
    "drizzle-orm": "^0.45.2", "fastembed": "^3.0.0", "nanoid": "^6.0.1", "zod": "^4.5.4"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^9.6.0", "@types/node": "^26.4.0", "drizzle-kit": "^0.31.10",
    "tsx": "^4.23.13", "typescript": "^7.0.2", "vitest": "^4.1.11"
  }
}
```

`tsconfig.json`:

```json
{ "compilerOptions": { "target": "ES2022", "module": "NodeNext", "moduleResolution": "NodeNext",
  "outDir": "dist", "rootDir": "src", "strict": true, "skipLibCheck": true,
  "declaration": false, "sourceMap": false }, "include": ["src"] }
```

`drizzle.config.ts`: `defineConfig({ dialect: 'sqlite', schema: './src/db/schema.ts', out: './drizzle' })`.

`vitest.config.ts`: exclude `configDefaults.exclude` plus `'.claude/**'` (worktrees of other branches live there).

`.gitignore`: `node_modules/ dist/ *.db *.db-wal *.db-shm .env .superpowers/`.

Repository layout:

```
bin/brain.js                 # `import('../dist/cli/index.js')`
bin/brain-claude             # launches claude with the Brain-recommended model
hooks/session-start.sh       # SessionStart
hooks/user-prompt.sh         # UserPromptSubmit
hooks/stop.sh                # Stop + PreCompact
drizzle/0000..0008_*.sql     # migrations (+ drizzle/meta/_journal.json, snapshots)
scripts/check-migration-on-copy.ts
src/ids.ts
src/db/{schema,connection,backup}.ts
src/services/*.ts            # one module per concern (see §10)
src/cli/index.ts             # commander CLI
src/mcp/server.ts            # MCP stdio server
src/workers/{manager,agent,protocol,codex}.ts
src/web/{server,api,config,change-feed,notifier,agent}.ts
web/{index.html,app.js,markdown.js,styles.css}   # static front end, no build step
tests/*.test.ts
ARCHITECTURE.md  CLAUDE.md  README.md  LICENSE (MIT)  .github/CODEOWNERS
```

Repository policy: `main` is protected. Every change goes through a PR that needs code-owner approval. Keep `npm test` and `npx tsc --noEmit` green.

---

## 3. Build order

Build in this order. Each step is testable before the next.

1. **DB layer** (§4, §5, §6): schema, connection, migrations, backup.
2. **IDs** (§7).
3. **Core services**: goals, requirements, questions, work units, decisions/observations/approvals, knowledge/learnings, projects/repos, activity (staleness).
4. **Contract rules + converge** (§9).
5. **Failures, verification, resume, principles**.
6. **Search**: FTS (§11.1), then embedder, embedding store, hybrid search.
7. **Intake report** (§10.6) and **context** (§12).
8. **CLI** (§13), then **MCP server** (§14).
9. **Hooks + global wiring** (§21). From here on, Brain is usable from Claude Code.
10. **Scanner**, **claude-mem import**, **model routing**.
11. **Goal ↔ project linking** (cwd link, inference).
12. **Web UI**: server + API + change feed (§15), front end (§19).
13. **Workers** (§16), **notifier** (§17), **launchd agent** (§18).

---

## 4. Database layer

### 4.1 Connection (`src/db/connection.ts`)

- `resolveDbPath()` = `process.env.BRAIN_DB ?? ~/.central-brain/brain.db`.
- `packageRoot()` = two folders up from the compiled file (works from `src/db` and `dist/db`). The migrations folder is `<packageRoot>/drizzle`.
- `openDb(path)`: create the parent folder (unless `:memory:`), open `better-sqlite3`, then set pragmas `journal_mode = WAL`, `busy_timeout = 5000`, `foreign_keys = ON`. Wrap with `drizzle(sqlite, { schema })`. The type `BrainDb` is the drizzle DB plus `$client` (raw better-sqlite3 handle).
- `appliedMigrations(db)`: `SELECT count(*) FROM __drizzle_migrations`. Return 0 only when the error says `no such table`; rethrow every other error (a passive path must never migrate an existing DB without a snapshot).
- **Pending migrations are counted by hash, not by row count.** Read `drizzle/meta/_journal.json`; for each entry, read `<tag>.sql`, compute `sha256(sql)`. A migration is pending when its hash is not in `__drizzle_migrations.hash`. This stops an applied migration from another branch from masking one of ours.
- `SCHEMA_NOTICE` = ``'Brain schema update pending — run `brain migrate`'``.
- `snapshotDir(db)` = `<dirname(db file)>/backups`.
- `migrateDb(db)`:
  1. If `applied > 0` and `pending > 0` and not `:memory:` → `backupDb(db, snapshotDir(db))` first.
  2. Run drizzle `migrate(db, { migrationsFolder })`.
  3. **Gap fix:** drizzle skips any migration whose journal `when` is older than the newest applied row. A branch migration merged with an older timestamp would never apply. Before `migrate`, on a database that has migrations, find the unapplied ones (by hash) that are not newer than that row. A later migration can need their tables. In one transaction, run each one's SQL split on `--> statement-breakpoint`, then insert `(hash, created_at = when)` into `__drizzle_migrations`.

### 4.2 Backup (`src/db/backup.ts`)

`backupDb(db, destDir = ~/.central-brain/backups)`: create the folder, then run `VACUUM INTO '<destDir>/brain-<ISO timestamp with : and . replaced by ->.db'`. Keep the newest 10 `brain-*.db` files (sort by name, descending) and delete the rest. Return the path.

### 4.2a Fixed paths under `~/.central-brain`

Only the database path has an environment override (`BRAIN_DB`). Every other file has a fixed path under `~/.central-brain`. Each function takes its path as a parameter, and that parameter defaults to the fixed path. Tests pass a temporary path. The CLI and `brain ui` always use the defaults.

| File | Default path | Function and parameter that override it |
|---|---|---|
| Database | `~/.central-brain/brain.db` | `resolveDbPath()` reads `BRAIN_DB` |
| Migration snapshots | `<folder of the DB file>/backups` | `snapshotDir(db)`; follows `BRAIN_DB` |
| Manual backups (`brain backup`) | `~/.central-brain/backups` | `backupDb(db, destDir)`. The CLI passes no `destDir`, so `brain backup` writes here even when `BRAIN_DB` is set. |
| Embedding model cache | `~/.central-brain/models` | `createFastEmbedder(cacheDir)` |
| Model map (`modelMap`) | `~/.central-brain/config.json` | `modelMap(configPath)` |
| Worker limit (`maxWorkers`) | `~/.central-brain/config.json` | `readMaxWorkers(configPath)`, or `new WorkerManager(db, { maxWorkers })` |
| Default worker (`defaultAgent`) | `~/.central-brain/config.json` | `readDefaultAgent(configPath)` |
| ntfy config | `~/.central-brain/ntfy.json` (`NTFY_CONFIG_PATH`) | `loadNtfyConfig(file)` |
| UI agent log | `~/.central-brain/logs/ui.log` | `defaultAgentPaths(packageRoot).log` |

Effect: a second copy (a test run or a rebuild) with its own `BRAIN_DB` still reads the live `config.json` and `ntfy.json`, and shares the model cache. To isolate a copy fully, set `HOME` to a temporary folder as well.

### 4.3 When migrations run

| Caller | Behaviour |
|---|---|
| `brain migrate` | Snapshot (if needed), then apply. Prints `{ applied, pending }`. |
| Any other explicit CLI command | `db()` runs `migrateDb` (with snapshot). |
| `brain context get` (SessionStart hook, passive) | Migrates only a brand-new DB (`applied === 0`). Otherwise, if migrations are pending, returns `{ schemaPending: true, notice: SCHEMA_NOTICE }` and does not query. |
| MCP server start | Migrates only a brand-new DB. If migrations are pending, prints `SCHEMA_NOTICE` to stderr. Each tool error message gets `SCHEMA_NOTICE` appended while migrations are pending. |

`scripts/check-migration-on-copy.ts` copies the live DB, migrates the copy, and confirms that every goal row is unchanged.

### 4.4 Migration files

Generate the schema migrations with `npm run db:generate` after editing `schema.ts`. Hand-write the FTS migrations (§6). The current set:

| File | Content |
|---|---|
| `0000_bitter_switch.sql` | The 19 initial tables (goals … work_units) |
| `0001_fts.sql` | Hand-written FTS5 tables + triggers for knowledge, learnings, decisions, failures, goals |
| `0002_funny_jack_power.sql` | `embeddings` + its unique index, and later column additions |
| `0003_observations_fts.sql` | Hand-written FTS5 for observations |
| `0004`–`0006` | Additive changes that bring the schema to §5: question fields, rules-v1 columns and tables (verify method, coverage, verdict, principle acks, work↔requirement links, `rules_version`), and web-UI tables and columns (worker runs/events, approval run fields, `goal_projects`) |
| `0007_learning_status.sql` | `learnings.status`, so a learning can be retired without deletion |
| `0008_goal_agent.sql` | `goals.created_by`, `goals.worker_agent`, `worker_runs.agent` |

A from-scratch rebuild may collapse these into fewer files. It must end with exactly the schema in §5 and §6.

---

## 5. Data model (every table)

Conventions: all timestamps are ISO-8601 UTC strings (`new Date().toISOString()`). Booleans are integers 0/1. "PK" = primary key, "AI" = autoincrement integer.

### 5.1 `goals`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | text PK | no | | `GOAL-YYYY-NNNN` |
| title | text | no | | |
| objective | text | no | | |
| status | text | no | `'DRAFT'` | see §8 |
| autonomy_level | text | no | `'full'` | |
| clarification_status | text | no | `'pending'` | `pending` / `complete` |
| risk_level | text | yes | | `LOW` `MEDIUM` `HIGH` `IRREVERSIBLE` |
| complexity | text | yes | | `trivial` `low` `medium` `high` `critical` |
| contract_snapshot | text | yes | | JSON written at lock |
| created_at, updated_at | text | no | | |
| locked_at, started_at, completed_at | text | yes | | |
| rules_version | integer | no | 0 | 1 for goals locked under the current rules |
| completion_mode | text | yes | | `normal` / `forced` |
| converge_snapshot | text | yes | | JSON converge report at completion |
| created_by | text | yes | | `claude` / `codex`; null = unknown |
| worker_agent | text | yes | | the user's choice of worker; null = no choice |

### 5.2 `goal_requirements`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | integer PK AI | | | |
| goal_id | text → goals.id | no | | |
| requirement_type | text | no | | `objective` `constraint` `success_criterion` `exclusion` `assumption` `scope` `permission` |
| description | text | no | | |
| priority | text | no | `'required'` | `required` / `optional` |
| status | text | no | `'PENDING'` | `PENDING` `PASSED` `FAILED` `NOT_APPLICABLE` |
| status_reason | text | yes | | required for `NOT_APPLICABLE` |
| verify_method | text | yes | | `test` `command` `api` `inspection` `manual` |
| coverage | text | yes | | `behaviour` `data` `failure_modes` `edge_cases` `non_functional` `integration` `completion` |

### 5.3 `goal_questions`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | integer PK AI | | | |
| goal_id | text → goals.id | no | | |
| question | text | no | | |
| answer | text | yes | | |
| status | text | no | `'pending'` | `pending` `answered` `dismissed` |
| created_at | text | no | | |
| answered_at | text | yes | | |
| materiality | text | no | `'material'` | `material` / `detail` |
| source | text | no | `'session'` | `brain` / `session` |
| check_key | text | yes | | e.g. `missing:scope`, `review:behaviour`, `review:coverage` |
| requirement_id | integer | yes | | requirement created from the answer (`--as`) |
| status_reason | text | yes | | dismissal reason |
| recommended | text | yes | | recommended answer |

Unique index `goal_questions_goal_check` on `(goal_id, check_key)`.

### 5.4 `decisions`

`id` PK AI · `goal_id` text · `scope_type` text · `scope_id` text · `decision` text NOT NULL · `reason` text · `alternatives` text · `risk_level` text · `reversible` integer NOT NULL default 1 · `executor` text · `created_at` text NOT NULL.

### 5.5 `approvals`

`id` PK AI · `goal_id` → goals.id · `decision_id` → decisions.id · `action` text NOT NULL · `risk_level` text NOT NULL · `status` text NOT NULL default `'pending'` (`pending` `approved` `denied`) · `requested_at` text NOT NULL · `resolved_at` text · `run_id` text · `request_id` text · `tool_name` text · `request_json` text · `note` text.

Rows with `run_id` set are worker permission requests (§16). Rows without it are manual approval gates (`brain approval add`).

### 5.6 `work_units`

`id` text PK (`WU-YYYY-NNNN.k`) · `goal_id` → goals.id NOT NULL · `parent_id` text · `title` text NOT NULL · `description` · `work_type` · `complexity` · `status` text NOT NULL default `'PENDING'` · `priority` integer NOT NULL default 100 (lower runs first) · `attempt_count` integer NOT NULL default 0 · `created_at` NOT NULL · `started_at` · `completed_at`.

Valid statuses: `PENDING READY RUNNING VERIFYING COMPLETED FAILED BLOCKED SKIPPED`.

### 5.7 `work_unit_dependencies`

`work_unit_id` text NOT NULL · `depends_on` text NOT NULL · PK `(work_unit_id, depends_on)`.

### 5.8 `work_unit_requirements`

`work_unit_id` → work_units.id · `requirement_id` → goal_requirements.id · PK `(work_unit_id, requirement_id)`. Records which criteria a work unit "serves".

### 5.9 `projects`

`id` text PK (slug of name) · `name` text NOT NULL · `description` · `status` NOT NULL default `'active'` · `root_path` (stored as given; may start with `~`) · `created_at`, `updated_at` NOT NULL.

### 5.10 `repositories`

`id` text PK (slug) · `project_id` → projects.id · `name` NOT NULL · `path` · `remote_url` · `default_branch` · `language` · `framework` · `created_at` NOT NULL.

### 5.11 `entities`

`id` text PK · `entity_type` NOT NULL · `name` NOT NULL · `description` · `metadata` (JSON) · `created_at`, `updated_at` NOT NULL. Reserved for the world model (services, servers, domains …).

### 5.12 `relationships`

`id` PK AI · `source_id` NOT NULL · `relationship_type` NOT NULL · `target_id` NOT NULL · `metadata` · `created_at` NOT NULL. Edges between prefixed ids (e.g. `project:a depends_on project:b`).

### 5.13 `knowledge`

`id` PK AI · `scope_type` text NOT NULL (`GLOBAL PROJECT REPOSITORY SERVICE ENVIRONMENT MACHINE FILE MODULE GOAL`) · `scope_id` (prefixed id) · `category` (e.g. `language`, `framework`, `package-manager`, `preference`, `principle`) · `statement` NOT NULL · `confidence` real NOT NULL default 1.0 · `source_type` (e.g. `scan`) · `source_reference` · `status` NOT NULL default `'active'` (`active` `superseded` `invalid`) · `superseded_by` integer · `created_at` NOT NULL · `last_verified_at`.

A **principle** is a knowledge row with `category = 'principle'`, scope GLOBAL or PROJECT.

### 5.14 `learnings`

`id` PK AI · `scope_type` · `scope_id` · `trigger` · `learning` NOT NULL · `usefulness_score` real NOT NULL default 1 · `times_used` integer NOT NULL default 0 · `status` NOT NULL default `active` (`active` \| `retired`) · `created_at` NOT NULL · `last_used_at`.

### 5.15 `observations`

`id` PK AI · `goal_id` · `work_unit_id` · `scope_type` · `scope_id` · `observation` NOT NULL · `confidence` real NOT NULL default 1 · `source_ref` (e.g. `claude-mem:123`, for idempotent import) · `created_at` NOT NULL.

### 5.16 `failures`

`id` PK AI · `goal_id` · `work_unit_id` · `failure_type` · `error_message` · `context` · `resolved` integer NOT NULL default 0 · `created_at` NOT NULL · `resolved_at` · `resolution_note`.

### 5.17 `failure_solutions`

`id` PK AI · `failure_id` → failures.id NOT NULL · `solution` NOT NULL · `successful` integer · `verdict` (`verified` `partial` `failed`) · `reproduction` · `created_at` NOT NULL.

### 5.18 `executions`

`id` PK AI · `goal_id` · `work_unit_id` · `executor` · `action_type` · `command` · `result` · `exit_code` integer · `started_at` · `completed_at`. Reserved execution log.

### 5.19 `artifacts`

`id` PK AI · `goal_id` · `work_unit_id` · `artifact_type` · `path` · `entity_id` · `change_type` · `created_at` NOT NULL. Reserved record of changed artifacts.

### 5.20 `verification_runs`

`id` PK AI · `goal_id` · `work_unit_id` · `requirement_id` → goal_requirements.id · `verification_type` · `command` · `expected_result` · `actual_result` · `passed` integer · `verdict` text · `created_at` NOT NULL.

Legacy rows with `verdict = NULL` are read as `passed ? 'verified' : 'failed'`.

### 5.21 `embeddings`

`id` PK AI · `source_type` NOT NULL · `source_id` NOT NULL · `model` NOT NULL · `content_hash` NOT NULL (sha256 of the embedded text) · `vector` blob NOT NULL (Float32 little-endian bytes) · `created_at` NOT NULL. Unique index `embeddings_source_model` on `(source_type, source_id, model)`.

### 5.22 `goal_projects`

`goal_id` → goals.id · `project_id` → projects.id · PK `(goal_id, project_id)`. The **first link by rowid** is "the goal's project" in the UI. All links make PROJECT principles apply.

### 5.23 `goal_principle_acks`

`goal_id` → goals.id · `knowledge_id` → knowledge.id · `mode` NOT NULL (`honoured` / `exception`) · `note` NOT NULL · `decision_id` integer · `created_at` NOT NULL · PK `(goal_id, knowledge_id)`.

### 5.24 `worker_runs`

`id` text PK (`RUN-<nanoid(10)>`) · `goal_id` → goals.id NOT NULL · `session_id` (Claude session id or Codex thread id) · `agent` NOT NULL default `'claude'` (`claude` / `codex`) · `status` NOT NULL default `'queued'` · `cwd` NOT NULL · `pid` integer · `exit_reason` · `created_at` NOT NULL · `started_at` · `ended_at`.

Statuses: `queued starting working waiting_answers waiting_approval completed stopped failed`. Active = the first five.

### 5.25 `worker_events`

`id` PK AI · `run_id` → worker_runs.id NOT NULL · `ts` NOT NULL · `kind` NOT NULL (`system text tool error result user`) · `summary` NOT NULL (clipped to 300 chars) · `detail` (clipped to 4096 chars).

---

## 6. Full-text search migrations

Each searchable table has an external-content FTS5 table plus three triggers (after insert, after delete, after update). The pattern, shown for `knowledge`:

```sql
CREATE VIRTUAL TABLE knowledge_fts USING fts5(statement, category, content='knowledge', content_rowid='id');
--> statement-breakpoint
CREATE TRIGGER knowledge_ai AFTER INSERT ON knowledge BEGIN
  INSERT INTO knowledge_fts(rowid, statement, category) VALUES (new.id, new.statement, new.category);
END;
--> statement-breakpoint
CREATE TRIGGER knowledge_ad AFTER DELETE ON knowledge BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, statement, category) VALUES ('delete', old.id, old.statement, old.category);
END;
--> statement-breakpoint
CREATE TRIGGER knowledge_au AFTER UPDATE ON knowledge BEGIN
  INSERT INTO knowledge_fts(knowledge_fts, rowid, statement, category) VALUES ('delete', old.id, old.statement, old.category);
  INSERT INTO knowledge_fts(rowid, statement, category) VALUES (new.id, new.statement, new.category);
END;
```

Apply the same pattern to these tables:

| FTS table | Columns | content | content_rowid |
|---|---|---|---|
| `knowledge_fts` | `statement, category` | `knowledge` | `id` |
| `learnings_fts` | `learning, "trigger"` (quote `trigger`) | `learnings` | `id` |
| `decisions_fts` | `decision, reason` | `decisions` | `id` |
| `failures_fts` | `error_message, context` | `failures` | `id` |
| `goals_fts` | `title, objective` | `goals` | `rowid` (goal ids are text) |
| `observations_fts` | `observation` | `observations` | `id` |

---

## 7. Identifiers

Implement these in `src/ids.ts`:

- `nextGoalId(db, now)`: `GOAL-<UTC year>-<NNNN>`. NNNN = 1 + max numeric suffix of existing ids for that year, padded to 4 digits.
- `workUnitIdFor(db, goalId)`: base = goal id with `GOAL` replaced by `WU`. Id = `<base>.<k>`, where k = 1 + max existing suffix.
- Prefixed ids (scope references): `<type>:<id>` with type in `project | repo | goal | entity | wu`. `parsePrefixedId` throws `Invalid prefixed id "<s>". Expected <project|repo|goal|entity|wu>:<id>` on bad input. Every service that takes a `scopeId` validates it with this.
- `slugify(name)` = lowercase, replace each run of non `[a-z0-9]` characters with `-`, then trim `-` at both ends. Project and repo ids are slugs.

---

## 8. Goal lifecycle and status machine

```
create → intake → (answer questions, add requirements) → lock → work units (--serves) → start
       → work → verify each criterion → converge → complete
```

| Status | Meaning |
|---|---|
| `DRAFT` | Created; contract editable. |
| `LOCKED` | Contract frozen (`locked_at` set). |
| `PLANNING`, `VERIFYING` | Optional active states. |
| `EXECUTING` | Started. |
| `BLOCKED` | Needs the user (`goal block <id> <reason>` writes an observation `Goal blocked: <reason>`). |
| `COMPLETED` `FAILED` `CANCELLED` | Terminal. |

Sets used in code:

- `ACTIVE_STATUSES = LOCKED PLANNING EXECUTING VERIFYING BLOCKED` (used by "current goal" and the prompt hook).
- `OPEN` (for staleness) = `DRAFT` plus the active set.
- `TERMINAL = COMPLETED FAILED CANCELLED`.

**Staleness.** `staleDays()` = `BRAIN_STALE_DAYS` if it is a positive number, else 7. A goal is stale when it is OPEN and `now - updated_at > staleDays`. `currentGoal()` = the most recently updated ACTIVE goal that is not stale. **Every goal-scoped write calls `touchGoal(goalId)`**, which sets `updated_at = now`. This keeps live goals from looking abandoned.

**Cancel** needs a non-empty reason. It writes an observation `Goal cancelled: <reason>` and sets `CANCELLED`.

**Block and unblock.** `blockGoal(id, reason)` refuses a terminal goal. It writes the observation `Goal blocked: <reason>` and sets `BLOCKED`. It does not change `locked_at`. There is no unblock command. A goal leaves `BLOCKED` through the normal commands, because they check `locked_at` and terminal status, not `BLOCKED`:

- Locked goal (`locked_at` set): `goal start` sets `EXECUTING`. The `uncovered` check still applies, and `started_at` keeps its first value.
- Unlocked goal (blocked while `DRAFT`): `goal lock` sets `LOCKED` with the normal lock checks. The contract stays editable while the goal is blocked and unlocked.
- Any non-terminal goal: `goal cancel`, or `goal complete` with the normal completion rules (a never-locked goal needs `--force --reason`).

`goal resume` on a blocked goal gives the next action "Resolve the blocker (see latest observation), then restart".

---

## 9. Contract rules (the gates)

All gate rules are pure functions in `src/services/contract-rules.ts`. They take plain rows and do no DB access and no LLM calls.

### 9.1 Constants

```ts
VERIFY_METHODS = ['test','command','api','inspection','manual']
VERDICTS = ['verified','partial','failed']
COVERAGE_CATEGORIES = ['behaviour','data','failure_modes','edge_cases','non_functional','integration','completion']
MAX_SESSION_QUESTIONS = 5
Severity = CRITICAL | HIGH | MEDIUM | LOW   (sort order 0..3)
Finding = { id: `${kind}:${ref}`, severity, kind, ref, message }
```

A **required criterion** = `requirement_type = 'success_criterion'` and `priority = 'required'`.

### 9.2 Atomicity (`isAtomic(text)`)

A criterion is NOT atomic when any of these is true:

- It has 2 or more enumeration markers. Regex: `/(?:^|\s)\(?(?:\d{1,2}|[a-h])(?:\)|\.\s)/g`. It matches `(1)`, `1.␠`, `1)`, `a)`, `(a)`. It does not match `1.5s` or `v2.1`.
- It has 2 or more `;`.
- It has a list line: `/\n\s*[-*]\s+/`.

### 9.3 Finding producers

| Function | Finding (severity, kind) | When |
|---|---|---|
| `lockFindings(reqs)` | CRITICAL `non_atomic` | required criterion fails `isAtomic` |
| | CRITICAL `no_verify_method` | required criterion has no `verify_method` |
| `principleFindings(principles, acks, 'lock')` | CRITICAL `unacknowledged_principle` | applicable principle has no ack |
| `principleFindings(..., 'converge')` | LOW `principle_exception` | ack mode = `exception` |
| `coverageFindings(reqs, units, links)` | CRITICAL `uncovered` | required criterion (not `NOT_APPLICABLE`) that no work unit serves |
| | MEDIUM `unrequested` | work unit that serves no criterion |
| `evidenceFindings(reqs, runs, units, openFailures)` | LOW `review` | each `constraint`/`exclusion` ("Confirm still honoured") |
| | MEDIUM `missing_optional` | optional criterion whose latest verdict ≠ verified |
| | CRITICAL `missing` | required criterion with no run that has a verdict |
| | CRITICAL `contradicts` | latest verdict = `failed` |
| | HIGH `partial` | latest verdict = `partial` |
| | HIGH `stale_evidence` | latest run `created_at` < the latest `completed_at` of any work unit |
| | HIGH `unfinished_work` | work unit not `COMPLETED`/`SKIPPED` |
| | CRITICAL `open_failure` | unresolved failure on the goal |

"Latest run" = runs for the requirement that have a verdict, sorted by `created_at`, then by `id`; take the last. Requirements with status `NOT_APPLICABLE` are skipped.

- `uncoveredCategories(reqs)` = coverage categories that no requirement is tagged with.
- `sortFindings` sorts by severity, then by id. `isConverged` = no CRITICAL and no HIGH.

### 9.4 Contract gaps (`goals.ts`)

`contractGaps(goal)` returns one entry per missing item:

- `objective`: the objective is empty.
- `success_criterion`: there is no required criterion.
- `scope`: there is no `scope` requirement.
- `risk_level`: the risk level is not set.

**Open material questions** = questions with `pending` + `material`, minus:

- brain `missing:<field>` questions whose field is now filled;
- the brain `review:coverage` question once every coverage category is covered.

`checkContract` = `{ ready: no gaps && no open material questions, gaps, openQuestions }`.

### 9.5 Lock (`lockGoal(id, {force, reason})`)

- Refuse if already locked (`GoalLockedError`) or terminal. `force` needs a non-empty reason.
- Not ready, or `lockFindings`/`principleFindings('lock')` non-empty, and no `force` → throw listing gaps, questions and findings.
- In one transaction:
  1. Auto-answer filled gap questions: `filled via contract` (or `covered via contract` for `review:coverage`).
  2. If forced while not ready, record a decision `Force-locked <id> with an incomplete contract`, reason `<reason> | unresolved: …`, risk MEDIUM.
  3. Write `contract_snapshot` JSON = `{ objective, riskLevel, autonomyLevel, requirements:[{type,description,priority}], answeredQuestions:[{question,answer}] }`.
  4. Set `status=LOCKED`, `locked_at`, `clarification_status`, and **`rules_version = 1`**.

After lock, the following are frozen and editing them throws `GoalLockedError`: requirements, risk/autonomy fields, and questions (add, answer and dismiss).

### 9.6 Start (`startGoal`)

Refuse if terminal or not locked. For `rules_version >= 1`, refuse with `ContractIncompleteError` (`Cannot start <id>; plan does not cover contract: …`) while any `uncovered` finding exists. Otherwise set `EXECUTING` and keep the first `started_at`.

### 9.7 Converge (`convergeGoal`, read-only)

Findings = `evidenceFindings` + `coverageFindings` (keep `unrequested` always, keep `uncovered` only when `rules_version >= 1`) + `principleFindings('converge')`, all sorted.

Return `{ goalId, rulesVersion, converged, findings, criteria:[{id, description, verifyMethod, verdict, evidenceAt}], nextAction }`. `nextAction` = `Converged — complete the goal`, or `fix <SEVERITY> <id> — <message>` for the top finding.

### 9.8 Complete (`completeGoal`)

- `force` needs a reason. A forced completion records the decision `Force-completed <id>` (reason plus open finding ids), then sets `COMPLETED` with `completion_mode='forced'`.
- A goal that was never locked → `IncompleteCriteriaError` ("lock its contract first, or force with a reason").
- `rules_version >= 1`: refuse while any CRITICAL/HIGH finding remains (`Cannot complete <id>; not converged: …`).
- `rules_version 0` (legacy): refuse while any required criterion is not `PASSED`/`NOT_APPLICABLE`.
- Success: `COMPLETED`, `completion_mode='normal'`, store the converge report as `converge_snapshot`.

### 9.9 Verification (`recordVerification`)

- Needs `verdict` or legacy `passed`. `verdict = input.verdict ?? (passed ? 'verified' : 'failed')`.
- If `requirementId` is given: the requirement must exist and must belong to `goalId` if one is given. For `rules_version >= 1` and verdict `verified`:
  - `actualResult` must be non-empty. Error: "completion claims are not evidence".
  - `verificationType` must equal the criterion's `verify_method`.
- Insert the run (`passed = verdict==='verified' ? 1 : 0`). Set the requirement status: verified → `PASSED`, failed → `FAILED`, partial → `PENDING`.

### 9.10 Failures

- `addFailure` inserts a row.
- `addSolution(failureId, {solution, verdict|successful, reproduction})` works like this:
  - If the verdict is `verified` and there is no reproduction, store `partial` with the note "Not resolved: re-run the original reproduction…".
  - The failure resolves only for verdict `verified` plus a non-empty `reproduction`.
  - Legacy `successful:true` without a reproduction is stored as `partial`.
- `resolveFailure(id, reason)` needs a reason. It sets `resolved=1`, `resolution_note`, and writes an observation `Failure #<id> resolved: <reason>`.

### 9.11 Principles

- `principleRows(goal)` = active knowledge with `category='principle'` that is either GLOBAL or PROJECT-scoped with `scope_id = 'project:<id>'` for a project linked to the goal.
- `linkGoalProject` inserts into `goal_projects` (on conflict, do nothing).
- `ackPrinciple({goalId, knowledgeId, mode, note})`:
  - The goal must be unlocked. The principle must apply to the goal. The note must be non-empty.
  - Mode `exception` records a decision `Principle exception: <statement>` (MEDIUM). An existing exception ack reuses its decision id.
  - It upserts on `(goal_id, knowledge_id)`.

### 9.12 Questions

- `addQuestion`: the goal must be editable and the text non-empty.
  - Session-sourced material questions are capped at **5 per goal**. Answered and dismissed questions count toward the cap. The error tells the session to "prioritise by impact x uncertainty and record the rest as assumptions".
- `answerQuestion(id, answer, {as, verifyMethod, coverage})`:
  - The question must be pending and the answer non-empty.
  - `as` ∈ `constraint exclusion assumption scope permission success_criterion`. `verifyMethod`/`coverage` are allowed only with `as`.
  - In one transaction: optionally add a requirement from the answer, mark the question answered (link `requirement_id`), touch the goal, and refresh `clarification_status`.
- `dismissQuestion(id, reason)` needs a reason.
- `upsertBrainQuestion(goal, checkKey, text)` is idempotent per `(goal, check_key)`.

---

## 10. Services (one per concern)

`src/services/`:

| Module | Responsibility |
|---|---|
| `activity.ts` | `touchGoal`, `staleDays`, `isStale` |
| `goals.ts` | create/get/list/current/stale, set fields, requirements, contract check, lock/start/block/complete/cancel |
| `questions.ts` | add/answer/dismiss/list, brain upsert, clarification status |
| `work.ts` | work units, dependencies, serves-links, `readyWorkUnits` |
| `decisions.ts` | decisions, observations, approvals (`addApproval`, `resolveApproval`) |
| `knowledge.ts` | knowledge add/get/verify/invalidate/supersede/list; learnings add/useful/retire/restore/list (active only by default) |
| `scope.ts` | `isGlobalScope`, `scopeKey`: scope comparison that accepts mixed case and missing types |
| `audit.ts` | `auditMemory`: read-only report (§12.1) |
| `projects.ts` | projects and repos |
| `scanner.ts` | workspace discovery and registration |
| `goal-project.ts` | goal's project, cwd link, one-time inference |
| `principles.ts`, `principle-rows.ts` | principle applicability and acks |
| `contract-rules.ts` | pure gate rules (§9) |
| `converge.ts` | converge report |
| `verification.ts` | verification runs, goal verification state |
| `failures.ts` | failures and solutions |
| `resume.ts` | resume state + next action |
| `intake.ts` | intake report |
| `context.ts` | budgeted session context |
| `search.ts`, `hybrid-search.ts`, `embedder.ts`, `embedding-store.ts` | search (§11) |
| `model.ts` | model routing |
| `import-claude-mem.ts` | one-time claude-mem import |
| `workers.ts` | worker run/event store, permission approvals |

### 10.1 Work units

- `createWorkUnit({goalId, title, …, dependsOn[], serves[]})` checks that every `serves` id is a requirement of this goal. It inserts the unit, its dependencies and its serves-links.
- `updateWorkUnit` validates the status:
  - `RUNNING` sets `started_at` (first time only) and adds 1 to `attempt_count`.
  - `COMPLETED` sets `completed_at`.
- `readyWorkUnits(goal)` returns the `PENDING`/`READY` units, ordered by priority ascending, whose dependencies are all `COMPLETED`/`SKIPPED`.

### 10.2 Knowledge

- `supersedeKnowledge(oldId, {statement,…})` works only on active rows. It adds a new row with the same scope and category, then sets the old row to `status='superseded', superseded_by=<new id>`.
- `verifyKnowledge` sets `last_verified_at`. `invalidateKnowledge` sets `status='invalid'`.
- `markLearningUseful` adds 1 to `times_used` and sets `last_used_at`.

### 10.3 Approvals

- `addApproval({action, riskLevel='IRREVERSIBLE', goalId?, decisionId?})` inserts a pending approval.
- `resolveApproval(id, 'approved'|'denied')` sets the status and `resolved_at`.

### 10.4 Scanner (`scanProjects(db, rootDir)`)

- Markers: `.git package.json pyproject.toml requirements.txt go.mod Cargo.toml docker-compose.yml Dockerfile`.
- Skip `node_modules dist build .venv venv __pycache__` and folders that start with a dot.
- Each child folder with a marker is a project. A folder without markers is a sub-workspace: descend exactly one level more and name those projects `<parent>/<child>`.
- Detection:
  - `package.json` → `typescript` if `tsconfig.json` exists, else `javascript`.
  - Framework = the first dependency found in `next @nestjs/core react vue express fastify commander` (`@nestjs/core` → `nestjs`).
  - Package manager from the lockfile (pnpm, yarn or npm).
  - Python (`pyproject.toml`/`requirements.txt`), Go, Rust.
- Registration:
  - id = slug(name). The same slug twice in one run → collision, skip.
  - An existing project with a different name → collision.
  - An existing project with the same name → update `root_path` (counts as `updated`). A new project → add it (counts as `registered`).
  - If the folder has `.git` and no repo row exists yet, add a repo row.
- Seed facts: PROJECT-scoped knowledge with `source_type='scan'` and categories `language`/`framework`/`package-manager`. The text is e.g. `Language: typescript`.
  - Same text → verify it. Different text → supersede it. Missing → add it.
- Result: `{ registered, updated, projects, collisions, errors, missing }`. `missing` lists projects under `rootDir` whose `root_path` no longer exists. They are reported, not pruned.

### 10.5 Goal ↔ project (`goal-project.ts`)

- `goalProject(goal)` = the first `goal_projects` row by rowid, joined to the project.
- `setGoalProject(goal, project|null)` replaces all of the goal's links in one transaction.
- `resolveRoot(root)` expands a leading `~`. `projectForPath(path)` = the registered project whose root is the longest prefix of the path on a segment boundary.
- `linkGoalToCwd(goal, {cwd, project})`: an explicit project wins, else the project of `cwd`. Goal creation through the CLI and MCP calls this with `process.cwd()`. The MCP server runs in the Claude session's folder.
- `inferGoalProjects({dryRun})` is a one-time link for goals with no project. It never overwrites an existing link. It tries these signals in order:
  1. Project folders named in the title, objective or requirements, in absolute or `~/` form, on a path boundary. A nested root beats its ancestor. Two unrelated roots tie, which gives no link.
  2. Project-scoped observations/decisions written for the goal (unique top count).
  3. The `cwd` of the goal's first worker run.
  4. A project name in the **title** only: a whole-word match of the basename of the name or of the id, 4+ chars. `-`, `_` and space are treated as the same. The top count must be unique.
- Result: `{ linked:[{goalId, projectId, reason}], unassigned:[] }`.

### 10.6 Intake report (`buildIntakeReport(db, embedder, goalId)`)

1. If the goal is editable (unlocked, not terminal):
   - Upsert a brain question for each contract gap. The texts:
     - `objective`: "What outcome must be true when the goal is done?"
     - `success_criterion`: "How will we verify the goal is complete (required success criteria)?"
     - `scope`: "What is in scope, and which systems may change?"
     - `risk_level`: "What is the risk level (LOW, MEDIUM, HIGH, IRREVERSIBLE)?"
   - Always upsert `review:behaviour`: "Which user-visible behaviour choices does this change involve (thresholds, defaults, limits, data or history that disappears or changes, side effects on existing users)? Put each to the user and record their decision here; answer "none" only if nothing a user would notice changes."
   - If coverage categories are uncovered, upsert `review:coverage`: "Which of these areas does the contract still need to address: <list>? Add a contract line tagged with the category (requirement add --coverage <cat>) or answer "n/a: <category> — <reason>" for each."
2. Related context: hybrid search on `title + objective`, up to 5 hits per type for `decision failure learning knowledge goal observation`, excluding the goal itself. If the embedder fails, fall back to FTS and set `semanticUnavailable`.
3. Duplicate requirements:
   - Exact duplicates after normalising: lowercase, collapse whitespace, strip trailing `.!?;:,`.
   - Semantic duplicates: cosine ≥ **0.9**.
4. Review items:
   - `overlapping_goal`: semantic similarity to other goals' stored vectors, above the embedder floor.
   - `related_decision`.
   - `user_preference`: knowledge with category `preference`, or text that starts with `User preference`.
   - `no_project_link`.
5. `principles` with their ack state. `uncoveredCategories`. `lockBlockers` = the same v1 lock findings that `lockGoal` refuses on (empty once locked).
6. `ready` = `checkContract.ready && lockBlockers empty`.
7. `nextAction` is the first rule that matches:
   1. `answer N material question(s) — ask them in one batch`
   2. `fill: <gaps>`
   3. `resolve N duplicate requirement pair(s)`
   4. resolve the lock blockers
   5. `ready to lock`

### 10.7 Resume (`resumeGoal`)

It touches the goal and returns the goal, the requirements, completed/pending/ready work, decisions, unresolved failures, the verification state, the converge report and `nextAction`. `nextAction` by status:

| Status | nextAction |
|---|---|
| `DRAFT` | If ready: "lock the goal contract". Else: "Run goal intake to find contract gaps". |
| `LOCKED` | "Start the goal". |
| `BLOCKED` | "Resolve the blocker (see latest observation), then restart". |
| Terminal | "nothing to resume". |
| Any other | Work on the first ready unit. Else, for v1 goals, follow converge ("Converged — complete the goal" or its `nextAction`). Else the legacy rules. |

### 10.8 Model routing (`model.ts`)

- Default map: `trivial→haiku, low→sonnet, medium→sonnet, high→opus, critical→fable`. `~/.central-brain/config.json` `modelMap` overrides it.
- An explicit complexity wins. Else use the goal's complexity (default `medium`). Risk `HIGH`/`IRREVERSIBLE` raises the complexity to at least `high`.
- Returns `{ model, complexity, source: explicit|goal|default }`.
- `bin/brain-claude` launches `claude --model <model>` (fallback `sonnet`).

### 10.9 claude-mem import

- Reads `~/.claude-mem/claude-mem.db` (read-only). Uses the `narrative` column when it exists.
- Each source row becomes an observation:
  - text = `title: narrative||text`, clipped to 2000 chars;
  - `source_ref = 'claude-mem:<id>'` (rows already imported are skipped);
  - `confidence = 0.6`;
  - `created_at` from `created_at_epoch`, else from `created_at`.
- Project resolution: an exact id slug match, else the unique slug of the last `/` segment of a project's name or `root_path` basename. A match gives PROJECT scope; no match gives GLOBAL.
- Everything runs in one transaction. Returns `{ imported, skipped, projectScoped }`.

---

## 11. Search: FTS, embeddings and hybrid

### 11.1 FTS (`search.ts`)

- `ftsQuery(raw)`: split on whitespace. Wrap each token as `"tok"*`, with inner `"` doubled. Join with spaces (implicit AND with prefix match).
- One SQL per type selects `{type, id (as text), text, score = bm25(<fts>), scopeType, scopeId}`:

| type | text | filter |
|---|---|---|
| knowledge | statement | `status = 'active'` only |
| learning | learning | `status = 'active'` only |
| decision | decision | |
| failure | error_message | scope = NULL |
| goal | title | scope = `GOAL`, `goal:<id>` |
| observation | observation | |

- Merge the types, sort ascending by score (bm25: lower is better), then cut to the limit (default 20).

### 11.2 Embedder (`embedder.ts`)

- `interface Embedder { model; minSimilarity?; embed(texts) → Float32Array[] }`.
- `createFastEmbedder(cacheDir = ~/.central-brain/models)`:
  - lazy-loads `fastembed` `FlagEmbedding.init({ model: BGESmallENV15, cacheDir })`;
  - `model = 'bge-small-en-v1.5'`, `minSimilarity = 0.64`;
  - embeds in batches of 32.
- **Lazy everywhere**: the CLI and MCP create the embedder only for commands that search, reindex or run intake. The SessionStart hook path never loads ONNX.
- Helpers:
  - `toBlob`/`fromBlob`: convert between a Float32Array and a Buffer.
  - `cosine(a, b)`.
  - `fakeEmbedder(dims=32)` (tests): a hashed bag of words.

### 11.3 Embedding store

- `gatherEmbeddable(db)` collects text for:
  - knowledge (active): statement;
  - learnings: learning;
  - decisions: decision + reason;
  - failures: error + context;
  - goals: `title: objective`;
  - observations: observation.
- `reindexEmbeddings(db, embedder, {chunkSize=256, onProgress})`:
  - Skip rows whose stored `content_hash` (sha256 of the text) for this model matches.
  - Embed the rest in chunks. Upsert on `(source_type, source_id, model)`.
  - Return `{ embedded, skipped }`.
- Run `brain embed reindex` after bulk imports or scans.

### 11.4 Hybrid (`hybridSearch(db, embedder, query, {types, limit=20, minSimilarity})`)

1. Get FTS results (limit × 2).
2. Embed the query. Compute the cosine against every stored vector of this model, filtered by type. Keep `sim > 0` and `sim >= floor`, where the floor is `minSimilarity ?? embedder.minSimilarity ?? 0`. Sort, and keep the top limit × 2.
3. **Reciprocal Rank Fusion** with `K = 60`: each list adds `1/(K + rank + 1)` to the key `type:id`.
4. Sort by fused score, descending. Fill in text for semantic-only hits from `gatherEmbeddable`. Output `score = -fused`, which keeps the "lower is better" convention. Cut to the limit.

---

## 12. Context for sessions

`getContext(db, {goalId?, budget=30, cwd?})` is the payload the SessionStart hook injects:

- If migrations are pending, return `{ schemaPending: true, notice }`.
- `goal` = the given goal, else `currentGoal`.
- `requirements` and open work units (not completed or skipped) of that goal.
- Four capped categories, split by budget:
  - decisions of the goal;
  - knowledge, ranked: goal-scoped first, then the project of `cwd` (`projectForPath`), then GLOBAL, then others; inside each bucket, most recently verified/created first, then by confidence;
  - active learnings, in the same bucket order; inside each bucket, by times used, then newest;
  - up to 10 related goals.

  Each category gets `floor(budget/4)`. Leftover budget backfills in that order.
- `project`: `{id, name}` of the registered project of `cwd`, or null.
- `recommendedModel`, `openMaterialQuestions` count.
- `staleGoals` and `staleNotice`: `"<n> stale goals: <ids> — complete, cancel or resume"`.
- `schemaPending: false`.

### 12.1 Memory audit

`auditMemory(db, {model, staleDays=60, minSimilarity=0.88, limit=20})` reads active knowledge and learnings and never writes. If migrations are pending, it returns the schema notice. Each section is `{total, items}`, where `items` holds the first `limit` findings and each finding has an `action`:

- `stale`: `staleDays` or more since the entry was verified (for a learning: marked useful), else created.
- `nearDuplicates`: cosine of the stored vectors at or above `minSimilarity`, or equal text. It compares two entries only when they have the same scope or one is global.
- `neverUsed`: learnings with `times_used` 0. Newer ones than `staleDays` get a "keep" action.
- `inconsistentScopes`: no type, type not upper case, type that does not match the ID, PROJECT/GOAL type without an ID, or an ID that does not exist.

---

## 13. CLI (`brain`)

The entry point is `src/cli/index.ts` (commander, `program.parseAsync()` at the top level). Shared behaviour:

- `db()` opens the DB and migrates (with snapshot). `context get` uses a passive open that never migrates an existing DB.
- Every command prints `JSON.stringify(result, null, 2)`. On error, it prints the message to stderr and sets `process.exitCode = 1`.
- The embedder is a lazy singleton.

| Command | Maps to |
|---|---|
| `init` | open + migrate; prints `{ ok, database }` |
| `backup` | `backupDb` |
| `migrate` | snapshot + migrate; prints `{ applied, pending }` |
| `goal create <title> [-o objective] [--risk] [--autonomy] [--complexity] [--project]` | `createGoal` + `linkGoalToCwd` (objective defaults to the title) |
| `goal set-project <id> <project\|none>` | `setGoalProject` |
| `goal list [--status]` / `show <id>` / `current` | |
| `goal set <id> [--risk] [--autonomy]` | `setGoalFields` |
| `goal intake <id>` | `buildIntakeReport` |
| `goal question add <goalId> <text> [--detail] [--recommended]` | |
| `goal question answer <id> <answer> [--as] [--verify] [--coverage]` | |
| `goal question dismiss <id> <reason>` / `list <goalId> [--open]` | |
| `goal requirement add <goalId> <desc> [-t type] [-p priority] [--verify] [--coverage]` | default type `success_criterion`, priority `required` |
| `goal requirement status <id> <status> [-r reason]` | |
| `goal lock <id> [--force --reason]` / `start` / `block <id> <reason>` | |
| `goal converge <id>` / `complete <id> [--force --reason]` / `cancel <id> <reason>` | |
| `goal link-project <goalId> <project>` / `goal resume <id>` | |
| `principle ack <goalId> <knowledgeId> <honoured\|exception> <note>` | |
| `work create <goalId> <title> [-d] [--type] [--complexity] [--priority] [--depends-on a,b] [--serves 1,2]` | |
| `work update <id> [--status] [--title]` / `list <goalId>` / `ready <goalId>` | |
| `project add <name> [--path] [-d]` / `list` / `show` / `scan <dir>` / `infer-goals [--dry-run]` | |
| `repo add <name> [--project --path --remote --branch --language --framework]` / `list [--project]` | |
| `knowledge add <statement> [-s scope=GLOBAL] [--scope-id] [-c] [--confidence] [--source] [--source-ref]` | |
| `knowledge search <q> [-n]` / `verify <id>` / `invalidate <id>` / `supersede <id> <statement>` | |
| `learning add <text> [-s] [--scope-id] [--trigger]` / `search <q>` / `useful <id>` / `retire <id>` / `restore <id>` | |
| `audit [--stale-days 60] [-n limit]` | `auditMemory`, passive open |
| `decision add <text> [-g] [-r] [--alternatives] [--risk] [--irreversible]` / `list [-g]` | |
| `observe <text> [-g] [-s] [--scope-id]` | |
| `approval add <action> [--risk=IRREVERSIBLE] [-g]` / `resolve <id> <status>` | |
| `context get [-g] [--current] [-b 30]` / `context search <q> [-n]` | |
| `failure add <msg> [-g] [--type] [--context] [--work-unit]` / `search` / `show` / `resolve <id> <reason>` | |
| `failure solution <id> <fix> [--verdict] [--reproduction] [--successful]` | |
| `verify add -g <goal> [-r req] [--type] [--command] [--expected] [--actual] (--verdict v \| --passed \| --failed)` | exactly one of `--passed`/`--failed`, or `--verdict` alone |
| `verify goal <goalId>` | verification state |
| `embed reindex` | progress on stderr: `embedded <done>/<total>` |
| `import claude-mem [path]` | |
| `model recommend [-g] [-c]` | |
| `ui [--port] [--host <ip\|none>] [--allow-ip <ip>]… [--no-open]` | §15 |
| `ui install-agent [--dry-run] [--port --host --allow-ip…]` / `uninstall-agent` / `agent-status` | §18 |

Commander detail: call `program.enablePositionalOptions()` and `uiCmd.enablePositionalOptions()`. Without this, the parent `ui` command swallows `--host/--port/--allow-ip` meant for `install-agent`.

`brain ui` wiring:

1. Resolve the config.
2. Create `WorkerManager` (default cwd `~/Projects`). `BRAIN_WORKER_COMMAND` (a JSON array) swaps the `claude` binary in tests, and `BRAIN_CODEX_COMMAND` the `codex` binary.
3. Create `ChangeFeed`, then `startUiServer`.
4. Call `manager.recoverStale()` only after the port is bound.
5. Attach the notifier if `~/.central-brain/ntfy.json` exists.
6. Start the feed, print `{ url, lanUrl, lanHost, allowIps }`, and open the browser on macOS.
7. On SIGINT/SIGTERM: stop all workers, stop the feed, close the server.

---

## 14. MCP server (`brain_*` tools)

`src/mcp/server.ts`:

- `new McpServer({ name: 'central-brain', version: '0.1.0' })`.
- A helper `tool(name, description, zodShape, fn)` registers each tool. The result is `{ content: [{ type: 'text', text: JSON.stringify(result ?? null, null, 2) }] }`. On error, it returns `{ isError: true, content: [{ type: 'text', text: message (+ "\n" + SCHEMA_NOTICE if migrations are pending) }] }`.
- `main()` opens the DB, migrates only a brand-new DB, and connects `StdioServerTransport`. Start `main()` only when `argv[1]` ends with `server.ts` or `server.js`, so tests can import `buildServer(db)`.
- **Tool descriptions carry the rules.** Sessions learn the gates from the tool list, so write the descriptions as below.

| Tool | Input (zod) | Description |
|---|---|---|
| `brain_goal_create` | title, objective, riskLevel?, autonomyLevel?, complexity? (enum), project? | Create a new goal (DRAFT). It is linked to the project whose folder this session runs in; pass project to override |
| `brain_goal_get` | id | Get a goal with its requirements |
| `brain_goal_list` | status? | List goals, optionally by status |
| `brain_goal_current` | — | Get the currently active goal |
| `brain_goal_lock` | id, force?, reason? | Lock the goal contract; refuses §9 gaps, open material questions, non-atomic success criteria, criteria without a verify method, and unacknowledged principles unless force+reason |
| `brain_goal_set` | id, risk? (enum), autonomy? | Set contract fields (risk, autonomy) on an unlocked goal |
| `brain_goal_start` | id | Start executing a locked goal (v1: every required criterion needs a serving work unit) |
| `brain_goal_converge` | id | Converge report: typed findings (missing/partial/contradicts/stale/unfinished/open failure) for a goal; read-only |
| `brain_goal_cancel` | id, reason | Cancel an open goal (reason required) |
| `brain_goal_link_project` | goalId, project | Link a goal to a project (its principles then apply) |
| `brain_principle_ack` | goalId, knowledgeId, mode (honoured\|exception), note | Acknowledge an applicable principle before lock: honoured (how) or exception (why; records a decision) |
| `brain_goal_block` | id, reason | Mark a goal blocked with a reason |
| `brain_goal_complete` | id, force?, reason? | Complete a goal; v1 goals must converge (no CRITICAL/HIGH findings). force needs reason |
| `brain_requirement_add` | goalId, description, type (default success_criterion), priority?, verifyMethod?, coverage? | Add a requirement to an unlocked goal. Success criteria must be ONE claim each and carry verifyMethod; tag contract lines with coverage |
| `brain_requirement_set_status` | id, status (enum), reason? | Set requirement status (PENDING\|PASSED\|FAILED\|NOT_APPLICABLE) |
| `brain_work_create` | goalId, title, description?, workType?, priority?, complexity?, dependsOn?[], serves?[] | Create a work unit; serves = requirement ids it delivers (every required criterion must be served before goal start) |
| `brain_work_update` | id, status?, title? | Update a work unit (status/title) |
| `brain_work_list` | goalId | List work units for a goal |
| `brain_work_ready` | goalId | List work units whose dependencies are satisfied and ready to run |
| `brain_project_add` | name, rootPath?, description? | Register a project |
| `brain_project_list` | — | List projects |
| `brain_project_scan` | dir | Discover and register projects under a directory |
| `brain_repo_add` | name, projectId?, path?, remoteUrl?, defaultBranch?, language?, framework? | Register a repository |
| `brain_knowledge_add` | statement, scopeType (default GLOBAL), scopeId?, category?, confidence?, sourceType?, sourceReference? | Store an atomic fact (scoped, confidence-rated) |
| `brain_knowledge_search` | query, limit? | Hybrid (FTS + semantic) search over active knowledge |
| `brain_knowledge_verify` | id | Mark a fact as re-verified now |
| `brain_knowledge_invalidate` | id | Mark a fact invalid |
| `brain_knowledge_supersede` | id, statement, confidence? | Supersede a fact with a corrected/updated statement |
| `brain_learning_add` | learning, scopeType?, scopeId?, trigger? | Store reusable experience-derived guidance |
| `brain_learning_search` | query, limit? | Hybrid (FTS + semantic) search over learnings |
| `brain_learning_useful` | id | Record that a learning was useful |
| `brain_learning_retire` | id | Hide a learning from search and session context, after user approval |
| `brain_audit` | staleDays?, limit? | Read-only memory audit |
| `brain_decision_add` | decision, goalId?, reason?, alternatives?, riskLevel?, reversible?, scopeType?, scopeId? | Record a decision with reasoning |
| `brain_observation_add` | observation, goalId?, workUnitId?, scopeType?, scopeId? | Record an observed fact during execution |
| `brain_approval_add` | action, riskLevel (default IRREVERSIBLE), goalId?, decisionId? | Record a pending approval for a risky/irreversible action |
| `brain_approval_resolve` | id, status (approved\|denied) | Resolve a pending approval |
| `brain_context_get` | goalId?, budget? | Budgeted context for a goal (or the current goal) |
| `brain_context_search` | query, limit? | Hybrid (FTS + semantic) search across knowledge, learnings, decisions, failures, goals, observations |
| `brain_model_recommend` | goalId?, complexity? | Recommend a Claude model for a goal or explicit complexity |
| `brain_failure_record` | errorMessage, goalId?, workUnitId?, failureType?, context? | Record a failure |
| `brain_failure_search` | query, limit? | Have I seen this error before? Hybrid (FTS + semantic) search over failures |
| `brain_failure_resolve` | id, reason | Mark a failure resolved directly; requires a reason (stored + observation). Prefer brain_failure_solution_add with verdict verified + reproduction. |
| `brain_failure_solution_add` | failureId, solution, successful?, verdict?, reproduction? | Attach a solution to a failure. Resolves it only with verdict verified plus a non-empty reproduction (how the original symptom was re-checked); passing tests alone are partial. Legacy successful:true without reproduction is stored partial and does not resolve. |
| `brain_verification_record` | passed?, verdict?, goalId?, workUnitId?, requirementId?, verificationType?, command?, expectedResult?, actualResult? | Record evidence for a criterion. verdict verified needs actualResult and verificationType = the criterion verifyMethod; partial never counts as pass |
| `brain_verification_state` | goalId | Requirements with their verification runs for a goal |
| `brain_goal_resume` | id | Full resume state + next recommended action |
| `brain_embed_reindex` | — | Embed all missing/stale rows locally (ONNX). Large backlogs can take many minutes; prefer the CLI (`brain embed reindex`, shows progress) for those |
| `brain_import_claude_mem` | path? | One-time idempotent claude-mem observation import |
| `brain_goal_intake` | id | Intake report: related context, §9 gaps (auto-questions), review items, duplicate requirements |
| `brain_question_add` | goalId, question, detail?, recommended? | Add a clarification question (max 5 material session questions per goal; give a recommended answer) |
| `brain_question_answer` | id, answer, as? (enum), verifyMethod?, coverage? | Answer a question; `as` also adds it as a contract line |
| `brain_question_dismiss` | id, reason | Dismiss a question as not material (reason required) |
| `brain_question_list` | goalId, open? | List a goal's questions (open = pending only) |

That is 54 tools. Enum values match §5 and §9.1.

---

## 15. Web UI server and API

### 15.1 Config (`src/web/config.ts`)

- Defaults:
  - `port 4410`;
  - `host '100.92.71.97'` (the Mac's Tailscale IP);
  - `allowIps ['127.0.0.1', '100.92.71.97', '100.80.228.70']` (localhost, the Mac, the phone).

  Replace these with your own tailnet IPs in a rebuild.
- Precedence: flags, then env (`BRAIN_UI_PORT`, `BRAIN_UI_HOST`, `BRAIN_UI_ALLOW_IPS` comma list), then defaults.
- `host` = `none` or empty means localhost only.
- An explicit allowlist **replaces** the defaults, but `127.0.0.1` always stays.
- Every entry must be a real IP (`net.isIP`). An empty entry would match an unknown peer.
- `normaliseIp` strips the `::ffff:` prefix from IPv4-mapped addresses.

### 15.2 Server (`src/web/server.ts`)

- It always listens on `127.0.0.1:<port>`.
- It also listens on `<host>:<port>` **only while that address exists on a local interface**. It re-checks every 30 s, starts the LAN listener when the address appears and closes it when the address disappears. It logs state changes once. It never binds `0.0.0.0`.
- Request gates, in this order:
  1. **Source IP** must be in the allowlist. Otherwise it returns `403 Forbidden source` and logs `refused <ip> <method> <url>`. Each IP is logged at most once per 60 s, and the map is pruned.
  2. **Host header** must be `127.0.0.1:<port>`, `localhost:<port>` or `<host>:<port>`. This blocks DNS rebinding. Otherwise `403 Forbidden host`.
  3. **Origin** on every non-GET request must be `http://<one of the allowed hosts>`. Otherwise `403 Forbidden origin`.
- `GET /api/events` is the SSE stream:
  - On connect it sends `event: needs-you` with `{count}`.
  - It sends a heartbeat `: ping` every 25 s.
  - `broadcast(event, data)` writes `event: <e>\ndata: <json>\n\n` to every client.
  - `announce(goalId)` broadcasts `goal-changed {goalId}` plus a fresh `needs-you` count.
- Static files come from `web/`. `/` serves `index.html`. Every path is resolved inside `webRoot`; a path outside it, a missing file or a folder returns `404 Not found`. Content types cover html, js, css and svg (else `application/octet-stream`), with `cache-control: no-store`. Navigation uses hash routes, so the server never needs an SPA fallback.
- A route error gives 500 and a log line.

### 15.3 Change feed (`src/web/change-feed.ts`)

Terminal sessions write the DB directly, so the UI polls:

- Every 1 s it reads `PRAGMA data_version`. Only when that changes does it run one signature query per goal.
- The signature concatenates:
  - `updated_at`;
  - question max id, count and pending count;
  - requirement count and statuses;
  - decision max id;
  - failure max id and resolved sum;
  - verification max id;
  - approval max id and pending count;
  - worker run statuses.
- It emits `goal-changed` for each goal whose signature changed.

**Limit: the feed sees only writes from other connections.** SQLite changes `PRAGMA data_version` only when a *different* connection commits. Writes that the UI process makes on its own connection do not move it. Examples are API routes and worker run status changes made by the manager. The UI process therefore sends SSE for its own writes directly:

- API routes call `ctx.announce(goalId)` after each write (create goal, answer or dismiss a question, decide an approval, set the goal's project, start, resume or stop a worker, send a message to a worker). `announce` broadcasts `goal-changed {goalId}` and a fresh `needs-you {count}`.
- `WorkerManager` is not an EventEmitter. It takes an `onEvent(e)` callback in its options and calls it with `ManagerEvent` values:
  - `{type:'worker-event', goalId, runId, event}` for each stored worker event;
  - `{type:'run-changed', goalId, runId, status}` on each run status change;
  - `{type:'approval', goalId, runId, approvalId}` when a permission request creates an approval.
- `brain ui` wires `onEvent` like this: `worker-event` → `broadcast('worker-event', e)`. Every other type → `broadcast('run-changed', e)` and then `announce(e.goalId)`.
- The worker's own Brain MCP calls (questions, lock, block, complete) run in the worker's MCP server process. That is a different connection, so the feed sees them.

The ntfy notifier (§17) listens only to the feed, not to `onEvent`. It learns about a run status that the manager wrote, for example `completed` or `stalled`, only at the next feed change for that goal.

### 15.4 API (`src/web/api.ts`)

All bodies are JSON objects of at most 100 000 bytes. Errors return `{error}` with these codes: `HttpError` status; 404 if the message matches `/not found/i`; else 400. Worker conflicts return 409.

| Method + path | Behaviour |
|---|---|
| `GET /api/goals?project=<id\|unassigned>&q=<text>` | Goal summaries: `{id, title, status, riskLevel, updatedAt, project, criteria:{passed,total}, openQuestions, pendingApprovals, run:{id,status,cwd}}`. `q` filters by hybrid goal search (falls back to FTS). |
| `GET /api/projects` | All projects. |
| `GET /api/needs-you` | Open material questions of non-terminal goals, plus pending worker approvals, plus `count`. |
| `GET /api/goals/:id` | Detail: goal, project, requirements, questions, approvals, decisions, failures, verifications, runs, events, `openQuestions` ids, and a **timeline** sorted by `ts`. The timeline holds goal created/locked/started/completed; each question with its answer or dismissal note; decisions; failures; verifications (`verified` / `verify-failed`); worker events as `worker-<kind>`. `text` and `user` events show their full detail; other events show the summary. |
| `GET /api/agents` | `{agents, defaultAgent}` for the new goal form. |
| `POST /api/goals/:id/agent` `{agent}` | Choose the worker agent. 409 while a worker is active. |
| `POST /api/goals` `{title, objective, projectId?, agent?}` | Create the goal. Link the project and use its root as the worker cwd. Run the intake report. Start a worker. Return 201. A worker launch error is reported in the response, not as a failed create. |
| `POST /api/questions/:id/answer` `{answer, as?, …}` / `…/dismiss` `{reason}` | Then `workers.answersUpdated(goalId)` and `announce`. |
| `POST /api/approvals/:id` `{decision: allow\|deny, note?}` | `workers.decide`. |
| `POST /api/goals/:id/project` `{projectId: string\|null}` | `setGoalProject` (`''` or null clears it). |
| `POST /api/goals/:id/worker` `{action: start\|resume\|stop}` | Start in the project root if there is one. Errors give 409. |
| `POST /api/goals/:id/message` `{text}` | `workers.send` → `{delivery, run}`. Errors give 409/400. |

---

## 16. Headless workers

A worker is Claude Code or Codex. `agentForGoal` (`src/services/agents.ts`) picks it: `goals.worker_agent` (the user's choice), else `goals.created_by`, else `defaultAgent`.

- `brain_goal_create` sets `created_by` from the MCP client name (`claude*` or `codex*`). A tool argument cannot set it. `brain goal create` sets it from the environment (`CLAUDECODE`, or `CODEX_THREAD_ID`, `CODEX_SESSION_ID`, `CODEX_CI`). Markers of both agents mean unknown.
- A worker process does not get these markers from the UI process (`withoutAgentMarkers`).

`src/workers/agent.ts` defines `AgentSession`, the interface between the manager and one agent process: `open()`, `turn(text)`, `onLine(line) → {messages, send}` and `decide(requestId, decision, input, note)`. `claudeSession` (§16.1) and `codexSession` (§16.1a) implement it. Both give the manager the same `WorkerMessage` kinds. `fatal {reason}` ends the run as `failed`.

### 16.1 Claude Code protocol (`src/workers/protocol.ts`)

This is the only module that knows Claude Code's stream-json shapes.

- Launch arguments:

  ```
  claude -p --input-format stream-json --output-format stream-json --verbose
         --permission-mode auto --permission-prompt-tool stdio
         --append-system-prompt <workerSystemPrompt(goalId)> [--resume <sessionId>]
  ```
- Messages written to stdin, one JSON object per line:
  - `{type:'control_request', request_id:'init-1', request:{subtype:'initialize'}}`
  - `{type:'user', message:{role:'user', content:<text>}}`
  - Permission reply: `{type:'control_response', response:{subtype:'success', request_id, response}}`, where `response` is either `{behavior:'allow', updatedInput:<input>}` or `{behavior:'deny', message: note ?? 'The user denied this in the Brain UI.'}`.
- Parsing stdout lines:

| Input | Parsed kind |
|---|---|
| `type=system, subtype=init` | `init {sessionId}` |
| `type=control_request, request.subtype=can_use_tool` | `permission {requestId, toolName, input, description?}` |
| `type=assistant` | `assistant {texts[], tools[{name,input}]}` |
| `type=user` with a `tool_result` | `tool_result {isError, text}` |
| `type=result` | `result {sessionId, isError, text}` |
| anything else | `ignored` |

Raw field paths that `parseWorkerLine` reads. A line that is not valid JSON, or not an object, is `ignored`.

| Kind | Match | Fields read |
|---|---|---|
| `init` | `type==='system' && subtype==='init'` and `session_id` is a string | `sessionId = session_id` |
| `permission` | `type==='control_request' && request.subtype==='can_use_tool'` | `requestId = String(request_id)`, `toolName = String(request.tool_name)`, `input = request.input ?? {}`, `description = String(request.description)` only when it is truthy |
| `assistant` | `type==='assistant'` and `message.content` is an array | Each `{type:'text', text}` with non-blank text → `texts` (trimmed). Each `{type:'tool_use', name, input}` → `tools` (`input ?? {}`). |
| `tool_result` | `type==='user'` and `message.content` is an array that has an item with `type==='tool_result'` | First such item: `isError = Boolean(is_error)`. `text` = `content` if it is a string, or the joined `.text` of its array items. A `user` line without a `tool_result` is `ignored`. |
| `result` | `type==='result'` | `sessionId = String(session_id ?? '')`, `isError = Boolean(is_error)`, `text = String(result ?? '')` |

These shapes were confirmed by a probe against Claude Code 2.1.283.

- Events:
  - init → system "Worker session started";
  - permission → system "Waiting for approval — <tool: target>";
  - each assistant text → `text`;
  - each tool → `tool`. The summary is the tool name with `mcp__central-brain__` stripped, or `Name: <command|file_path|pattern|url>`;
  - a tool error → `error`;
  - result → `result` ("Turn finished" / "Turn ended with an error").
- Worker system prompt (one rule per line):
  1. You are a Central Brain worker launched from the Brain web UI to carry out goal `<id>`. Work only on this goal.
  2. Follow the Central Brain rules in the global CLAUDE.md: run brain_goal_intake, fill contract gaps you can discover, and record decisions, failures and verifications as you go.
  3. Never answer material questions or the review:behaviour question yourself. For every behaviour choice a user would notice and every other material question, call brain_question_add (or leave the intake question open), then END YOUR TURN. The user answers in the Brain UI; you will be told when to continue.
  4. Before locking: list every push, deploy, data deletion or production change you anticipate as part of your review:behaviour / material questions, so the user decides them up front.
  5. Lock only after the user has answered every open question; never call brain_goal_lock with force.
  6. Stay inside the locked scope. After lock: when you need a push, deploy, deletion or production change, just attempt it — the harness routes risky actions to the user as an approval card. If the user denies it, never retry it or work around it; record the denial as a decision (brain_decision_add) and adapt.
  7. If you need the user's input after lock, call brain_goal_block with the question as the reason and end your turn.
  8. Finish only through brain_verification_record for each success criterion followed by brain_goal_complete.
- Canned messages:
  - `firstMessage`: "Carry out Brain goal <id>: "<title>". Objective: <objective>\nStart with brain_goal_resume and brain_goal_intake for <id>, then proceed."
  - `answersMessage`: "Your questions for <id> have been answered in Brain. Read them with brain_question_list (goalId <id>) and continue."
  - `nudgeMessage`: "Continue <id> until it is verified complete. If you need the user: before lock, add a Brain question and end your turn; after lock, call brain_goal_block with your question and end your turn."
  - `resumeMessage`: "Resume work on <id>: run brain_goal_resume, check for answered questions, and continue."

### 16.1a Codex protocol (`src/workers/codex.ts`)

This is the only module that knows the `codex app-server` shapes: JSON-RPC over stdio, one object per line, no `jsonrpc` field. `codex exec` cannot wait for an approval, so it is not used.

- Order: `initialize` → `initialized` → `thread/start` (or `thread/resume` with the saved session id) → `turn/start` per message. A first message waits until the thread is ready.
- Thread parameters: `sandbox: workspace-write`, `approvalPolicy: on-request`, `approvalsReviewer: user`, `developerInstructions: workerSystemPrompt(goalId, 'codex')`. `config` sets `sandbox_workspace_write.network_access` to false and `writable_roots` to empty, so wider access in the user's Codex config cannot skip the cards. The model comes from the user's Codex config.
- The Codex system prompt spells out the goal flow, because Codex has no global Central Brain rules.

| From Codex | Result |
|---|---|
| `item/commandExecution/requestApproval` | `permission` `Bash`; names the host of a network request. The wrapper is removed only for `/bin` or `/usr/bin` `zsh`, `bash`, `sh` with one complete quoted argument, and `raw_command` keeps the original. No command and no host: decline without a card |
| `item/fileChange/requestApproval` | `permission` `Edit`; the paths come from `item/started` of the same thread and item, sub-agents included. A move names both paths. No known path: decline without a card |
| `item/permissions/requestApproval` | `permission` `Permissions` (HIGH); allow grants only the requested permissions, for the turn |
| `mcpServer/elicitation/request` for a tool call | `central-brain`: accept at once. Other servers: `permission` `mcp__<server>`. Other elicitations: decline |
| `item/tool/requestUserInput` | Answer: record a Brain question and end the turn |
| Any other request | JSON-RPC error `-32601` |
| `item/started`, `item/completed` | `assistant` text and tools; `tool_result` for a failure |
| `turn/completed` | `result`; `fatal` when the turn failed |
| Refused request, or failed start of the `central-brain` MCP server | `fatal` |

- Codex counts its request ids from 0 in every process. The stored request id is `<random key of the process>:<id>`, so a decision on a card of an earlier process sends nothing.
- Allow answers `accept`, deny answers `decline`. The protocol has no field for a note, so a note goes into the running turn with `turn/steer`.
- Messages of other threads (sub-agents) do not drive the run.
- Codex writes `trust_level = "trusted"` for the cwd into its `config.toml` at `thread/start`.

Confirmed against Codex CLI 0.172.0.

### 16.2 Store (`src/services/workers.ts`)

- Functions: create/get/update/list runs, `activeRunForGoal`, `queuedRuns` (FIFO), `addEvent` (clips text), `listEvents`, `listGoalEvents` (across all runs of the goal, last 200, oldest first).
- `riskForTool`: `Bash`, `WebFetch`, `WebSearch` and `Permissions` → HIGH; everything else → MEDIUM.
- `createPermissionApproval` stores an approval with run, request id, tool name, the input as JSON, and the risk. The action text is `Tool: <description — ><command|file_path|json>`, clipped to 500 chars.
- `decidePermission(id, allow|deny, note)` works only on pending approvals.

### 16.3 Manager (`src/workers/manager.ts`)

- Concurrency: `maxWorkers` from `~/.central-brain/config.json` (`maxWorkers`, positive integer), default **2**. `pump()` launches queued runs while slots are free.
- `recoverStale()` runs only after the UI owns its port. It marks every active run left by a previous server as `stopped` with exit reason "server restarted".
- `start(goal, {cwd})`: refuse if the goal already has an active run. Create a queued run, keep `firstMessage`, then pump.
- `resume(goal)`: find the last run with a session id. If there is none, call `start`. If it belongs to another agent than the goal has now, start a new run in the same cwd. If its process is still exiting, refuse ("still shutting down"). Otherwise requeue it with `resumeMessage`.
- `stop(run)`: set `stopped` ("stopped by user"), then terminate the process (SIGTERM, then SIGKILL after 5 s).
- `launch`:
  1. Spawn with `stdio: pipe` in the run's cwd.
  2. Set `starting`, keep the last 2 KB of stderr, read stdout line by line.
  3. Write the initialize request, then the first message (this starts a turn).
- `onLine` ignores lines from an ended or superseded process. It stores events, then:
  - `init` → save the session id, set `working`;
  - `permission` → create an approval, set `waiting_approval`, emit;
  - `result` → turn end.
- **Turn end** checks these rules in order:
  1. A queued user message is delivered first.
  2. Goal `COMPLETED` → run `completed`.
  3. Goal `BLOCKED` → run `stopped` ("goal blocked — needs you").
  4. Open material questions → `waiting_answers`.
  5. Not nudged yet → send `nudgeMessage` once.
  6. Otherwise → `stopped` ("stalled").

  Turn end returns at once if the run is already `completed`, `stopped` or `failed`.
- **What happens to the `claude` process at each outcome:**

| Outcome | Run status | Process |
|---|---|---|
| Rule 1: queued user message | unchanged | Stays alive; the message starts the next turn. |
| Rule 2/3/6: `finish` | `completed` or `stopped`, with `ended_at` and `exit_reason` | Close stdin (`child.stdin.end()`) so `claude` exits by itself. Mark it ended, then arm the kill timer: SIGKILL after 5 s (`KILL_AFTER_MS`) if it has not exited. |
| Rule 4: `waiting_answers` | `waiting_answers` | Stays alive and idle. `answersUpdated` writes `answersMessage` to it. If the process has died, the run is set to `queued` with `answersMessage` as its first message, and `pump()` relaunches it with `--resume`. |
| Rule 5: nudge | `working` | Stays alive; the nudge starts the next turn. |
| `stop` / `stopAll` | `stopped` ("stopped by user") | `terminate`: SIGTERM now, then SIGKILL after 5 s. |

  The kill timer is `unref()`ed, and `onExit` clears it. `onExit` ignores an exit from a process that was ended on purpose or replaced.
- `answersUpdated(goal)`: if the run is `waiting_answers` and no open material questions remain, send `answersMessage`. For a dead process, requeue it with that message.
- `decide(approval)` writes the permission response to the live process. It sets `working` once the run has no pending approvals left.
- `send(goal, text)` takes 1 to 4000 chars:

| Worker state | Delivery |
|---|---|
| queued | Append to the pending first message. |
| live, between turns | Write it now (`sent`). |
| live, mid-turn | Queue it for turn end (`queued`). |
| process gone | Error. |
| no active run, has a session of the goal's agent | Resume with the message (`resumed`). |
| never ran, or the agent changed | Start with brief + message (`started`). |

  The message is stored as a `user` event only after delivery or queueing succeeds.
- Exit: an unexpected exit gives `failed` with `exit code N — <last 3 stderr lines>`. A spawn error gives `failed` with `spawn error: …`. Both then pump.

---

## 17. Phone notifications (ntfy)

- Config file `~/.central-brain/ntfy.json` (mode 600): `{ url, topic, token, uiUrl }`. All four keys are required. Trailing slashes are trimmed. A missing file means the notifier is off; a malformed file throws.
- The sender POSTs JSON to `<url>` with `Authorization: Bearer <token>` and the body `{topic, title, message, priority, tags, click}`. JSON keeps non-ASCII titles intact. There are no retries. A failure logs `push failed`.
- State per goal = goal status, project name, title, and the latest run's id and status. The notifier reads a snapshot first, so a state that already exists at start sends nothing.
- After each feed change (coalesced with `queueMicrotask`), it diffs the state with `pushFor`:

| Transition | Message | Priority | Tag |
|---|---|---|---|
| goal becomes COMPLETED | Goal completed | 3 | `white_check_mark` |
| run → `waiting_answers` | Questions wait for your answers | 4 | `raising_hand` |
| run → `waiting_approval` | An approval waits for you | 4 | `raising_hand` |
| run → `completed` | Worker finished | 3 | `checkered_flag` |
| run → `failed` | Worker failed | 4 | `x` |

- Title = `<project>: <goal title>` (or just the title). `click` = `<uiUrl>/#/goal/<id>`. A push never contains question text, paths or logs.

---

## 18. launchd agent

- Label `dev.central-brain.ui`. Plist `~/Library/LaunchAgents/dev.central-brain.ui.plist`. Log `~/.central-brain/logs/ui.log`.
- ProgramArguments:

  ```
  /usr/bin/caffeinate -s <node execPath> <repo>/dist/cli/index.js ui --no-open --host <host|none> --port <port> [--allow-ip <ip>]…
  ```
- `RunAtLoad` and `KeepAlive` are set. stdout and stderr go to the log. `EnvironmentVariables` = `PATH` from the installing shell (fallback `/usr/bin:/bin`; workers need `claude` and `codex` on it), plus `BRAIN_DB` if it is set. XML-escape every value.
- `installAgent`:
  1. `launchctl bootout gui/<uid>/<label>` (ignore errors).
  2. Write the plist.
  3. `launchctl bootstrap gui/<uid> <plist>`. Retry up to 10 times, 0.5 s apart, because a quick bootout can make bootstrap fail with "5: Input/output error".
- `uninstallAgent` boots it out and removes the plist.
- `agentStatus` parses `launchctl print` (`state`, `pid`, `last exit code`).
- `--dry-run` prints the plist.
- Re-run `install-agent` after a Node upgrade or any flag change, because the plist stores absolute paths.

---

## 19. Front end (`web/`)

The front end is plain ES modules with no build step and no framework.

- `index.html` holds:
  - a sidebar of projects (a drawer on phones, opened with ☰);
  - a main area;
  - `theme-color` meta for light and dark;
  - `viewport-fit=cover`.
- `app.js` uses hash routing:
  - `#/` is the goal list. It filters by project (`?project=` or `unassigned`) and has a search box (`q`).
  - `#/goal/<id>` is the goal page.
  - It subscribes to `EventSource('/api/events')`. On `goal-changed` it refetches the open view. On `needs-you` it updates the badge.
- The goal list shows status, risk, criteria passed/total, open questions, pending approvals and the run status.
- The goal page shows:
  - the contract (requirements with status and verify method);
  - a project picker;
  - question cards with answer and dismiss buttons;
  - approval cards (Allow / Deny + note);
  - worker controls (Start / Resume / Stop) and the agent picker, disabled while a worker is active;
  - the timeline thread;
  - a message box (1–4000 chars, Cmd/Ctrl+Enter sends);
  - a "New goal" form (title, objective, project, worker agent).
- `markdown.js` (safe renderer for thread messages):
  - It HTML-escapes all text first and strips `\u0000`. Finished HTML is held in `\u0000n\u0000` placeholders.
  - Inline: `` `code` ``, `[label](url)` and bare URLs. Links work only for `http`, `https` and `mailto`, with `target=_blank rel=noopener noreferrer`. Bold `**x**`, italic `*x*`/`_x_`; the markers must touch non-space text.
  - Blocks: fenced code, bullet and numbered lists, headings (rendered as bold lines), paragraphs. Pipe tables stay as monospace text.
  - Brain stores the original text unchanged.
- `styles.css`: mobile-first, light and dark via `prefers-color-scheme`, safe-area insets.

---

## 20. Tests

Use vitest with in-memory or temp-file databases only. Never touch `~/.central-brain`. Fixtures:

- `openDb(':memory:')` + `migrateDb`, or a temp file for WAL and backup tests;
- `fakeEmbedder()`;
- a fake `claude` script (`tests/fixtures/fake-claude.mjs`) that speaks stream-json, injected through `WorkerManager({command})` or `BRAIN_WORKER_COMMAND`;
- a fake Codex app server (`tests/fixtures/fake-codex.mjs`), injected through `codexCommand` or `BRAIN_CODEX_COMMAND`.

Cover at least these test files:

| Test file | Area |
|---|---|
| `db.test.ts` | Migrations, hash-based pending count, gap fix, snapshot, FTS triggers |
| `contract-rules.test.ts` | `isAtomic` cases, each finding producer |
| `lock-gate.test.ts`, `contract.test.ts`, `final-gates.test.ts` | Lock/start/complete gates, force paths, v0 vs v1 |
| `questions.test.ts`, `intake.test.ts`, `intake-coverage.test.ts` | Question cap, `--as`, intake report, coverage question |
| `converge.test.ts` | Finding set and `nextAction` |
| `goals.test.ts`, `activity.test.ts` | Ids, staleness, `currentGoal` |
| `goal-project.test.ts`, `scanner-db.test.ts` | cwd link, inference signals, scan |
| `import-claude-mem.test.ts` | Idempotency, project resolution |
| `mcp.test.ts`, `cli.test.ts` | Tool registration/errors, CLI JSON output and exit codes |
| `workers-store.test.ts`, `worker-chat.test.ts` | Run store, `send` delivery matrix |
| `agents.test.ts`, `codex-worker.test.ts` | Creating agent, choice of worker, Codex life cycle, approvals and errors |
| `web-remote.test.ts` | Source-IP/Host/Origin gates, LAN listener up/down |
| `notifier.test.ts` | `pushFor` transitions, snapshot-first |
| `web-markdown.test.ts` | Escaping, links, emphasis edge cases |

---

## 21. Global Claude Code wiring

This is what makes every Claude Code session, in every project, use Brain. Three parts are involved, and all three are user-scope.

### 21.1 MCP registration

```bash
claude mcp add --scope user central-brain -- node ~/Projects/central-brain/dist/mcp/server.js
```

Check it with `claude mcp list` (it should show `central-brain … ✔ Connected`).

### 21.2 Hooks in `~/.claude/settings.json`

Only the Brain entries are shown here. Merge them into any existing `hooks` object. Do not replace other hooks. The paths are absolute because hooks run from any folder.

```json
{
  "hooks": {
    "SessionStart": [
      { "hooks": [ { "type": "command", "command": "/Users/<you>/Projects/central-brain/hooks/session-start.sh" } ] }
    ],
    "UserPromptSubmit": [
      { "hooks": [ { "type": "command", "command": "/Users/<you>/Projects/central-brain/hooks/user-prompt.sh", "timeout": 5 } ] }
    ],
    "Stop": [
      { "hooks": [ { "type": "command", "command": "/Users/<you>/Projects/central-brain/hooks/stop.sh" } ] }
    ],
    "PreCompact": [
      { "hooks": [ { "type": "command", "command": "/Users/<you>/Projects/central-brain/hooks/stop.sh" } ] }
    ]
  }
}
```

| Event | Script | Effect |
|---|---|---|
| `SessionStart` | `session-start.sh` | Runs `brain context get --current --budget 30` and puts the JSON into the session as context. Fails open (`|| true`). |
| `UserPromptSubmit` | `user-prompt.sh` | Reads the prompt from stdin JSON (`jq`). Skips slash commands and empty prompts. Reads the active goal **read-only** with `sqlite3 -cmd "PRAGMA query_only=ON"`. It does not use `-readonly`, because that cannot open a WAL DB when no other connection holds its `-shm` file. The query uses the same staleness rule as `brain goal current`. It emits `hookSpecificOutput.additionalContext` with the "Central Brain first" reminder and the active-goal line. Fails open. 5 s timeout. |
| `Stop`, `PreCompact` | `stop.sh` | Prints a reminder to persist decisions, observations, learnings, work-unit statuses and verification before the session ends or compacts. |

Make the scripts executable: `chmod +x hooks/*.sh bin/brain-claude`.

The full script text is in [Appendix A](#appendix-a--hook-scripts-verbatim).

### 21.3 Global `~/.claude/CLAUDE.md` block

The hooks remind the session. The **global `CLAUDE.md` block** defines the operating procedure that every session follows: consult Brain first, put every change through a goal, record while working, and finish through verification and converge. Put it at the top of `~/.claude/CLAUDE.md`. The verbatim text is in [Appendix C](#appendix-c--global-claudeclaudemd-block-verbatim).

The project's own `CLAUDE.md` (the "Central Brain Agent" operating rules, §1–§46) lives in the repo and is loaded when a session works inside the repo. It is project documentation, not global wiring.

---

## 22. Install and verify a rebuild

```bash
# 1. Build
cd ~/Projects/central-brain
npm install
npm test && npx tsc --noEmit
npm run build
npm link                      # optional: `brain` and `brain-claude` on PATH
brain init                    # creates ~/.central-brain/brain.db

# 2. Wire Claude Code (§21)
claude mcp add --scope user central-brain -- node ~/Projects/central-brain/dist/mcp/server.js
chmod +x hooks/*.sh bin/brain-claude
# merge the hook entries into ~/.claude/settings.json
# add the Appendix C block to ~/.claude/CLAUDE.md

# 3. Seed memory (optional)
brain project scan ~/Projects
brain import claude-mem       # only if you used claude-mem
brain embed reindex           # first run downloads the model to ~/.central-brain/models

# 4. Web UI (optional)
brain ui --host none          # localhost only; or set your Tailscale IP + --allow-ip
brain ui install-agent        # keep it running via launchd
```

Smoke test (each step must succeed):

```bash
brain goal create "Smoke test" -o "Prove the gates work"            # → GOAL-YYYY-0001
brain goal intake GOAL-YYYY-0001                                    # → 5 open questions: missing:success_criterion, missing:scope, missing:risk_level, review:behaviour, review:coverage
brain goal lock GOAL-YYYY-0001                                      # → refused (gaps)
brain goal requirement add GOAL-YYYY-0001 "Scope: this smoke test" -t scope --coverage integration
brain goal requirement add GOAL-YYYY-0001 "brain goal show prints JSON" --verify command --coverage completion
brain goal set GOAL-YYYY-0001 --risk LOW
# answer review:behaviour ("none") and review:coverage ("n/a: …") with `goal question answer`
brain goal lock GOAL-YYYY-0001                                      # → LOCKED, rules_version 1
brain goal start GOAL-YYYY-0001                                     # → refused (criterion not served)
brain work create GOAL-YYYY-0001 "Run it" --serves <criterionId>
brain goal start GOAL-YYYY-0001                                     # → EXECUTING
brain work update WU-YYYY-0001.1 --status COMPLETED
brain verify add -g GOAL-YYYY-0001 -r <criterionId> --verdict verified --type command --actual "JSON printed"
brain goal converge GOAL-YYYY-0001                                  # → converged: true
brain goal complete GOAL-YYYY-0001                                  # → COMPLETED
```

Then start a new Claude Code session. The SessionStart context must show, and each prompt must carry the "Central Brain first" reminder.

---

## 23. Safety rules

- **No secrets in Brain.** Store env var or credential names only. `ntfy.json` holds a token, so keep it at mode 600 and outside the DB and the repo.
- **No auto-migration of the live DB** from passive paths. `brain migrate` always snapshots first. Migrations must be additive.
- **The web UI has no login.** The source-IP allowlist, the Host check and the Origin check are the gates. Add a Tailscale ACL as a second gate. Anything that connects from an allowed address can launch Claude Code and Codex workers.
- **Workers ask; they never decide** user-visible behaviour, material questions or forced locks. Risky tool calls go to the user as approval cards.
- **Brain never runs sudo.** Keeping the Mac awake with the lid closed (`pmset`) is a manual user step.

---

## Appendix A — hook scripts (verbatim)

Copied from the repo `hooks/` folder. The scripts assume the repo lives at `~/Projects/central-brain`; edit the paths if it lives elsewhere.

### `hooks/session-start.sh`

```bash
#!/usr/bin/env bash
# Injects current Brain context into every Claude Code session (ARCHITECTURE.md §52.1).
node $HOME/Projects/central-brain/dist/cli/index.js context get --current --budget 30 2>/dev/null || true
```

### `hooks/user-prompt.sh`

```bash
#!/usr/bin/env bash
# Injects a "consult Central Brain first" reminder into every user prompt (UserPromptSubmit).
# Read-only and fail-open: any error still lets the prompt through, just without the reminder.
set -u
DB="${BRAIN_DB:-$HOME/.central-brain/brain.db}"
prompt=$(jq -r '.prompt // ""' 2>/dev/null)

# Slash commands and empty prompts get no reminder.
case "$prompt" in /*|"") exit 0 ;; esac

# Same staleness rule as `brain goal current` (activity.ts staleDays): positive number, else 7.
stale_days="${BRAIN_STALE_DAYS:-7}"
if ! printf '%s' "$stale_days" | grep -Eq '^[0-9]+([.][0-9]+)?$' || \
   ! awk -v d="$stale_days" 'BEGIN { exit !(d > 0) }'; then
  stale_days=7
fi

goal=""
if [ -f "$DB" ]; then
  # query_only, not -readonly: -readonly cannot open a WAL database when no other
  # connection holds its -shm file, which silently dropped the goal line.
  goal=$(sqlite3 -cmd "PRAGMA query_only=ON" "$DB" \
    "SELECT id || ' (' || status || '): ' || title FROM goals
     WHERE status IN ('LOCKED','PLANNING','EXECUTING','VERIFYING','BLOCKED')
       AND julianday('now') - julianday(updated_at) <= $stale_days
     ORDER BY updated_at DESC LIMIT 1;" 2>/dev/null)
fi

if [ -n "$goal" ]; then
  goal_line="Active Brain goal: $goal. If this prompt belongs to it, continue it (brain_goal_resume); otherwise treat it as new work."
else
  goal_line="No active Brain goal."
fi

msg="Central Brain first: before acting, run brain_context_search on this prompt (brain_failure_search for errors) to recall prior decisions, fixes, preferences and the target project's path. If this prompt will change anything (files, config, git commit/merge/push, deploys, infra), create a goal and run brain_goal_intake before the first change, then stay inside its locked scope (deploys/pushes need explicit user OK). Read-only prompts: search only. Fall back to the default approach only if Brain has nothing relevant or is unavailable, and say so. $goal_line"

jq -n --arg ctx "$msg" '{hookSpecificOutput: {hookEventName: "UserPromptSubmit", additionalContext: $ctx}}'
```

### `hooks/stop.sh`

```bash
#!/usr/bin/env bash
# Reminds the agent to persist pending Brain state before the session ends or compacts (ARCHITECTURE.md §52.1).
echo "Central Brain: before finishing, persist pending state — record decisions (brain decision add), observations (brain observe), learnings (brain learning add), update work-unit statuses, and verify/complete the active goal if its criteria are met."
```

## Appendix B — `bin/` launchers (verbatim)

### `bin/brain.js`

```js
#!/usr/bin/env node
import('../dist/cli/index.js');
```

### `bin/brain-claude`

```bash
#!/usr/bin/env bash
# Launch Claude Code Brain-recommended model (ARCHITECTURE.md §12.1).
MODEL=$(node $HOME/Projects/central-brain/dist/cli/index.js model recommend 2>/dev/null \
  | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{process.stdout.write(JSON.parse(s).model)}catch{process.stdout.write('sonnet')}})")
exec claude --model "${MODEL:-sonnet}" "$@"
```

## Appendix C — global `~/.claude/CLAUDE.md` block (verbatim)

Copied from the user's global `~/.claude/CLAUDE.md` (the section that starts with "Central Brain — first choice for EVERY prompt"). The other sections of that file are unrelated to Brain and are not included.

````markdown
# Central Brain — first choice for EVERY prompt (all projects)

Central Brain (`/Users/pankaj/Projects/central-brain`) is the durable memory and work ledger for every project: goals, contracts, decisions, failures + fixes, learnings, and registered projects with their paths. Tools: `mcp__central-brain__brain_*` (CLI fallback: `node /Users/pankaj/Projects/central-brain/dist/cli/index.js …`). The SessionStart hook injects the current Brain context.

**Brain first, default approach as fallback.** For every user prompt, go through Brain before anything else. Only fall back to the normal approach when Brain has nothing relevant or is unavailable (see Fallback). "It's a small task" is not a reason to skip Brain.

**1. Every prompt — consult Brain first (before reading code, asking the user, or answering):**
- `brain_context_search` with the prompt's key terms (add `brain_failure_search` for any error/bug). This also finds which registered project/path the prompt is about.
- Use what it returns: prior decisions, known fixes, user preferences, the project's path.
- If there is an active goal (`brain_goal_current`) that the prompt belongs to, continue it (`brain_goal_resume`) instead of starting over.

**2. Any prompt that will change something — files, code, config, schema, dependencies, git history (commit/merge/push), deploys, infrastructure, external accounts — goes through a goal before the first change:**
- `brain_goal_create` → `brain_goal_intake`. Fill contract gaps yourself when the answer is discoverable; ask the user only the remaining *material* questions, **in one batch**. Record answers with `brain_question_answer` (`as` to turn them into contract lines), set `brain_goal_set` risk (`LOW|MEDIUM|HIGH|IRREVERSIBLE`), then `brain_goal_lock` — never `force` without a real reason.
- **Contract shape (enforced at lock):** each success criterion states **one** claim and carries a `verifyMethod` (`test|command|api|inspection|manual`); tag contract lines with `coverage` or answer the `review:coverage` question; link the goal to its project (`brain_goal_link_project`) and acknowledge every applicable principle (`brain_principle_ack`: `honoured`, or `exception` with a reason). Before `brain_goal_start`, create work units that `serves` every required criterion.
- **Behaviour choices belong to the user.** Intake always asks the `review:behaviour` question. Before answering it, list every choice a user would notice — thresholds, defaults, limits, data or history that disappears or changes, side effects on existing users/data — and put them to the user (in the same single batch). Record *their* decision as the answer (`as: constraint` where it binds the implementation). Answer "none" yourself only when nothing user-visible changes (pure refactor, internal tooling).
- **Stay inside the locked scope.** Anything outside it — especially deploys, pushes, data deletion, production changes — needs the user's explicit OK first, even if it looks like the natural next step.
- Read-only prompts (questions, explanations, code reading, status checks) don't need a goal — step 1 only.

**3. While working:** record significant decisions (`brain_decision_add`), failures and their fixes (`brain_failure_record` → `brain_failure_solution_add` with `verdict: verified` plus a `reproduction` note saying how the original symptom was re-checked — tests alone are `partial` and do not resolve it), and reusable learnings (`brain_learning_add`). Before re-solving an error, `brain_failure_search` it.

**4. Finish:** complete the work units, then record a verification per success criterion (`brain_verification_record` with `verdict` and real evidence in `actualResult`, `verificationType` = the criterion's verify method; `partial` never counts), run `brain_goal_converge` until it reports converged, then `brain_goal_complete` (`force` only with a reason). If a new fact about a project/system was learned, store it (`brain_knowledge_add`, narrowest scope). Never store secrets — reference env var / credential names.

**Fallback — use the default approach (and say so in one line) when:**
- Brain returns nothing relevant for a read-only prompt → answer normally.
- Brain tools are missing or erroring (MCP not connected, CLI fails) → do the work normally, tell the user Brain was unavailable, and don't pretend anything was recorded.
- Brain reports a pending schema update → tell the user to run `brain migrate`; never run it silently. Read-only Brain use can continue.
- The user explicitly says to skip Brain for this prompt.

````
