import React, { useEffect, useState } from 'react';
import { LayoutGrid, X } from 'lucide-react';

export interface LabBriefModalProps {
  open: boolean;
  onClose: () => void;
  userName?: string | null;
}

type BriefTab = 'scenarios' | 'objective' | 'architecture';

function useCampusUserName(open: boolean, propUserName?: string | null): string | null {
  const [fetchedName, setFetchedName] = useState<string | null>(null);

  useEffect(() => {
    if (!open || propUserName !== undefined) return;
    let cancelled = false;
    fetch('/api/campus/me', { credentials: 'include', cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { authenticated?: boolean; name?: string | null };
      })
      .then((data) => {
        if (!cancelled && data?.authenticated && typeof data.name === 'string' && data.name.trim()) {
          setFetchedName(data.name.trim());
        }
      })
      .catch(() => {
        // Ignore when running locally or unauthenticated
      });
    return () => {
      cancelled = true;
    };
  }, [open, propUserName]);

  return propUserName !== undefined ? propUserName : fetchedName;
}

export function LabBriefModal({ open, onClose, userName }: LabBriefModalProps): React.ReactElement | null {
  const [activeTab, setActiveTab] = useState<BriefTab>('scenarios');
  const resolvedUserName = useCampusUserName(open, userName);
  const defenderName = resolvedUserName || 'You';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lab Brief"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(3px)',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '20px 16px'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '940px',
          margin: 'auto',
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-lg)',
          overflow: 'hidden'
        }}
      >
        {/* Modal Header */}
        <div
          style={{
            padding: '14px 18px',
            borderBottom: '1px solid var(--border-subtle)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            backgroundColor: 'var(--bg-canvas)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span
              style={{
                width: '28px',
                height: '28px',
                borderRadius: '6px',
                backgroundColor: 'var(--accent-primary-dim)',
                color: 'var(--accent-primary-ink)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <LayoutGrid size={15} />
            </span>
            <div>
              <h2 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)', margin: 0 }}>
                Lab Brief · Workforce Identity Lifecycle (SCIM, 15m JIT &amp; CAEP)
              </h2>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Understand the 3-role scenarios, Zero Standing Privilege objective, and self-contained architecture.
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="btn btn-sm"
            aria-label="Close Lab Brief"
            style={{ padding: '4px 8px' }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Tabs */}
        <div
          style={{
            display: 'flex',
            gap: '20px',
            padding: '0 18px',
            borderBottom: '1px solid var(--border-subtle)',
            backgroundColor: 'var(--bg-surface)',
            flexWrap: 'wrap'
          }}
        >
          <button
            type="button"
            onClick={() => setActiveTab('scenarios')}
            style={{
              padding: '11px 2px',
              border: 'none',
              borderBottom: activeTab === 'scenarios' ? '2px solid var(--accent-primary)' : '2px solid transparent',
              backgroundColor: 'transparent',
              color: activeTab === 'scenarios' ? 'var(--accent-primary-ink)' : 'var(--text-secondary)',
              fontSize: '13px',
              fontWeight: activeTab === 'scenarios' ? 700 : 600,
              cursor: 'pointer'
            }}
          >
            1. Scenarios
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('objective')}
            style={{
              padding: '11px 2px',
              border: 'none',
              borderBottom: activeTab === 'objective' ? '2px solid var(--accent-primary)' : '2px solid transparent',
              backgroundColor: 'transparent',
              color: activeTab === 'objective' ? 'var(--accent-primary-ink)' : 'var(--text-secondary)',
              fontSize: '13px',
              fontWeight: activeTab === 'objective' ? 700 : 600,
              cursor: 'pointer'
            }}
          >
            2. Objective
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('architecture')}
            style={{
              padding: '11px 2px',
              border: 'none',
              borderBottom: activeTab === 'architecture' ? '2px solid var(--accent-primary)' : '2px solid transparent',
              backgroundColor: 'transparent',
              color: activeTab === 'architecture' ? 'var(--accent-primary-ink)' : 'var(--text-secondary)',
              fontSize: '13px',
              fontWeight: activeTab === 'architecture' ? 700 : 600,
              cursor: 'pointer'
            }}
          >
            3. Architecture
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '18px', overflowX: 'hidden', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {/* Concise TL;DR Strip */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '8px',
              padding: '10px 12px',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              fontSize: '12px',
              color: 'var(--text-secondary)'
            }}
          >
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>1. Base SSO (403):</strong> Maya Lin starts with read-only Base SSO; treasury export is blocked with HTTP 403.
            </div>
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>2. 15m JIT PAM:</strong> Marcus Chen approves a time-bound 15m JIT token (+ optional Entra Graph group).
            </div>
            <div>
              <strong style={{ color: 'var(--text-primary)' }}>3. CAEP Logout:</strong> {defenderName} {resolvedUserName ? 'revokes' : 'revoke'} all active JTIs &amp; Graph sessions instantly on impossible travel.
            </div>
          </div>

          {activeTab === 'scenarios' && (
            <svg
              viewBox="0 0 880 300"
              role="img"
              aria-label="Workforce Identity 3-Role Scenarios Diagram"
              style={{
                width: '100%',
                maxWidth: '100%',
                height: 'auto',
                display: 'block',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: '#f8fafc'
              }}
            >
              <title>Lab Scenarios: 3-Role Workforce Identity Lifecycle</title>
              <defs>
                <marker id="lab1-arrow-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb" />
                </marker>
                <marker id="lab1-arrow-purple" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#7c3aed" />
                </marker>
              </defs>

              {/* Seat 1: Maya Lin */}
              <rect x="20" y="20" width="256" height="260" rx="10" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <rect x="20" y="20" width="256" height="36" rx="10" fill="#2563eb" />
              <text x="34" y="43" fill="#ffffff" fontSize="12.5" fontWeight="700" fontFamily="sans-serif">1. Maya Lin · Finance Controller</text>
              <text x="34" y="78" fill="#0f172a" fontSize="11.5" fontWeight="700" fontFamily="sans-serif">FinCore Treasury ERP</text>
              <text x="34" y="98" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Provisioned via SCIM 2.0 + SoD check</text>
              <text x="34" y="116" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Base SSO lacks admin:temp scope</text>
              <rect x="34" y="132" width="228" height="44" rx="6" fill="#fef2f2" stroke="#fecaca" />
              <text x="44" y="150" fill="#991b1b" fontSize="10.5" fontWeight="700" fontFamily="monospace">HTTP 403 Standing Priv Denied</text>
              <text x="44" y="166" fill="#7f1d1d" fontSize="10" fontFamily="sans-serif">Submits 15m JIT elevation request</text>
              <rect x="34" y="190" width="228" height="72" rx="6" fill="#ecfdf5" stroke="#a7f3d0" />
              <text x="44" y="210" fill="#065f46" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">After Marcus Approves:</text>
              <text x="44" y="228" fill="#047857" fontSize="10" fontFamily="sans-serif">• Exports Q4 Ledger (HTTP 200)</text>
              <text x="44" y="246" fill="#047857" fontSize="10" fontFamily="sans-serif">• Triggers impossible travel alert</text>

              <line x1="276" y1="154" x2="310" y2="154" stroke="#2563eb" strokeWidth="2" markerEnd="url(#lab1-arrow-blue)" />

              {/* Seat 2: Marcus Chen */}
              <rect x="312" y="20" width="256" height="260" rx="10" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <rect x="312" y="20" width="256" height="36" rx="10" fill="#7c3aed" />
              <text x="326" y="43" fill="#ffffff" fontSize="12.5" fontWeight="700" fontFamily="sans-serif">2. Marcus Chen · Finance Manager</text>
              <text x="326" y="78" fill="#0f172a" fontSize="11.5" fontWeight="700" fontFamily="sans-serif">AccessGuard PAM Desk</text>
              <text x="326" y="98" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Reviews pending JIT request</text>
              <text x="326" y="116" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Self-approval &amp; permanent grant blocked</text>
              <rect x="326" y="132" width="228" height="62" rx="6" fill="#f5f3ff" stroke="#ddd6fe" />
              <text x="336" y="150" fill="#5b21b6" fontSize="10.5" fontWeight="700" fontFamily="monospace">In-Repo PAM + Entra Graph</text>
              <text x="336" y="167" fill="#4c1d95" fontSize="10" fontFamily="sans-serif">• Mints 15m JIT JWT (admin:temp)</text>
              <text x="336" y="183" fill="#4c1d95" fontSize="10" fontFamily="sans-serif">• Adds user to Privileged Group</text>
              <rect x="326" y="208" width="228" height="54" rx="6" fill="#fffbeb" stroke="#fde68a" />
              <text x="336" y="227" fill="#92400e" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">Time-Bound Enforcement</text>
              <text x="336" y="245" fill="#78350f" fontSize="10" fontFamily="sans-serif">Auto-expires after 15m (cron/expire)</text>

              <line x1="568" y1="154" x2="602" y2="154" stroke="#7c3aed" strokeWidth="2" markerEnd="url(#lab1-arrow-purple)" />

              {/* Seat 3: Defender */}
              <rect x="604" y="20" width="256" height="260" rx="10" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
              <rect x="604" y="20" width="256" height="36" rx="10" fill="#059669" />
              <text x="618" y="43" fill="#ffffff" fontSize="12.5" fontWeight="700" fontFamily="sans-serif">3. {defenderName} · Security Ops</text>
              <text x="618" y="78" fill="#0f172a" fontSize="11.5" fontWeight="700" fontFamily="sans-serif">JIT &amp; Session Threat Monitor</text>
              <text x="618" y="98" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Detects ALERT-9914 Impossible Travel</text>
              <text x="618" y="116" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Triggers OpenID CAEP Logout</text>
              <rect x="618" y="132" width="228" height="66" rx="6" fill="#fef2f2" stroke="#fecaca" />
              <text x="628" y="150" fill="#991b1b" fontSize="10.5" fontWeight="700" fontFamily="monospace">CAEP session-revoked SET</text>
              <text x="628" y="167" fill="#7f1d1d" fontSize="10" fontFamily="sans-serif">• Revokes all session &amp; JIT JTIs</text>
              <text x="628" y="183" fill="#7f1d1d" fontSize="10" fontFamily="sans-serif">• Removes Graph group + sessions</text>
              <rect x="618" y="210" width="228" height="52" rx="6" fill="#f1f5f9" stroke="#cbd5e1" />
              <text x="628" y="229" fill="#0f172a" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">Instant Enforcement</text>
              <text x="628" y="246" fill="#475569" fontSize="10" fontFamily="sans-serif">Subsequent ERP calls fail HTTP 401</text>
            </svg>
          )}

          {activeTab === 'objective' && (
            <svg
              viewBox="0 0 880 280"
              role="img"
              aria-label="Zero Trust Workforce Objective Diagram"
              style={{
                width: '100%',
                maxWidth: '100%',
                height: 'auto',
                display: 'block',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: '#f8fafc'
              }}
            >
              <title>Lab Objective: Zero Standing Privilege &amp; Continuous Session Revocation</title>
              <rect x="24" y="24" width="260" height="232" rx="10" fill="#ffffff" stroke="#bfdbfe" strokeWidth="1.5" />
              <text x="42" y="54" fill="#1d4ed8" fontSize="13" fontWeight="700" fontFamily="sans-serif">1. Zero Standing Privilege</text>
              <text x="42" y="80" fill="#334155" fontSize="11" fontFamily="sans-serif">Eliminate permanent admin roles.</text>
              <text x="42" y="102" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• SCIM 2.0 Joiner enforces</text>
              <text x="42" y="118" fill="#475569" fontSize="10.5" fontFamily="sans-serif">  Separation of Duties (SOD-FIN-001)</text>
              <text x="42" y="142" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Base SSO token carries only</text>
              <text x="42" y="158" fill="#475569" fontSize="10.5" fontFamily="monospace">  scope: session:base</text>
              <rect x="42" y="182" width="224" height="54" rx="6" fill="#eff6ff" stroke="#bfdbfe" />
              <text x="52" y="204" fill="#1e40af" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">Result: Blast Radius = 0</text>
              <text x="52" y="222" fill="#1e3a8a" fontSize="10" fontFamily="sans-serif">Compromised base token returns 403</text>

              <rect x="310" y="24" width="260" height="232" rx="10" fill="#ffffff" stroke="#ddd6fe" strokeWidth="1.5" />
              <text x="328" y="54" fill="#6d28d9" fontSize="13" fontWeight="700" fontFamily="sans-serif">2. Time-Bound 15m JIT</text>
              <text x="328" y="80" fill="#334155" fontSize="11" fontFamily="sans-serif">Elevate only when justified.</text>
              <text x="328" y="102" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Independent approver (Marcus)</text>
              <text x="328" y="118" fill="#475569" fontSize="10.5" fontFamily="sans-serif">  cannot self-approve or grant perm</text>
              <text x="328" y="142" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Mints signed 900s JWT +</text>
              <text x="328" y="158" fill="#475569" fontSize="10.5" fontFamily="monospace">  Entra Graph group membership</text>
              <rect x="328" y="182" width="224" height="54" rx="6" fill="#f5f3ff" stroke="#ddd6fe" />
              <text x="338" y="204" fill="#5b21b6" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">Result: Auditable Elevation</text>
              <text x="338" y="222" fill="#4c1d95" fontSize="10" fontFamily="sans-serif">Every grant tied to ticket &amp; TTL</text>

              <rect x="596" y="24" width="260" height="232" rx="10" fill="#ffffff" stroke="#fecaca" strokeWidth="1.5" />
              <text x="614" y="54" fill="#b91c1c" fontSize="13" fontWeight="700" fontFamily="sans-serif">3. Universal CAEP Logout</text>
              <text x="614" y="80" fill="#334155" fontSize="11" fontFamily="sans-serif">Kill sessions in milliseconds.</text>
              <text x="614" y="102" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Emits OpenID CAEP SET</text>
              <text x="614" y="118" fill="#475569" fontSize="10.5" fontFamily="monospace">  session-revoked</text>
              <text x="614" y="142" fill="#475569" fontSize="10.5" fontFamily="sans-serif">• Writes JTI tombstones + calls</text>
              <text x="614" y="158" fill="#475569" fontSize="10.5" fontFamily="monospace">  Graph revokeSignInSessions</text>
              <rect x="614" y="182" width="224" height="54" rx="6" fill="#fef2f2" stroke="#fecaca" />
              <text x="624" y="204" fill="#991b1b" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">Result: No Stale JWTs</text>
              <text x="624" y="222" fill="#7f1d1d" fontSize="10" fontFamily="sans-serif">Immediate 401 across all endpoints</text>
            </svg>
          )}

          {activeTab === 'architecture' && (
            <svg
              viewBox="0 0 880 300"
              role="img"
              aria-label="Self-Contained Lab 1 Architecture Diagram"
              style={{
                width: '100%',
                maxWidth: '100%',
                height: 'auto',
                display: 'block',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
                backgroundColor: '#f8fafc'
              }}
            >
              <title>Architecture: Self-Contained Lab 1 Runtime, In-Repo PAM &amp; Entra External ID</title>
              <defs>
                <marker id="lab1-arch-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#334155" />
                </marker>
              </defs>

              {/* Browser */}
              <rect x="20" y="60" width="165" height="170" rx="10" fill="#ffffff" stroke="#94a3b8" strokeWidth="1.5" />
              <text x="34" y="88" fill="#0f172a" fontSize="12" fontWeight="700" fontFamily="sans-serif">Browser SPA</text>
              <text x="34" y="110" fill="#475569" fontSize="10.5" fontFamily="sans-serif">Cloudflare Pages</text>
              <text x="34" y="132" fill="#475569" fontSize="10" fontFamily="sans-serif">• 3-Seat Archetype A</text>
              <text x="34" y="150" fill="#475569" fontSize="10" fontFamily="sans-serif">• Turnstile Lease Guard</text>
              <text x="34" y="168" fill="#475569" fontSize="10" fontFamily="sans-serif">• X-Ray Telemetry Drawer</text>
              <text x="34" y="196" fill="#1d4ed8" fontSize="10" fontFamily="monospace">X-Session-Id scoped</text>

              <line x1="185" y1="145" x2="225" y2="145" stroke="#334155" strokeWidth="1.8" markerEnd="url(#lab1-arch-arrow)" />

              {/* Edge Router */}
              <rect x="228" y="60" width="165" height="170" rx="10" fill="#fffbeb" stroke="#f59e0b" strokeWidth="1.5" />
              <text x="242" y="88" fill="#92400e" fontSize="12" fontWeight="700" fontFamily="sans-serif">Edge Gateway</text>
              <text x="242" y="110" fill="#78350f" fontSize="10.5" fontFamily="sans-serif">Cloudflare Worker</text>
              <text x="242" y="132" fill="#78350f" fontSize="10" fontFamily="sans-serif">• Durable Object Lease</text>
              <text x="242" y="150" fill="#78350f" fontSize="10" fontFamily="sans-serif">• W3C traceparent</text>
              <text x="242" y="168" fill="#78350f" fontSize="10" fontFamily="sans-serif">• Router Auth Header</text>
              <text x="242" y="196" fill="#b45309" fontSize="10" fontFamily="monospace">/api/workforce-journey/*</text>

              <line x1="393" y1="145" x2="433" y2="145" stroke="#334155" strokeWidth="1.8" markerEnd="url(#lab1-arch-arrow)" />

              {/* Cloud Run + In-Repo PAM */}
              <rect x="436" y="30" width="215" height="230" rx="10" fill="#eff6ff" stroke="#3b82f6" strokeWidth="1.5" />
              <text x="452" y="56" fill="#1e40af" fontSize="12" fontWeight="700" fontFamily="sans-serif">Cloud Run API (Hono)</text>
              <text x="452" y="76" fill="#1e3a8a" fontSize="10" fontFamily="sans-serif">100% Self-Contained Runtime</text>
              <rect x="452" y="90" width="183" height="52" rx="6" fill="#ffffff" stroke="#bfdbfe" />
              <text x="462" y="109" fill="#1d4ed8" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">Vendored In-Repo PAM</text>
              <text x="462" y="126" fill="#475569" fontSize="9.5" fontFamily="monospace">/pam/requests · approve · expire</text>
              <rect x="452" y="152" width="183" height="48" rx="6" fill="#ffffff" stroke="#bfdbfe" />
              <text x="462" y="171" fill="#1d4ed8" fontSize="10.5" fontWeight="700" fontFamily="sans-serif">WebCrypto HS256 + CAEP</text>
              <text x="462" y="188" fill="#475569" fontSize="9.5" fontFamily="monospace">SCIM · SoD · 15m JIT · Logout</text>
              <text x="452" y="226" fill="#1e3a8a" fontSize="9.5" fontFamily="monospace">OTLP /v1/traces + /v1/logs</text>
              <text x="452" y="242" fill="#475569" fontSize="9.5" fontFamily="sans-serif">(JWT signatures redacted)</text>

              <line x1="651" y1="95" x2="691" y2="95" stroke="#334155" strokeWidth="1.8" markerEnd="url(#lab1-arch-arrow)" />
              <line x1="651" y1="200" x2="691" y2="200" stroke="#334155" strokeWidth="1.8" markerEnd="url(#lab1-arch-arrow)" />

              {/* Firestore Native */}
              <rect x="694" y="30" width="166" height="106" rx="10" fill="#ecfdf5" stroke="#10b981" strokeWidth="1.5" />
              <text x="708" y="54" fill="#065f46" fontSize="11.5" fontWeight="700" fontFamily="sans-serif">Firestore Native</text>
              <text x="708" y="73" fill="#047857" fontSize="10" fontFamily="monospace">kv_state + expireAt</text>
              <text x="708" y="92" fill="#047857" fontSize="9.5" fontFamily="monospace">lab1:dir: · lab1:pam:</text>
              <text x="708" y="109" fill="#047857" fontSize="9.5" fontFamily="monospace">lab1:jit-req: · revoked:</text>

              {/* Entra External ID + Graph */}
              <rect x="694" y="154" width="166" height="106" rx="10" fill="#f5f3ff" stroke="#8b5cf6" strokeWidth="1.5" />
              <text x="708" y="178" fill="#5b21b6" fontSize="11.5" fontWeight="700" fontFamily="sans-serif">Entra External ID</text>
              <text x="708" y="197" fill="#4c1d95" fontSize="10" fontFamily="sans-serif">OIDC PKCE + Email OTP</text>
              <text x="708" y="216" fill="#4c1d95" fontSize="9.5" fontFamily="monospace">Graph v1.0 Group $/ref</text>
              <text x="708" y="234" fill="#6d28d9" fontSize="9.5" fontFamily="sans-serif">or sandbox-fallback</text>
            </svg>
          )}
        </div>
      </div>
    </div>
  );
}
