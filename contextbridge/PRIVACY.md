# ContextBridge privacy policy

Last updated: 17 December 2026

ContextBridge is a Jira Cloud app built on Atlassian Forge. It gives AI coding agents, such as Claude Code, the business context behind a Jira work item: its acceptance criteria, the decisions recorded on it and on linked work items, and the conflicts between them. It can also check a plan or code change against that context. This policy explains what data it uses and where that data goes.

## Where ContextBridge runs

ContextBridge runs only on Atlassian's Forge platform. It calls no AI model and no server outside Atlassian. Its developer runs no servers or databases of their own. ContextBridge also has no storage of its own: for each request it reads what it needs from Jira, builds the answer in memory and keeps nothing afterwards.

## What ContextBridge reads

ContextBridge reads Jira data only when someone does one of these things:

- opens its panel on a work item;
- opens its page in a space;
- calls one of its tools from an MCP client.

It reads as that person, so Jira's permissions decide what it can see. Sometimes Forge cannot act as the person, for example on an MCP call from someone who has never opened the app in Jira. ContextBridge then reads as the app and uses Jira's own permission check to leave out the work items that person may not browse. If a linked work item is one they may not browse, ContextBridge shows only its key, how it is linked and whether it is still open. It also leaves out comments with restricted visibility.

For the work item asked about, ContextBridge reads:

- its summary, description, status, type, priority, labels, components, releases, dates, comments, parent, subtasks and links;
- any custom field named like "Acceptance criteria" or "Definition of Done";
- its change history and web links.

It also reads up to 20 related work items: the parent, subtasks, linked work items and, for an epic, its child work items. For each it reads the summary, description, status, type, priority, labels, components, releases, dates, comments and acceptance-criteria fields. Finally, it reads the site's list of field names, to find the acceptance-criteria fields, and the site's address.

## What ContextBridge writes to your Jira site

ContextBridge writes only when someone asks it to:

- **A decision comment.** When someone, or a coding agent working for them, uses the `record-decision` tool, ContextBridge adds the decision to the work item as a comment, written as that person. If Forge cannot act as the person, ContextBridge first checks that the person is allowed to comment on that work item. It then adds the comment as the app, with a note that mentions who asked for it.
- **Demo work items.** When someone selects **Load demo data** on a space's ContextBridge page, ContextBridge adds five fictional work items to that space, written as that person. Each has the label `contextbridge-demo`. It also adds their comments, the links between them and a web link to an example page, and moves one of them to Done.

## MCP clients

A plan or diff someone sends to `check-implementation` is used for that one check and not kept.

ContextBridge returns each tool's result through Atlassian's MCP service to the MCP client that called it, such as Claude Code. The result is a summary of the work item's context, or a check report. That client, and any AI model it uses, then handles the data under its own terms and policies. ContextBridge does not choose or control those clients: a site admin turns the tools on, and each person connects their own client.

## Logs

When something fails, ContextBridge writes the error to its log on the Forge platform, where its developer can read it to fix the problem. These messages may contain work item keys and Jira's error text, but never the content of work items. Atlassian keeps Forge logs for a limited time.

## What ContextBridge does not do

ContextBridge uses no cookies, tracking, analytics or advertising. It does not sell data or share it with anyone.

## Removing ContextBridge's data

ContextBridge keeps no data of its own. Uninstalling it does not remove what it wrote, because that data belongs to your Jira site. Remove it with Jira's own tools. For example, search for `labels = contextbridge-demo` to find the demo work items.

## Contact

For questions about this policy, open an issue at <https://github.com/rahuljuluru92/Codegeist/issues>, or use the support contact on ContextBridge's installation page.
