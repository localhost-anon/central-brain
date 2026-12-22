# Security policy

Central Brain stores private work history and can start Claude workers on your
machine, so we treat security reports as urgent.

## Report a problem

**Do not open a public issue.** Report privately on GitHub:

1. Open the [Security tab](https://github.com/localhost-anon/central-brain/security).
2. Choose **Report a vulnerability**.

Include the steps to reproduce, what an attacker gains, and the affected part
(CLI, MCP server, hooks, web UI or workers). Test only on your own machine.

## What to expect

- A first reply within 7 days.
- A fix or a plan within 30 days for confirmed problems.
- Credit in the advisory, if you want it.

## Supported versions

Only the latest commit on `main` gets fixes.

## In scope

- Getting past the web UI's address allowlist, Host check or Origin check.
- Starting or controlling a worker without permission.
- Running code through content stored in the Brain or shown in the web UI.
- Leaks of the database, the ntfy token or other local files.

## Out of scope

- The web UI has no login. Any device on the address allowlist has full access;
  the README documents this.
- Problems that need an attacker who already controls your user account.
