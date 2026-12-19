# TraceGuard privacy policy

Last updated: 16 December 2026

TraceGuard is a Jira Cloud app built on Atlassian Forge. It checks whether a medical device software release has the
traceability evidence an audit needs. This policy explains what data it uses and where that data stays.

## Where TraceGuard runs

TraceGuard runs only on Atlassian's Forge platform. It sends no data to any server outside Atlassian, and its developer
runs no servers or databases of their own. TraceGuard has no storage of its own: everything it records is saved in your
Jira site as ordinary Jira data.

## What TraceGuard reads

TraceGuard reads Jira data only when someone opens a work item, the TraceGuard page of a space or the TraceGuard Audit
Assistant in Rovo, and always as that person, so Jira's permissions decide what it can see. It reads work items in the
space being checked (their summary, description, labels, status, links, releases and TraceGuard approval record), and
the space's releases, work types and link types.

## What TraceGuard writes to your Jira site

TraceGuard writes only when someone asks it to, and always as that person:

- **Labels** (`tg-requirement`, `tg-test`, `tg-risk-control`, `tg-test-failed`, `tg-class-a`, `tg-class-b`,
  `tg-class-c`) when someone sets a role, safety class or test result in the TraceGuard panel.
- **An approval record** (the work item property `traceguard-approval`) when someone approves a requirement. It holds
  the approver's Atlassian account ID, the time, the requirement's safety class and a fingerprint of its text, and it
  is stored on the work item in your Jira site.
- **New work items and links:** a verification test, after someone asks the TraceGuard Audit Assistant for one in Rovo
  and confirms it; and a fictional demo release with 30 work items labelled `tg-demo`, when someone clicks
  **Load demo data**.

## Rovo

When someone uses the TraceGuard Audit Assistant, TraceGuard passes Jira data to Rovo so it can answer: work item keys
and summaries, up to 3,000 characters of a work item's description, and the gaps TraceGuard found. Rovo is Atlassian's
AI service and handles that data under Atlassian's own terms and policies.

## Logs

When something fails, TraceGuard writes the error to its log on the Forge platform, where its developer can read it to
fix the problem. These messages may contain work item keys and Jira's error text. Atlassian keeps Forge logs for a
limited time.

## What TraceGuard does not do

TraceGuard uses no cookies, tracking, analytics or advertising, and it does not sell or share data with anyone.

## Removing TraceGuard's data

Uninstalling TraceGuard does not remove what it wrote, because that data belongs to your Jira site. Remove it with
Jira's own tools. For example, search for `labels = tg-demo` to find the demo work items.

## Contact

For questions about this policy, use the customer support contact shown on TraceGuard's installation page.
