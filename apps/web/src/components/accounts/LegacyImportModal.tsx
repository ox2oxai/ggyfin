'use client';

import React, { useState } from 'react';
import { Upload, FileSpreadsheet, CheckCircle2, AlertTriangle, X } from 'lucide-react';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const SAMPLE_CSV = `SLNo,Account No,First Name,Middle Name,Last Name,A/C Opening date
1,202100001,Manjula,Mahadev,Honakuppi,01-11-2021
2,202100002,suhana,Y,Bagennvar,01-11-2021
3,202100003,shambu,Gulappa,Manni,01-11-2021`;

function parseCsvText(csv: string) {
  const lines = csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const dataLines = lines.slice(1);
  return dataLines.map((line) => {
    const cols: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        cols.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cols.push(current.trim());
    return {
      slNo: cols[0] || '',
      accountNo: cols[1] || '',
      firstName: cols[2] || '',
      middleName: cols[3] || '',
      lastName: cols[4] || '',
      openingDate: cols[5] || ''
    };
  });
}

export default function LegacyImportModal({ isOpen, onClose, onSuccess }: Props) {
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [accountType, setAccountType] = useState<'PIGMY' | 'SAVINGS' | 'LOAN' | 'FD'>('PIGMY');
  const [preview, setPreview] = useState<any[] | null>(null);
  const [summary, setSummary] = useState<{ validCount: number; invalidCount: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('CSV file exceeds 5MB limit. Split the sheet into smaller batches.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      setCsvText(String(ev.target?.result || ''));
      setErrorMsg('');
      setPreview(null);
      setSummary(null);
    };
    reader.onerror = () => {
      setErrorMsg('Failed to read CSV file from device. Please check file permissions.');
    };
    reader.readAsText(file);
  };

  const runImport = async (dryRun: boolean) => {
    setErrorMsg('');
    const rows = parseCsvText(csvText);
    if (rows.length === 0) {
      setErrorMsg('Paste or upload a valid CSV with header + at least 1 data row.');
      return;
    }

    setLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch('/api/import/legacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ dryRun, rows, defaultAccountType: accountType, branchCode: '2020' })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setErrorMsg(data.message || 'Legacy import failed.');
        if (data.preview) setPreview(data.preview);
        return;
      }

      if (dryRun) {
        setPreview(data.preview);
        setSummary({ validCount: data.validCount, invalidCount: data.invalidCount });
      } else {
        onSuccess(`Successfully imported ${data.importedCount} legacy accounts into CBS (${data.skippedCount} skipped).`);
        onClose();
      }
    } catch (err: any) {
      setErrorMsg(
        err?.name === 'AbortError'
          ? 'Import timed out on slow network. Re-run Dry-Run Validate to check which rows already imported.'
          : err?.message || 'Network error during legacy import.'
      );
    } finally {
      clearTimeout(timer);
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-amber-600" />
            <div>
              <h2 className="text-lg font-bold text-slate-900">Legacy Account Sheet Importer (CSV)</h2>
              <p className="text-xs text-slate-500">Preserves 2021xxxxxx IDs, normalizes Title Case, converts DD-MM-YYYY, and flags KYC_PENDING_MIGRATION</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <Upload className="h-4 w-4" />
              <span>Upload CSV File</span>
              <input type="file" accept=".csv,text/csv" onChange={handleFileUpload} className="hidden" />
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">Default Product:</span>
              <select
                value={accountType}
                onChange={(e) => setAccountType(e.target.value as any)}
                className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
              >
                <option value="PIGMY">PIGMY (Daily Deposit)</option>
                <option value="SAVINGS">SAVINGS</option>
                <option value="LOAN">LOAN</option>
                <option value="FD">FIXED DEPOSIT</option>
              </select>
            </div>
          </div>

          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => { setCsvText(e.target.value); setPreview(null); }}
            className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs"
          />

          {summary && (
            <div className="flex items-center gap-4 rounded-lg bg-slate-100 px-4 py-2 text-xs font-semibold">
              <span className="text-emerald-700">Valid Ready: {summary.validCount}</span>
              <span className="text-red-600">Errors / Duplicates: {summary.invalidCount}</span>
            </div>
          )}

          {preview && (
            <div className="max-h-56 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Legacy A/C</th>
                    <th className="px-3 py-2">Normalized Name</th>
                    <th className="px-3 py-2">Opening Date</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.map((row) => (
                    <tr key={row.rowIndex}>
                      <td className="px-3 py-2 font-mono">{row.legacyAccountNumber}</td>
                      <td className="px-3 py-2 font-medium">{row.fullName}</td>
                      <td className="px-3 py-2">{row.openingDate || 'Invalid'}</td>
                      <td className="px-3 py-2">
                        {row.valid ? (
                          <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">READY (KYC_PENDING)</span>
                        ) : (
                          <span className="text-red-600">{row.errors.join('; ')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-4">
          <button
            type="button"
            disabled={loading}
            onClick={() => runImport(true)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            Dry-Run Validate
          </button>
          <button
            type="button"
            disabled={loading || !summary || summary.validCount === 0}
            onClick={() => runImport(false)}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            <CheckCircle2 className="h-4 w-4" />
            {loading ? 'Importing...' : 'Commit Valid Rows'}
          </button>
        </div>
      </div>
    </div>
  );
}
