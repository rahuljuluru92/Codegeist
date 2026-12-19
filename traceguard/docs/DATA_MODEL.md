# TraceGuard data model

TraceGuard has to work on a judge's brand-new Jira site with **no setup**. So it
uses only things every Jira Cloud project already has: standard issue types,
labels, issue links, fix versions and issue properties. Nothing requires an
admin to create custom issue types or fields.

## Scope

| Concept | Stored as |
|---|---|
| Product / device software | One Jira project (the page TraceGuard is opened from) |
| Release | A Jira **fix version** (e.g. `CGM-App 4.2.0`) |

## Artifacts (all are ordinary issues, any non-subtask issue type)

People do not type these labels: the TraceGuard panel on each issue sets them. They are ordinary Jira labels, so
bulk edit, automation rules and imports can set them too.

| Role | Label | Notes |
|---|---|---|
| Software requirement | `tg-requirement` | Safety class from a label (below) |
| Verification test | `tg-test` | Result derived from status + label |
| Risk control measure (ISO 14971) | `tg-risk-control` | Must be verified by a passing test |
| Demo marker | `tg-demo` | Only on issues the demo loader created |

**Software safety class** (IEC 62304 concept): label `tg-class-a`, `tg-class-b`
or `tg-class-c`. A requirement with no class label is **treated as class C**
and flagged, because unclassified software should be handled at the highest
class until someone classifies it.

**Test result:**
- `failed`: the test has label `tg-test-failed`
- `passed`: its status category is *Done* (and it isn't labelled failed)
- `not run`: anything else

## Trace links

Any Jira issue link between two artifacts counts, whatever the link type
("Relates", "Blocks", "Tests"…). The role of each end comes from its label.
That keeps TraceGuard working with whatever link types a site has.

## Approvals

When a reviewer approves a requirement in TraceGuard, the app writes the issue
property `traceguard-approval` on it:

```json
{
  "approvedBy": "<accountId>",
  "approvedAt": "2026-12-14T10:00:00Z",
  "contentHash": "<sha256 of summary + description>",
  "safetyClass": "C"
}
```

If the requirement's summary or description changes afterwards, the hash no
longer matches and the approval is reported as **stale**. The same happens when
its safety class changes, so nobody can lower the class of an approved
requirement unnoticed. That is the "someone edited the requirement after
sign-off" problem auditors look for. Approvals without a `safetyClass` (written
before it was recorded) are checked on their text only.

## Tests created by the Rovo agent

Rovo shows the user the test the agent wrote and creates nothing until they
click **Confirm selected**. `create-verification-test` then creates one issue in
the requirement's project, labelled `tg-test`, with the requirement's fix
versions and a "Relates" link to the requirement (or risk control). It uses the
first of these issue types the project has: Test, Test Case, Task, Story. If the
project does not allow a release on new issues, the test is created without one,
and the link still puts it in scope. A new test counts as *not run*. If the
requirement already links to a test with the same summary, nothing is created.

## Gap rules

| Code | Applies to | Condition | Severity |
|---|---|---|---|
| `NO_TEST` | requirement | no linked test | critical (B/C), major (A) |
| `TEST_FAILED` | requirement | a linked test failed | critical |
| `TEST_NOT_RUN` | requirement | tests linked, none passed, none failed | major |
| `NO_RISK_CONTROL` | requirement | class B/C with no linked risk control | critical (C), major (B) |
| `NO_APPROVAL` | requirement | no approval | critical (C), major (A/B) |
| `STALE_APPROVAL` | requirement | approved, then text or safety class changed | major |
| `UNCLASSIFIED` | requirement | no class label (treated as C) | minor |
| `RISK_CONTROL_UNVERIFIED` | risk control | no linked passing test | major |
| `ORPHAN_TEST` | test | not linked to any requirement or risk control | minor |

**Release verdict:** `BLOCKED` if any critical gap, `AT_RISK` if any major gap,
otherwise `READY`.

**Traceability %:** share of requirements with no critical or major gap.

TraceGuard **helps reviewers find missing evidence**. It does not certify
compliance with IEC 62304, ISO 14971 or any regulation.

## Demo dataset

The "Load demo data" button creates a fictional continuous-glucose-monitor
companion app release, `CGM-App 4.2.0`: requirements, tests and risk controls
with a deliberate mix of complete traces and gaps (a failed test, a missing
risk control, an approval made stale by a later edit, an orphan test, an
unclassified requirement). Every demo issue carries the `tg-demo` label, and
loading twice does not create duplicates.
