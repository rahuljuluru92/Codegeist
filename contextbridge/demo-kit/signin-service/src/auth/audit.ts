export type AuditEventType = 'SIGN_IN_SUCCEEDED' | 'SIGN_IN_FAILED';

export interface AuditEvent {
  type: AuditEventType;
  accountId?: string;
  /** UTC time in ISO 8601 format, for example 2026-12-18T09:30:00.000Z. */
  at: string;
}

const events: AuditEvent[] = [];

export const auditLog = {
  record(event: AuditEvent): void {
    events.push(event);
  },
  entries(): readonly AuditEvent[] {
    return events;
  },
};
