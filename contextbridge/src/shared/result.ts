/** What every resolver returns, so the UI can show Jira's own error messages. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** What the project page needs to show the connection steps. */
export interface Setup {
  mcpUrl: string;
  environment: string;
  siteUrl?: string;
}
