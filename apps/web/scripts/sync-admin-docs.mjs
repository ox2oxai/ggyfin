import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(webDir, '../..');
const outFile = path.join(webDir, 'src', 'data', 'admin-docs-bundle.json');

const SOURCES = [
  { id: 'readme', relativePath: 'README.md', isBinary: false },
  { id: 'workflow-guide', relativePath: 'ACCOUNT_WORKFLOW_AND_ADMIN_GUIDE.md', isBinary: false },
  { id: 'runbook', relativePath: 'RUNBOOK.md', isBinary: false },
  { id: 'scale-sql', relativePath: 'apps/api/drizzle/0001_scale_100k_1m_accounts.sql', isBinary: false },
  { id: 'gemini-rules', relativePath: 'GEMINI.md', isBinary: false },
  { id: 'nof-blueprint', relativePath: 'NBFC_FINANCIAL_MODEL_AND_NOF_BLUEPRINT.md', isBinary: false },
  { id: 'db-schema', relativePath: 'apps/api/src/db/schema.ts', isBinary: false },
  { id: 'dfd-pdf', relativePath: 'docs/GGY_Account_Lifecycle_DFD_and_Usability_Plan.pdf', isBinary: true }
];

const bundle = {};

for (const src of SOURCES) {
  const fullPath = path.join(repoRoot, src.relativePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`[sync-admin-docs] Missing source file: ${fullPath}`);
  }
  if (src.isBinary) {
    bundle[src.id] = {
      encoding: 'base64',
      data: fs.readFileSync(fullPath).toString('base64')
    };
  } else {
    bundle[src.id] = {
      encoding: 'utf-8',
      data: fs.readFileSync(fullPath, 'utf-8')
    };
  }
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(bundle), 'utf-8');
console.log(`[sync-admin-docs] Bundled ${SOURCES.length} docs into ${path.relative(repoRoot, outFile)}`);
