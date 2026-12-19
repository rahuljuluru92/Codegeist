# TraceGuard

Audit readiness and requirements traceability for medical device software teams, built on Atlassian Forge.

TraceGuard reads requirements, verification tests, risk controls and approvals from Jira, traces them to each
other, and tells a release reviewer what evidence is missing before an audit or a release decision.

- **Release dashboard** (project page): the verdict, traceability percentage, every gap and the full trace matrix.
- **Issue panel** (on every work item): set its role and safety class, see what evidence it is missing, approve it.
- **Rovo agent**: answers the same questions in natural language, cites the Jira issue keys behind every answer, and
  creates a missing verification test linked to its requirement.

TraceGuard helps reviewers find missing evidence. It does not certify compliance with IEC 62304, ISO 14971 or any
regulation.

## What is in here

| Path | What it does |
|---|---|
| `manifest.yml` | Forge modules: Jira project page, issue panel, Rovo agent, three Rovo actions |
| `src/engine/` | Pure rule engine (no Forge imports) and Jira-to-artifact mapping, with unit tests |
| `src/jira/client.ts` | Reading Jira: the release report and a single issue's trace |
| `src/jira/evidence.ts` | Changing Jira, always as the current user: classify, approve, create a linked test |
| `src/demo/` | The fictional "CGM-App 4.2.0" demo release and the one-click loader |
| `src/resolvers/` | Backend for the project page and issue panel, and the issue panel's status badge |
| `src/rovo/actions.ts` | Backend for the Rovo agent's actions |
| `src/frontend/index.tsx` | UI Kit dashboard: verdict, traceability %, gap list, trace matrix, approvals |
| `src/frontend/issue-panel.tsx` | UI Kit issue panel: role, safety class, missing evidence, approval |
| `src/jira/fakeJira.ts` | In-memory Jira the tests run against, including the demo loader and Rovo actions |
| `docs/DATA_MODEL.md` | Labels, links, approval property and every gap rule |
| `PRIVACY.md` | Privacy policy. `docs/privacy.html` is the same text as the web page linked from the installation page |

## Develop

```bash
npm install          # .npmrc sets legacy-peer-deps to avoid an npm 10 resolver bug
npm test             # rule engine, demo loader, Jira writes and Rovo actions
npm run typecheck
```

## First deploy

Use Node.js 22 (Forge does not support Node 23).

```bash
npm install -g @forge/cli@latest
forge login          # needs an Atlassian API token
forge register       # replaces the placeholder app id in manifest.yml
forge deploy
forge install        # choose Jira and your developer site
```

Then open any company-managed Jira space, add **TraceGuard** to its tab bar as in step 2 below, open it and click
**Load demo data**.

## Testing notes for judges

Needs a Jira Cloud site. Steps 7 and 8 also need Rovo to be enabled on it; everything else works without Rovo.

1. Install TraceGuard on a Jira Cloud site with the installation link.
2. Open any company-managed software space (or create an empty Kanban one). In the space's tab bar click
   **+** (Add to navigation), scroll to **Apps**, choose **TraceGuard** and click **Add to navigation**.
   Then open the **TraceGuard** tab (in a narrow window it may be under **More**).
3. Click **Load demo data**. It creates 30 issues for a fictional glucose monitor app release
   (`CGM-App 4.2.0`), all labelled `tg-demo`. Clicking it again does not create duplicates.
4. The release shows as **Blocked** with 50% traceability and 10 gaps: a failed alarm test, a requirement with no
   test, a class C requirement with no risk control, an approval made stale by a later edit, and more.
5. Open **Traceability matrix** and click **Approve** on "Sync readings to the cloud within 5 minutes when online".
   Traceability rises to 58%. The release stays **Blocked** until its critical gaps are fixed.
6. Use your own data: open any work item and expand **TraceGuard** in the right-hand column. Set its role to
   **Software requirement** and pick a safety class. The panel lists the evidence it is missing, and the badge next to
   **TraceGuard** shows the number of gaps even while the panel is collapsed. Link tests and risk controls with Jira's
   own work item links.
7. Open the requirement "Escalate an unacknowledged urgent low alert to the emergency contact after 15 minutes", which
   has no test, and click **Create test with Rovo** in its TraceGuard panel. Rovo opens with the request already sent
   and shows the test the agent wrote for review. Click **Confirm selected**. The test is created in the same space and
   release (as a Task in a new Kanban space, which has no Test work type), linked to the requirement, and the panel
   updates by itself within a few seconds.
8. Open Rovo chat, search the agent list for **TraceGuard Audit Assistant** and ask "Is CGM-App 4.2.0 in project
   KEY ready for an internal audit?", using your space's key. The answer has the same verdict, percentage and gaps as
   the dashboard (click **Refresh** there if it was open during step 7), with the issue key for each gap.
