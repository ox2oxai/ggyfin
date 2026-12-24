'use client';

import React from 'react';
import { RotateCcw, Save } from 'lucide-react';

interface DraftBannerProps {
  hasRestoredDraft: boolean;
  lastSavedAt: number | null;
  onClear: () => void;
  clearLabel?: string;
}

export function DraftBanner({
  hasRestoredDraft,
  lastSavedAt,
  onClear,
  clearLabel = 'Clear Form'
}: DraftBannerProps) {
  if (!hasRestoredDraft && !lastSavedAt) return null;

  const savedTime = lastSavedAt
    ? new Date(lastSavedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-[11px] text-amber-950">
      <div className="flex items-center gap-2 font-semibold">
        <Save className="h-3.5 w-3.5 text-amber-700 shrink-0" />
        <span>
          {hasRestoredDraft
            ? `Previous unsaved draft restored${savedTime ? ` (${savedTime})` : ''} — continue where you left off.`
            : `Draft auto-saved${savedTime ? ` at ${savedTime}` : ''} — safe even if internet slows down.`}
        </span>
      </div>
      <button
        type="button"
        onClick={onClear}
        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100 cursor-pointer"
      >
        <RotateCcw className="h-3 w-3" />
        <span>{clearLabel}</span>
      </button>
    </div>
  );
}
