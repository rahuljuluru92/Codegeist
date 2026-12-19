/** Shared by backend and frontend. Must not import Node-only modules. */
export const DEMO_VERSION = 'CGM-App 4.2.0';

/** The Rovo agent the issue panel opens. Must match the rovo:agent module in manifest.yml. */
export const AGENT = { key: 'traceguard-audit-agent', name: 'TraceGuard Audit Assistant' } as const;

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };
