# ContextBridge MCP

ContextBridge gives AI coding agents such as Claude Code the business context behind the code they change, and checks their work against it.

A Jira story is rarely the whole truth. The acceptance criteria say one thing. A comment from last week changes a number. A decision on a linked spike rules out an approach, and the parent epic adds a performance budget. A coding agent that reads only the story builds the old version.

ContextBridge is a Forge app for Jira with three MCP tools:

| Tool | What it does |
| --- | --- |
| `get-work-context` | Puts together one brief for a work item: its acceptance criteria (AC-n), the decisions recorded on it and on linked items (D-n, oldest first so ids stay stable), requirements from its parent and linked items (R-n), what is out of scope, open blockers, and the conflicts between them. Criteria that a newer decision changed or replaced are marked, for example `AC-1 [AMOUNT CHANGED by D-3 to 30 minutes]`. |
| `check-implementation` | Checks an implementation plan or a `git diff` against the current criteria and decisions. Lists criteria that are missing, partly covered or contradicted, decisions the change goes against, linked requirements it breaks and possible out-of-scope work, with file and line, and says which side of each conflict the change follows. |
| `record-decision` | Writes a decision made while coding back to the work item as a native Jira decision, so the team and the next agent see it. |

Atlassian's own MCP server already reads Jira issues. ContextBridge adds two things on top: it **reconciles** what the story, its comments and its linked items say, and it **checks** the agent's plan or diff against the result.

The same information is shown to people in Jira: a **ContextBridge** panel on every work item shows what an agent will see and can check a pasted plan or diff.

An open [Agent Skill](skills/contextbridge/SKILL.md) tells coding agents when to call each tool: get the context before planning, check the diff before finishing, and record only the decisions the user confirms.

## How it works

- Everything runs on Atlassian (Forge, Runs on Atlassian eligible). ContextBridge stores nothing and calls no outside service or AI model. The assembly and the check are deterministic code, covered by unit tests.
- It reads Jira **as the user who calls the tool**, so an agent sees only what that person can see. If Forge cannot act as the user (a known gap for MCP calls from users who have never opened the app in Jira), it reads as the app and keeps only the work items the user may browse, using Jira's permission check; restricted comments are left out.
- **Criteria** come from "Acceptance criteria" (and similar) headings, lists, task lists, tables and Given/When/Then scenarios in the description, and from custom fields named like "Acceptance criteria".
- **Decisions** come from Jira's native decision items, lines that start with `Decision:`, `Decided:` or `Agreed:`, "Decision" sections, decision-type work items, and comments on the item and its linked items.
- **Conflicts** are found between statements that give different amounts for the same thing (15 vs 30 minutes) or where one forbids what the other requires. When the newer side is a decision that says it replaces the older one, ContextBridge marks the older statement as out of date.
- **The check** reads a unified diff (or a plan in prose), matches the terms, amounts and exact texts of each criterion and decision, and points at the lines. It cannot prove behaviour; it says so and asks for tests.

## Testing instructions for judges

You need a Jira Cloud site **with Rovo**, where you are a site admin. Rovo is needed only for the MCP tools; the Jira panel works without it. For the MCP part you also need Claude Code ([setup guide](https://code.claude.com/docs/en/setup)) or another MCP client.

The code, the sample diffs and the demo kit are in the `contextbridge` folder of the public repository <https://github.com/rahuljuluru92/Codegeist>.

### 1. Install

1. Open the [ContextBridge installation link](https://developer.atlassian.com/console/install/749269a2-f8c2-4539-adc1-f128336be9a8?signature=AYABeFyCerLcHsA78mEry5DxTL8AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBJs0xSE%2BhhCBfD7f8GYvQyQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNg7FkLMl8nuxVN3WAIBEIA7xTBkkLbDbg3jJJerzX7FQPP5acWl7yb8yfQuzjyci9oX1Il%2F3Glw7RaPCqCmdnRdRr7woxXBK5oTgXEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHV7UpStoG8777W3EIdO25sAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwl61nntj5bz1Bv1vAgEQgDsIcvgcW77vxE4V0uTOi8tlo7wEteyUuaHxwIwTXOVXqnKJ6NlsHtojAPkBBOhkAGEcXLfJwOC7zaiJpgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZsdPUc3NKu6%2FF2cfSLZkx4AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzidYqZyPlubvqHriICARCAO3%2Fs9kA37FPiglP2acfWPzQXUtc%2FqUGFOYFlzVsKHHItIUgX8g6tea3US7Gm6JF%2B6EAxLsE9ujVep6gPAgAAAAAMAAAQAAAAAAAAAAAAAAAAAORqu3YHxNQNpJVwgFuKx2L%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIkgFz1fNcShI6o5ha7X9gHE8egN3DVisBiLldnZP04UYA5Oy8t%2BFC5YSr%2BPJAeesJum35d9jpdTKVosQlPGTG4h3s%3D&product=jira).
2. Select **Get app**. In **Choose a site**, pick your site (only sites where you are an admin are listed), then select **Install**. ContextBridge is added to Jira.

### 2. Load the demo data

1. In Jira, create a new space: **Spaces → Create space → Scrum** (team-managed is fine), named for example "ContextBridge Demo", with the key **CBD** so that the keys in these steps match yours.
2. In the space, open the **ContextBridge** tab (it may be under **More**).
3. Select **Load demo data**. ContextBridge creates five linked work items: an epic, the story "Lock accounts after repeated failed sign-ins", a spike, a bug and a blocking task. The story's own text is out of date in two places: two later decisions, in its comments, changed the lockout from 15 to 30 minutes and removed the "attempts remaining" message.

### 3. See it in Jira (no coding agent needed)

1. Open the story (the page shows its key, for example `CBD-2`).
2. In the right-hand column, open the **ContextBridge** panel.
   - **What the agent sees** lists the criteria with AC-1 marked "now 30 minutes (D-3)" and AC-4 "replaced by D-2", the decisions newest first, the conflicts, and the linked work.
   - **Check a plan or diff**: open [naive.diff](https://raw.githubusercontent.com/rahuljuluru92/Codegeist/main/contextbridge/demo-kit/samples/naive.diff), a change built from the story text alone. Copy all of it, paste it into the box and select **Check**. The verdict is *Conflicts with the work item*: AC-1 is contradicted (15 minutes at `src/auth/lockout.ts:4`) and D-2 is possibly violated (the attempts-remaining message at `src/auth/signin.ts:18`). Then do the same with [informed.diff](https://raw.githubusercontent.com/rahuljuluru92/Codegeist/main/contextbridge/demo-kit/samples/informed.diff), built with the full context: every current criterion is covered.

### 4. Connect Claude Code (or any MCP client)

1. **Turn on the tools** (once per site, needs a site or org admin):
   1. Go to [admin.atlassian.com](https://admin.atlassian.com) and select your organization.
   2. In the sidebar, select **Apps**, then **Sites**, then your site, then **Connected apps**.
   3. Search for **contextbridge** and select **View app details**.
   4. Scroll to the bottom. Under **Tools**, "Expose tools to MCP-compatible apps" says Disabled. Select **Enable tools**, then **Enable**. (If the page has a **Tools** tab instead, turn on all three tools there.)
2. **Add the server** in a terminal:

   ```bash
   claude mcp add --transport http contextbridge https://mcp.atlassian.com/forge/749269a2-f8c2-4539-adc1-f128336be9a8
   ```

3. Sign in: run `claude mcp login contextbridge` (or start Claude Code, type `/mcp`, select **contextbridge** and choose **Authenticate**). In the browser, sign in, choose your site and approve. In Claude Code, `/mcp` now shows **contextbridge** as connected, with three tools.
4. Ask Claude Code, using your story's key:

   > Use ContextBridge to get the work context for CBD-2 and tell me what I must build.

   Then, in a repository with a change:

   > Run ContextBridge check-implementation for CBD-2 with my current git diff.

5. To try `record-decision`, create a task in the space that is not linked to the story, then ask Claude Code, using the task's key (CBD-6 here):

   > Use ContextBridge to record on CBD-6 the decision: Store lockout state in Redis, not in memory. Reason: the service runs on several instances.

   The decision appears on the task as a comment with a Jira decision, and `get-work-context` for the task now lists it as D-1.
6. Optional: install the [ContextBridge skill](skills/contextbridge/SKILL.md), so that Claude Code follows this workflow without being told: it gets the context before planning, checks its diff before finishing and records only the decisions you confirm. For all your projects:

   ```bash
   mkdir -p ~/.claude/skills/contextbridge
   curl -fsSL https://raw.githubusercontent.com/rahuljuluru92/Codegeist/main/contextbridge/skills/contextbridge/SKILL.md -o ~/.claude/skills/contextbridge/SKILL.md
   ```

   For one repository, save it as `.claude/skills/contextbridge/SKILL.md` in that repository instead. The skill uses the open [Agent Skills](https://agentskills.io/specification) format, so other agents that read skills can use it too.

### 5. The comparison from the video (optional)

[`demo-kit/`](https://github.com/rahuljuluru92/Codegeist/tree/main/contextbridge/demo-kit) has a small sign-in service and hidden acceptance tests that encode what the team last decided. Run the same coding task twice, once with only the story text and once with ContextBridge, then score both runs. Its README has the steps.

## Privacy and data

ContextBridge reads Jira work items, comments, links and fields with the permissions of the person using it, assembles them in memory for one request, and returns the result to that person's client. It stores no Jira data, has no database, and sends nothing outside Atlassian. It writes only when asked: `record-decision` adds a comment, and **Load demo data** adds the demo work items. Its logs hold error messages only (they may name a work item key), never work item content. The full policy is in [PRIVACY.md](https://github.com/rahuljuluru92/Codegeist/blob/main/contextbridge/PRIVACY.md).

## Development

The app is TypeScript on the `nodejs22.x` Forge runtime.

```bash
npm install
npm test          # vitest: assembly, checking, Jira reading and demo data
npm run typecheck
npm run lint      # forge lint
npm run show      # prints the context brief and a check report for the demo data
```

Deploy and install:

```bash
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
```

| Path | Contents |
| --- | --- |
| `src/core/` | Extraction, assembly, conflict detection, the check and the Markdown rendering. No Jira calls; all unit-tested. |
| `src/jira/` | Reading work items and everything linked to them, and the permission-checked fallback. |
| `src/mcp/actions.ts` | The three MCP tools. |
| `src/resolvers/`, `src/frontend/` | The Jira project page and work item panel (UI Kit). |
| `src/demo/` | The demo scenario and "Load demo data". |
| `demo-kit/` | The sample repository, hidden acceptance tests and sample diffs for the comparison. |
| `skills/contextbridge/` | The Agent Skill that tells coding agents when to call each tool. |

## Limits

- The check is a static comparison of text, amounts and exact strings. It points at likely gaps; it does not run code.
- Up to 20 linked items are read per request, and the latest 100 history entries are used to date edits.
- Rovo MCP and its external clients are in Preview on Atlassian's side.

## License

ContextBridge, its Agent Skill and the demo kit are released under the [MIT License](LICENSE).
