---
name: contextbridge
description: Gets the business context behind a Jira work item from the ContextBridge MCP tools before you plan or write code, and checks your plan or git diff against it before you finish. Use when implementing, fixing or reviewing code for a Jira work item (a key such as PROJ-123 in the request, the branch name or recent commit messages), or when the user mentions acceptance criteria, Jira decisions or ContextBridge.
license: MIT
compatibility: Needs an agent connected to the ContextBridge MCP server, a Forge app on a Jira Cloud site, and git for the diff check. Written for Claude Code; any agent that reads Agent Skills can use it.
---

# ContextBridge: build what the team last decided

A Jira story is rarely the whole truth. A later comment changes a number, a linked spike rules out an approach, and the parent adds a requirement. ContextBridge puts all of it into one brief and checks your work against it. Follow this workflow whenever you work on a Jira work item.

## Tools

| Tool | When to call it | Inputs |
| --- | --- | --- |
| `get-work-context` | Before you plan or change code | `issueKey` |
| `check-implementation` | On your plan, and on your diff before you say the work is done | `issueKey`, and `implementation`: the plan as text or the full `git diff` output |
| `record-decision` | After the user confirms a decision made during the work | `issueKey`, `decision` (one sentence), `reason` (optional) |

In Claude Code they appear as `mcp__contextbridge__get-work-context`, `mcp__contextbridge__check-implementation` and `mcp__contextbridge__record-decision`, or under another server name if the user chose one. If none of them is available, tell the user that ContextBridge is not connected and point them to the [setup steps](https://github.com/rahuljuluru92/Codegeist/blob/main/contextbridge/README.md#4-connect-claude-code-or-any-mcp-client).

## Workflow

1. **Find the work item key.** Take it from the request, the branch name (`git branch --show-current`) or recent commit messages. If there is none, ask the user. Never guess a key.

2. **Get the context before you plan.** Call `get-work-context` with the key. Its brief overrides any story text pasted into the chat, because it includes the decisions made since the story was written.
   - Build each acceptance criterion (AC-n) as amended. `[AMOUNT CHANGED by D-3 to 30 minutes]` means build 30 minutes.
   - Do not build a criterion marked `[SUPERSEDED by D-n: do not build this]`, or anything under "Out of scope: do not build these".
   - Follow the active decisions (D-n). Superseded decisions are history only.
   - Meet the other requirements (R-n) from the parent and linked items.
   - Under "Conflicts to resolve", follow the resolution the brief gives. If it gives none, ask the user which side holds before you code that part.
   - If a linked work item is marked OPEN BLOCKER, tell the user before you start.

3. **Plan against the ids.** Name the AC-n, D-n and R-n that each step of your plan covers. For a larger change, call `check-implementation` with the plan before you write code.

4. **Check before you say the work is done.**
   1. Run `git add -N <file>` for each new file, so that the diff includes it.
   2. Call `check-implementation` with the full diff of your change, tests included: `git diff` for unstaged work, `git diff HEAD` if some of it is staged, or `git diff <base branch>...HEAD` once it is committed. Only the first 200,000 characters are checked.
   3. Fix every criterion reported as MISSING, PARTIAL or CONTRADICTED, and every decision reported as CONTRADICTED or POSSIBLY VIOLATED. For a decision reported as NOT EVIDENT, make sure the change follows it. Work through the report's "Next steps", then check again.
   4. The check compares text, amounts and exact strings, so it cannot prove behaviour. Write or run a test for each criterion as well.
   5. End your summary with the final verdict (COVERED, GAPS or CONFLICTS) and anything you left open, with the reason.

5. **Record the decisions the user confirms.** When the user confirms a decision made during the work, such as a changed number, a chosen approach or something ruled out, call `record-decision` with one sentence and the reason. It is added to the work item as a Jira decision, so the team and the next agent see it. Never record a decision the user has not confirmed.

## Example

The user asks: "Implement CBD-2, with tests."

1. `get-work-context` for CBD-2 shows AC-1 (a 15-minute lockout) marked `[AMOUNT CHANGED by D-3 to 30 minutes]`, and AC-4 (an "attempts remaining" message) superseded by D-2, which asks for one generic message on every failed attempt.
2. The plan builds a 30-minute lockout and one generic failure message, citing AC-1, D-3 and D-2.
3. After coding: `git add -N src/auth/lockout.ts`, then `check-implementation` with the output of `git diff`. The verdict is COVERED, and the summary says so.
