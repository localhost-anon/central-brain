# Contributing to Central Brain

Thanks for helping. Two things come first: Brain data stays on the user's
machine, and a goal never completes without real evidence.

## Before you start

- **Bugs:** open an issue with the bug form. Do not post your `brain.db`,
  tokens or private goals.
- **Features and behavior changes:** open an issue first, so we agree on the
  idea before you write code.
- **Security problems:** do not open an issue. Read [SECURITY.md](SECURITY.md).
- Small fixes (typos, docs, an obvious bug) can go straight to a pull request.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

CI uses Node.js 24. The prompt-hook tests also need `jq` and `sqlite3`.

```bash
git clone https://github.com/<you>/central-brain.git
cd central-brain
npm ci
npm run build
npm test
```

The first test run downloads a small embedding model to
`~/.central-brain/models`.

When you try the CLI by hand, set `BRAIN_DB` to a temporary file. Without it,
the CLI uses your real database at `~/.central-brain/brain.db`.

## Rules for code

Read [ARCHITECTURE.md](ARCHITECTURE.md) for the design. The short version:

- **Local first:** no new external service without an agreed issue.
- **Secrets:** never store or commit secrets. Refer to them by name.
- **Schema changes:** edit the schema, then run `npm run db:generate`. Do not
  edit a migration that is already on `main`.
- **Tests:** new logic gets a test in `tests/` (Vitest). Tests use a temporary
  database, never the real one.

## Pull requests

1. Fork the repo and create a branch from `main`.
2. Keep one change per pull request.
3. Run `npm run build` and `npm test`, and fill in the checklist.
4. For UI changes, add screenshots at desktop and phone size.

Every pull request runs these checks:

| Check | What it runs | Required to merge |
|---|---|---|
| Build and tests | `npm run build` and `npm test` | Yes |
| Secret scan (gitleaks) | gitleaks over the branch history | Yes |
| CodeQL | Code scanning for JavaScript and TypeScript | No |

The maintainer reviews every outside pull request and merges it with a squash
merge. Checks for an outside contributor start after the maintainer approves
the run.

## License

By contributing, you agree that your work is released under the
[MIT License](LICENSE).
