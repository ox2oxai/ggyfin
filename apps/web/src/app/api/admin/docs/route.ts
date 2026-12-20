import { NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';
import { requireStaffSession } from '../../../../lib/server-auth';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate'
};

interface DocEntry {
  id: string;
  title: string;
  description: string;
  relativePath: string;
  mimeType: string;
  filename: string;
  isBinary?: boolean;
}

const ALLOWLISTED_DOCS: DocEntry[] = [
  {
    id: 'readme',
    title: 'Platform Architecture & Overview (README)',
    description: 'Monorepo topology, RBI/DPDP compliance controls, RBAC matrix, and 100k-1M+ scale architecture.',
    relativePath: 'README.md',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'README.md'
  },
  {
    id: 'workflow-guide',
    title: 'Account Workflow & Admin Guide',
    description: 'End-to-end Maker-Checker loan lifecycle, dual-control cash verification, and operational nuances.',
    relativePath: 'ACCOUNT_WORKFLOW_AND_ADMIN_GUIDE.md',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'ACCOUNT_WORKFLOW_AND_ADMIN_GUIDE.md'
  },
  {
    id: 'runbook',
    title: 'Operations & Deployment Runbook',
    description: 'Production deployment, environment variables, Supabase setup, and incident recovery procedures.',
    relativePath: 'RUNBOOK.md',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'RUNBOOK.md'
  },
  {
    id: 'scale-sql',
    title: '100k-1M+ Scale SQL Migration',
    description: 'pg_trgm GIN indexes, created_at sort indexes, and lock-free cbs_cif_seq / cbs_account_seq RPCs.',
    relativePath: 'apps/api/drizzle/0001_scale_100k_1m_accounts.sql',
    mimeType: 'text/plain; charset=utf-8',
    filename: '0001_scale_100k_1m_accounts.sql'
  },
  {
    id: 'gemini-rules',
    title: 'Project Rules & Validation Spec (GEMINI.md)',
    description: 'Pure-numeric employee ID spec (202010+), dual-layer validation regexes, and statutory caps.',
    relativePath: 'GEMINI.md',
    mimeType: 'text/markdown; charset=utf-8',
    filename: 'GEMINI.md'
  },
  {
    id: 'db-schema',
    title: 'PostgreSQL Drizzle Schema (schema.ts)',
    description: 'Authoritative table definitions, foreign keys, enums, and B-tree/composite indexes.',
    relativePath: 'apps/api/src/db/schema.ts',
    mimeType: 'text/plain; charset=utf-8',
    filename: 'schema.ts'
  },
  {
    id: 'dfd-pdf',
    title: 'Account Lifecycle DFD & Usability Plan (PDF)',
    description: 'Data Flow Diagram and usability architecture blueprint.',
    relativePath: 'docs/GGY_Account_Lifecycle_DFD_and_Usability_Plan.pdf',
    mimeType: 'application/pdf',
    filename: 'GGY_Account_Lifecycle_DFD_and_Usability_Plan.pdf',
    isBinary: true
  }
];

async function resolveRepoRoot(): Promise<string> {
  const cwd = process.cwd();
  try {
    await fs.access(path.join(cwd, 'README.md'));
    return cwd;
  } catch {
    return path.resolve(cwd, '../..');
  }
}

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
  if (!entry) {
    return NextResponse.json(
      { success: false, message: 'Document not found in allowlist' },
      { status: 404, headers: NO_CACHE_HEADERS }
    );
  }

  try {
    const repoRoot = await resolveRepoRoot();
    const fullPath = path.resolve(repoRoot, entry.relativePath);
    if (!fullPath.startsWith(repoRoot + path.sep)) {
      return NextResponse.json({ success: false, message: 'Invalid path' }, { status: 400 });
    }

    if (entry.isBinary || download) {
      const buf = await fs.readFile(fullPath);
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': entry.mimeType,
          'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${entry.filename}"`,
          ...NO_CACHE_HEADERS
        }
      });
    }

    const content = await fs.readFile(fullPath, 'utf-8');
    return NextResponse.json(
      {
        success: true,
        doc: {
          id: entry.id,
          title: entry.title,
          filename: entry.filename,
          content
        }
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, message: err?.message || 'Unable to read repository document' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
