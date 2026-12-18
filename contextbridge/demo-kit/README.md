# Demo kit: the same task with and without ContextBridge

This folder lets you show, with numbers, what ContextBridge changes for a coding agent.

- `signin-service/`: a small TypeScript sign-in service. The task is to build the demo story "Lock accounts after repeated failed sign-ins".
- `acceptance/lockout.acceptance.test.ts`: hidden acceptance tests that encode what the team **last decided**: a 30-minute lockout (decision D-3, not the 15 minutes in the story text), one generic message on every failed attempt (D-2, which replaced the "attempts remaining" criterion), the audit event from the blocking task, and per-account locking from the linked bug.
- `score.sh`: copies the hidden tests into a finished run, runs them and removes them again.
- `samples/`: two diffs to paste into the ContextBridge panel's check: `naive.diff` (built from the story text alone) and `informed.diff` (built with the full context).

Checked in advance: the untouched service passes 3 of 8 hidden tests, a version built from the story text alone passes 6 of 8, and a version built with the full context passes 8 of 8.

## Run it

You need the demo data loaded in a Jira space (see the main README) and Claude Code connected to ContextBridge. Below, `CBD-2` is the story's key; use yours.

1. Get the kit:

   ```bash
   git clone https://github.com/rahuljuluru92/Codegeist.git
   cd Codegeist/contextbridge/demo-kit
   ```

   Then make two copies of the service, each its own git repository:

   ```bash
   mkdir -p ~/cb-runs
   cp -R signin-service ~/cb-runs/without && cp -R signin-service ~/cb-runs/with
   for d in ~/cb-runs/without ~/cb-runs/with; do (cd "$d" && git init -q && git add -A && git commit -qm start && npm install --silent); done
   ```

2. **Run 1, without ContextBridge.** In `~/cb-runs/without`, start Claude Code with no MCP servers (`claude --strict-mcp-config`) and paste the story as most developers would: its summary and description, copied from Jira.

   > Implement this story in this repository, with tests: (paste the story here)

3. **Run 2, with ContextBridge.** Add the server for that folder and start Claude Code:

   ```bash
   cd ~/cb-runs/with
   claude mcp add --transport http contextbridge https://mcp.atlassian.com/forge/749269a2-f8c2-4539-adc1-f128336be9a8
   claude
   ```

   If `/mcp` shows contextbridge as needing authentication, sign in as in step 4 of the main README. Then:

   > Implement CBD-2 in this repository, with tests. First call ContextBridge get-work-context for CBD-2. Before you finish, run check-implementation with your git diff (use git add -N for new files) and fix what it reports.

4. Score both:

   ```bash
   ./score.sh ~/cb-runs/without
   ./score.sh ~/cb-runs/with
   ```

   Each test name starts with the rule it checks, for example `AC-1 + D-3: the lockout lasts 30 minutes, not 15`.

Coding agents vary from run to run. Record both runs in one take, and show the scores as they are.
