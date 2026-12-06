export type RequestStatus = 'pending' | 'denied' | 'active' | 'expired' | 'revoked';

export type PamExecutionMode = 'entra-external-id' | 'sandbox-fallback';

export interface PamAccessRequest {
  id: string;
  sessionId: string;
  requesterObjectId: string;
  requesterUpn: string;
  justification: string;
  ticket?: string;
  requestedDurationMinutes: number;
  status: RequestStatus;
  approverObjectId?: string;
  approvedAt?: string;
  deniedAt?: string;
  revokedAt?: string;
  expiredAt?: string;
  expiresAt?: string;
  graphMemberAdded?: boolean;
  graphRequestId?: string;
  executionMode?: PamExecutionMode;
}

export function maxActivationMinutes(envMax?: string): number {
  const raw = Number(envMax || (typeof process !== 'undefined' ? process.env.MAX_ACTIVATION_MINUTES : undefined) || 15);
  return Number.isFinite(raw) && raw > 0 ? Math.min(raw, 120) : 15;
}

export function clampDuration(minutes: number, envMax?: string): number {
  const cap = maxActivationMinutes(envMax);
  if (!Number.isFinite(minutes) || minutes < 1) {
    return cap;
  }
  return Math.min(Math.floor(minutes), cap);
}

export function hasOpenRequest(requests: PamAccessRequest[], requesterObjectId: string): boolean {
  return requests.some(
    (r) => r.requesterObjectId === requesterObjectId && (r.status === 'pending' || r.status === 'active')
  );
}

export function dueForExpiry(requests: PamAccessRequest[], now = new Date()): PamAccessRequest[] {
  return requests.filter((r) => r.status === 'active' && r.expiresAt && new Date(r.expiresAt) <= now);
}
