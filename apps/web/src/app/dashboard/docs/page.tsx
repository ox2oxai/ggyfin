'use client';

import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Shield,
  Database,
  FileText,
  Download,
  Lock,
  Layers,
  CheckCircle2,
  AlertTriangle,
  Code2
} from 'lucide-react';
import MarkdownViewer from '../../../components/MarkdownViewer';

interface DocCatalogItem {
  id: string;
  title: string;
  description: string;
  filename: string;
  isBinary: boolean;
}

const ROLE_MATRIX = [
  {
    role: 'SUPER_ADMIN_IT',
    title: 'Technical & Infrastructure Super Admin',
    modules: 'IT Admin Console (/dashboard/it-admin), Audit & Forensic Trail (/dashboard/audit), Technical Docs & Specs (/dashboard/docs)',
    responsibilities: 'Staff provisioning & role assignment, TRAI DLT/WhatsApp/SMTP/Webhook gateways, DB Security & GL, AMFI sync, regression test suite.',
    restrictions: 'Strictly quarantined from operational customer/loan banking data (GET /api/v1/customers returns 403 Forbidden).'
  },
  {
    role: 'SYSTEM_ADMIN',
    title: 'CEO / Executive & Core Banking Admin',
    modules: 'Portfolio Analytics (/dashboard/analytics), Audit & Forensic Trail (/dashboard/audit), CBS & CIF Config (/dashboard/settings), full oversight',
    responsibilities: 'Executive portfolio oversight, AUM/NPA/SMA aging, RBI SBR & CIBIL/Equifax exports, institution & scheme configuration.',
    restrictions: 'Bound by RBI Four-Eyes Maker-Checker dual-control (makerUserId !== checkerUserId).'
  },
  {
    role: 'BRANCH_MANAGER',
    title: 'Branch Operations & Counter Manager',
    modules: 'Accounts & Loans, Ledger & Transactions, Cheques & Recon, Fixed & Recurring Deposits, Pigmy Matrix, Mailbox',
    responsibilities: 'Branch counter operations, cheque clearing, FD/RD payouts, and physical cash receipt verification for field collections.',
    restrictions: 'No access to Portfolio Analytics, Audit & Forensic Trail, CBS Settings, or IT Admin Console.'
  },
  {
    role: 'AUTHORIZER',
    title: 'Independent Checker / Credit Sanctioner',
    modules: 'Approvals Queue (/dashboard/approvals), Accounts & Loans, Cheques & Recon, Fixed & Recurring Deposits, Mailbox',
    responsibilities: 'Approve/reject pending loan applications, suspend/reactivate accounts, and close zero-balance loans with NOC issuance.',
    restrictions: 'Cannot approve/reject/suspend/close self-created loans; no access to Field Agent PWA, Analytics, Audit, or IT Admin.'
  },
  {
    role: 'FIELD_OFFICER',
    title: 'Maker / Doorstep Field Agent',
    modules: 'Field Agent PWA (/dashboard/field + offline queue), Pigmy Daily Matrix, My Daily Workspace, Staff Mailbox',
    responsibilities: 'Customer CIF onboarding, masked Aadhaar KYC capture, loan origination, UPI QR & cash collections (Sec 269ST ₹2,00,000 cap).',
    restrictions: 'Cannot approve loans, verify own cash receipts, or access Analytics, Audit, CBS Settings, or IT Admin.'
  }
];

export default function TechnicalDocsPage() {
  const [activeTab, setActiveTab] = useState<'roles' | 'architecture' | 'docs'>('roles');
  const [catalog, setCatalog] = useState<DocCatalogItem[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string>('readme');
  const [docContent, setDocContent] = useState<string>('');
  const [docTitle, setDocTitle] = useState<string>('');
  const [docFilename, setDocFilename] = useState<string>('');
  const [viewRaw, setViewRaw] = useState<boolean>(false);
  const [loadingDoc, setLoadingDoc] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch('/api/admin/docs', { cache: 'no-store', signal: ctrl.signal })
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.docs)) {
          setCatalog(d.docs);
        } else {
          setErrorMsg(d.message || 'Unable to load documentation catalog');
        }
      })
      .catch((e) => {
        if (e?.name !== 'AbortError') setErrorMsg(e?.message || 'Network error loading documentation catalog');
      });
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    if (activeTab !== 'docs' || !selectedDocId) return;
    const item = catalog.find((c) => c.id === selectedDocId);
    if (item?.isBinary) {
      setErrorMsg(null);
      setLoadingDoc(false);
      setDocTitle(item.title);
      setDocFilename(item.filename);
      setDocContent('Binary PDF document — click "Download File" above to view or save the full Account Lifecycle DFD & Usability Plan PDF.');
      return;
    }

    const ctrl = new AbortController();
    setLoadingDoc(true);
    setErrorMsg(null);
    fetch(`/api/admin/docs?doc=${encodeURIComponent(selectedDocId)}`, { cache: 'no-store', signal: ctrl.signal })
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.doc) {
          setDocTitle(d.doc.title);
          setDocFilename(d.doc.filename || '');
          setDocContent(d.doc.content);
        } else {
          setErrorMsg(d.message || 'Unable to load document');
        }
      })
      .catch((e) => {
        if (e?.name !== 'AbortError') setErrorMsg(e?.message || 'Network error loading document');
      })
      .finally(() => { if (!ctrl.signal.aborted) setLoadingDoc(false); });
    return () => ctrl.abort();
  }, [activeTab, selectedDocId, catalog]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-sandstone-50 p-6 rounded-3xl border border-clay shadow-xs flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-forest-800 bg-sandstone-200 px-2.5 py-1 rounded-full border border-clay mb-2">
            <Lock className="w-3.5 h-3.5 text-terracotta-600" />
            <span>SUPER_ADMIN_IT Exclusive • Architecture &amp; Knowledge Base</span>
          </div>
          <h1 className="font-bold text-xl text-forest-900">
            Technical Specifications, RBAC Matrix &amp; Runbooks
          </h1>
          <p className="text-xs text-forest-800/80 mt-0.5 max-w-3xl">
            Centralized engineering reference covering role boundaries, 100k–1M+ scaling nuances, forensic audit architecture, and live repository documentation.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 bg-sandstone-200/60 p-1.5 rounded-2xl border border-clay w-fit text-xs font-bold">
        <button
          onClick={() => setActiveTab('roles')}
          className={`px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer transition-all ${
            activeTab === 'roles' ? 'bg-forest-800 text-white shadow-xs' : 'text-forest-800 hover:bg-sandstone-100'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Role &amp; RBAC Matrix</span>
        </button>
        <button
          onClick={() => setActiveTab('architecture')}
          className={`px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer transition-all ${
            activeTab === 'architecture' ? 'bg-forest-800 text-white shadow-xs' : 'text-forest-800 hover:bg-sandstone-100'
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          <span>Architecture &amp; 1M Scale Spec</span>
        </button>
        <button
          onClick={() => setActiveTab('docs')}
          className={`px-4 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer transition-all ${
            activeTab === 'docs' ? 'bg-forest-800 text-white shadow-xs' : 'text-forest-800 hover:bg-sandstone-100'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Repository Docs &amp; SQL/PDF</span>
        </button>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-300 text-red-900 p-4 rounded-2xl flex items-center gap-2 text-xs font-semibold">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Tab 1: Role & RBAC Matrix */}
      {activeTab === 'roles' && (
        <div className="space-y-4">
          {ROLE_MATRIX.map((r) => (
            <div key={r.role} className="bg-white p-5 rounded-2xl border border-clay space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-forest-900 text-white">
                    {r.role}
                  </span>
                  <h2 className="font-bold text-sm text-forest-900">{r.title}</h2>
                </div>
              </div>
              <p className="text-xs text-forest-900/90">
                <strong>Modules:</strong> {r.modules}
              </p>
              <p className="text-xs text-forest-800/80">
                <strong>Responsibilities:</strong> {r.responsibilities}
              </p>
              <p className="text-xs text-terracotta-700 font-medium">
                <strong>Controls &amp; Restrictions:</strong> {r.restrictions}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Tab 2: Architecture & Scale Spec */}
      {activeTab === 'architecture' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-clay space-y-2.5 text-xs">
            <h3 className="font-bold text-sm text-forest-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-terracotta-600" />
              <span>Monorepo &amp; Dual-Runtime Topology</span>
            </h3>
            <ul className="space-y-1.5 text-forest-800/90 list-disc pl-4">
              <li><strong>@nbfc/shared</strong>: Zod schemas, reducing-balance EMI, Mod-11 CBS account generator, CIBIL TUDF/Equifax XML, RBI SBR classification, and pure-numeric validation.</li>
              <li><strong>@nbfc/api</strong>: Fastify 4 REST API + Drizzle ORM + PostgreSQL 16 (preferring pooled connection URLs, 15s statement/query timeouts, cached OpenAPI 3.0 spec).</li>
              <li><strong>@nbfc/web</strong>: Next.js 14 App Router + Supabase Admin BFF routes with 60s TTL + in-flight deduplication for static/config metadata.</li>
              <li><strong>DB Pool &amp; Storage Hardening</strong>: Throws <code>[CRITICAL_DATABASE_CONFIG_ERROR]</code> if DB URL is unset outside <code>NODE_ENV=test</code>; <code>15s</code> query/S3 timeouts; path-traversal guard on local KYC vault; Field PWA offline IndexedDB queue.</li>
            </ul>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-clay space-y-2.5 text-xs">
            <h3 className="font-bold text-sm text-forest-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-terracotta-600" />
              <span>100k–1M+ Accounts Scaling Nuances</span>
            </h3>
            <ul className="space-y-1.5 text-forest-800/90 list-disc pl-4">
              <li><strong>Keyset Cursor Pagination</strong>: <code>/api/accounts</code> uses <code>(created_at, id)</code> cursors (<code>LIMIT pageSize + 1</code>) instead of deep <code>OFFSET</code> + full <code>COUNT(*)</code>.</li>
              <li><strong>Trigram Search Indexes</strong>: <code>0001_scale_100k_1m_accounts.sql</code> provisions <code>pg_trgm</code> GIN indexes for fast <code>ILIKE &apos;%term%&apos;</code> searches.</li>
              <li><strong>Lock-Free Sequences</strong>: <code>cbs_cif_seq</code> &amp; <code>cbs_account_seq</code> RPCs generate monotonic IDs in O(1) with fallback if migration is pending.</li>
            </ul>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-clay space-y-2.5 text-xs">
            <h3 className="font-bold text-sm text-forest-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-terracotta-600" />
              <span>Forensic Audit &amp; DPDP Act 2023</span>
            </h3>
            <ul className="space-y-1.5 text-forest-800/90 list-disc pl-4">
              <li><strong>Dedicated Section</strong>: Separated from Portfolio Analytics at <code>/dashboard/audit</code> (<code>SYSTEM_ADMIN</code> &amp; <code>SUPER_ADMIN_IT</code> only).</li>
              <li><strong>State Diffs &amp; IP</strong>: Exposes <code>payload_before</code> → <code>payload_after</code> diffs, real client IP (<code>x-forwarded-for</code>), date-range filters, and CSV export.</li>
              <li><strong>FK &amp; Auth Safety</strong>: <code>POST /api/audit</code> requires staff session; unauthenticated/system events store <code>user_id = NULL</code>.</li>
            </ul>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-clay space-y-2.5 text-xs">
            <h3 className="font-bold text-sm text-forest-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-terracotta-600" />
              <span>Statutory Caps &amp; Atomic Controls</span>
            </h3>
            <ul className="space-y-1.5 text-forest-800/90 list-disc pl-4">
              <li><strong>Employee IDs</strong>: Pure numeric starting at <code>202010</code> (branch <code>2020</code>; <code>202000–202009</code> reserved).</li>
              <li><strong>Statutory Limits</strong>: Sanction <code>₹10,000–₹2,00,000</code>; Cash <code>₹1–₹2,00,000</code> (Sec 269ST); UPI <code>₹1–₹1,00,000</code>.</li>
              <li><strong>ACID &amp; Concurrency</strong>: Optimistic-lock exhaustion returns <code>409 Conflict</code>; loan closure enforces <code>current_balance &lt;= 0.00</code> in SQL <code>WHERE</code>; legacy imports batch in 2 round-trips.</li>
            </ul>
          </div>
        </div>
      )}

      {/* Tab 3: Live Repository Docs Viewer */}
      {activeTab === 'docs' && (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          <div className="space-y-2">
            {catalog.map((doc) => (
              <button
                key={doc.id}
                onClick={() => setSelectedDocId(doc.id)}
                className={`w-full text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                  selectedDocId === doc.id
                    ? 'bg-forest-900 text-white border-forest-900 shadow-xs'
                    : 'bg-white text-forest-900 border-clay hover:bg-sandstone-50'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-xs">
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span>{doc.title}</span>
                </div>
                <p className={`text-[11px] mt-1 ${selectedDocId === doc.id ? 'text-sandstone-200' : 'text-forest-800/70'}`}>
                  {doc.description}
                </p>
              </button>
            ))}
          </div>

          <div className="lg:col-span-3 bg-white rounded-2xl border border-clay p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-clay pb-3">
              <h3 className="font-bold text-sm text-forest-900">{docTitle || 'Select a document'}</h3>
              <div className="flex items-center gap-2">
                {docFilename.endsWith('.md') && (
                  <button
                    type="button"
                    onClick={() => setViewRaw((v) => !v)}
                    className="px-3 py-1.5 bg-sandstone-100 hover:bg-sandstone-200 text-forest-900 rounded-xl text-xs font-bold border border-clay flex items-center gap-1.5 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>{viewRaw ? 'Formatted View' : 'Raw Markdown'}</span>
                  </button>
                )}
                {selectedDocId && (
                <a
                  href={`/api/admin/docs?doc=${encodeURIComponent(selectedDocId)}&download=1`}
                  className="px-3.5 py-1.5 bg-forest-800 hover:bg-forest-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-terracotta-400" />
                  <span>Download File</span>
                </a>
                )}
              </div>
            </div>

            {loadingDoc ? (
              <div className="p-8 text-center text-xs text-forest-800/70">Loading document...</div>
            ) : docFilename.endsWith('.md') && !viewRaw ? (
              <div className="bg-sandstone-50/50 p-5 rounded-xl border border-clay/60 overflow-auto max-h-[65vh]">
                <MarkdownViewer content={docContent} />
              </div>
            ) : (
              <pre className="bg-stone-950 text-stone-100 p-4 rounded-xl font-mono text-[11px] leading-relaxed overflow-auto max-h-[65vh] whitespace-pre-wrap">
                {docContent}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
