import { NextResponse } from 'next/server';
import { requireStaffSession } from '../../../../lib/server-auth';
import docsBundle from '../../../../data/admin-docs-bundle.json';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate'
};

interface DocEntry {
  id: string;
  title: string;
  description: string;
  mimeType: string;
  filename: string;
  isBinary?: boolean;
}

const ALLOWLISTED_DOCS: DocEntry[] = [
  {
    id: 'readme',
    title: 'Platform Architecture & Overview (README)',
    description: 'Monorepo topology, RBI/DPDP compliance controls, RBAC matrix, and 100k-1M+ scale architecture.',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'README.md'
  },
  {
    id: 'workflow-guide',
    title: 'Account Workflow & Admin Guide',
    description: 'End-to-end Maker-Checker loan lifecycle, dual-control cash verification, and operational nuances.',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'ACCOUNT_WORKFLOW_AND_ADMIN_GUIDE.md'
  },
  {
    id: 'runbook',
    title: 'Operations & Deployment Runbook',
    description: 'Production deployment, environment variables, Supabase setup, and incident recovery procedures.',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'RUNBOOK.md'
  },
  {
    id: 'scale-sql',
    title: '100k-1M+ Scale SQL Migration',
    description: 'pg_trgm GIN indexes, created_at sort indexes, and lock-free cbs_cif_seq / cbs_account_seq RPCs.',
    mimeType: 'text/plain; charset=utf-8',
    filename: '0001_scale_100k_1m_accounts.sql'
  },
  {
    id: 'gemini-rules',
    title: 'Project Rules & Validation Spec (GEMINI.md)',
    description: 'Pure-numeric employee ID spec (202010+), dual-layer validation regexes, and statutory caps.',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'GEMINI.md'
  },
  {
    id: 'db-schema',
    title: 'PostgreSQL Drizzle Schema (schema.ts)',
    description: 'Authoritative table definitions, foreign keys, enums, and B-tree/composite indexes.',
    mimeType: 'text/plain; charset=utf-8',
    filename: 'schema.ts'
  },
  {
    id: 'dfd-pdf',
    title: 'Account Lifecycle DFD & Usability Plan (PDF)',
    description: 'Data Flow Diagram and usability architecture blueprint.',
    mimeType: 'application/pdf',
    filename: 'GGY_Account_Lifecycle_DFD_and_Usability_Plan.pdf',
    isBinary: true
  },
  {
    id: 'nof-blueprint',
    title: '36-Month Financial Model & RBI NOF Blueprint',
    description: 'Equity tranches, break-even AUM under KA 14-16% caps, and RBI Section 45-IA ₹10 Cr NOF protection.',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'NBFC_FINANCIAL_MODEL_AND_NOF_BLUEPRINT.md'
  }
];

type BundleMap = Record<string, { encoding: 'utf-8' | 'base64'; data: string }>;

export async function GET(request: Request) {
  const auth = requireStaffSession(request, ['SUPER_ADMIN_IT']);
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const docId = (searchParams.get('doc') || '').trim();
  const download = searchParams.get('download') === '1';

  if (!docId) {
    return NextResponse.json(
      {
        success: true,
        docs: ALLOWLISTED_DOCS.map(({ id, title, description, filename, isBinary }) => ({
          id,
          title,
          description,
          filename,
          isBinary: Boolean(isBinary)
        }))
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  const entry = ALLOWLISTED_DOCS.find((d) => d.id === docId);
  const bundled = (docsBundle as BundleMap)[docId];
  if (!entry || !bundled) {
    return NextResponse.json(
      { success: false, message: 'Document not found in allowlist' },
      { status: 404, headers: NO_CACHE_HEADERS }
    );
  }

  if (entry.isBinary || download) {
    const buf =
      bundled.encoding === 'base64'
        ? Buffer.from(bundled.data, 'base64')
        : Buffer.from(bundled.data, 'utf-8');
    return new Response(new Uint8Array(buf), {
      status: 200,
      headers: {
        'Content-Type': entry.mimeType,
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${entry.filename}"`,
        ...NO_CACHE_HEADERS
      }
    });
  }

  return NextResponse.json(
    {
      success: true,
      doc: {
        id: entry.id,
        title: entry.title,
        filename: entry.filename,
        content: bundled.data
      }
    },
    { headers: NO_CACHE_HEADERS }
  );
}
