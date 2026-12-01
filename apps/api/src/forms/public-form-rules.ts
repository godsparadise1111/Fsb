import { createHash } from 'node:crypto';

export type LinkState = 'OPEN' | 'NOT_OPEN' | 'CLOSED' | 'FULL' | 'REVOKED';

export interface LinkRow {
  isActive: boolean;
  revokedAt: Date | string | null;
  opensAt: Date | string | null;
  closesAt: Date | string | null;
  maxSubmissions: number | null;
  submissionCount: number;
}

const asTime = (value: Date | string | null): number | null => (value === null ? null : new Date(value).getTime());

/** Where a public link stands right now. Revocation beats everything; a full link is reported as FULL even after it closes. */
export function linkState(row: LinkRow, now: Date = new Date()): LinkState {
  if (!row.isActive || row.revokedAt !== null) return 'REVOKED';
  if (row.maxSubmissions !== null && row.submissionCount >= row.maxSubmissions) return 'FULL';
  const opens = asTime(row.opensAt);
  const closes = asTime(row.closesAt);
  if (opens !== null && opens > now.getTime()) return 'NOT_OPEN';
  if (closes !== null && closes <= now.getTime()) return 'CLOSED';
  return 'OPEN';
}

/** Public tokens are 32 random bytes in base64url (43 characters); anything else is rejected before touching the database. */
export function isValidPublicToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

export function hashPublicToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Salted, truncated hash so per-IP limits work without storing the visitor's address. */
export function hashClientIp(ip: string | undefined, salt: string): string | null {
  if (!ip || ip === 'unknown') return null;
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}

export function publicIpLimitPerHour(raw: string | undefined = process.env.FSB_PUBLIC_FORM_IP_LIMIT_PER_HOUR): number {
  const value = Number(raw ?? 5);
  return Number.isInteger(value) && value >= 1 && value <= 1000 ? value : 5;
}

export interface PublicFormSchemaView { fields: unknown[]; rules: unknown[] }

/** Only what a visitor needs to render and fill the form; designer-only keys never leave the server. */
export function publicSchemaView(schema: Record<string, unknown>): PublicFormSchemaView {
  return {
    fields: Array.isArray(schema.fields) ? schema.fields : [],
    rules: Array.isArray(schema.rules) ? schema.rules : [],
  };
}
