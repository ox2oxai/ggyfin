'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface StoredDraftEnvelope<T> {
  savedAt: number;
  data: T;
}

export function getActiveDraftStaffId(): string {
  if (typeof window === 'undefined') return 'anon';
  try {
    const raw = localStorage.getItem('nbfc_staff_session');
    if (raw) {
      const parsed = JSON.parse(raw);
      return String(parsed?.staffNumber || parsed?.userId || parsed?.username || 'anon');
    }
  } catch {}
  return 'anon';
}

export function buildDraftStorageKey(formKey: string, staffId = 'anon'): string {
  return `ggy_draft:${formKey}:${staffId}`;
}

export function serializeDraft<T>(data: T, now = Date.now()): string {
  const envelope: StoredDraftEnvelope<T> = { savedAt: now, data };
  return JSON.stringify(envelope);
}

export function deserializeDraft<T>(raw: string | null, now = Date.now()): { data: T; savedAt: number } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredDraftEnvelope<T>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.savedAt !== 'number' || !('data' in parsed)) {
      return null;
    }
    if (now - parsed.savedAt > DRAFT_TTL_MS) {
      return null;
    }
    return { data: parsed.data, savedAt: parsed.savedAt };
  } catch {
    return null;
  }
}

export interface UseFormDraftOptions<T> {
  formKey: string;
  value: T;
  onRestore: (restored: T) => void;
  /** Skip restoring if URL query parameters explicitly pre-filled this form */
  skipRestore?: boolean;
  /** Only persist when enabled (e.g. when a modal is open or form is dirty) */
  enabled?: boolean;
  debounceMs?: number;
}

export function useFormDraft<T>({
  formKey,
  value,
  onRestore,
  skipRestore = false,
  enabled = true,
  debounceMs = 300
}: UseFormDraftOptions<T>) {
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  const hydratedRef = useRef(false);
  const staffIdRef = useRef<string>(getActiveDraftStaffId());
  const valueRef = useRef<T>(value);
  valueRef.current = value;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;

  const getKey = useCallback(() => buildDraftStorageKey(formKey, staffIdRef.current), [formKey]);

  // Restore on mount or when formKey changes (unless skipRestore is true)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    staffIdRef.current = getActiveDraftStaffId();
    hydratedRef.current = false;
    setHasRestoredDraft(false);
    setLastSavedAt(null);
    if (!skipRestore) {
      try {
        const key = getKey();
        const restored = deserializeDraft<T>(localStorage.getItem(key));
        if (restored) {
          onRestoreRef.current(restored.data);
          setHasRestoredDraft(true);
          setLastSavedAt(restored.savedAt);
        } else {
          localStorage.removeItem(key);
        }
      } catch {}
    }
    hydratedRef.current = true;
  }, [getKey, skipRestore]);

  // Debounced auto-save
  useEffect(() => {
    if (typeof window === 'undefined' || !hydratedRef.current || !enabled) return;
    const activeKey = getKey();
    if (timerRef.current) clearTimeout(timerRef.current);

    timerRef.current = setTimeout(() => {
      try {
        const now = Date.now();
        localStorage.setItem(activeKey, serializeDraft(value, now));
        setLastSavedAt(now);
      } catch {
        // Ignore quota exceeded errors on oversized drafts
      }
    }, debounceMs);

    const flushNow = () => {
      if (!hydratedRef.current || !enabled) return;
      try { localStorage.setItem(activeKey, serializeDraft(valueRef.current, Date.now())); } catch {}
    };
    const onVis = () => { if (document.visibilityState === 'hidden') flushNow(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [value, enabled, debounceMs, getKey]);

  // Flush pending draft only on unmount
  useEffect(() => {
    return () => {
      if (typeof window === 'undefined' || !hydratedRef.current || !enabled) return;
      try { localStorage.setItem(getKey(), serializeDraft(valueRef.current, Date.now())); } catch {}
    };
  }, [enabled, getKey]);

  const clearDraft = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem(getKey());
      } catch {}
    }
    setHasRestoredDraft(false);
    setLastSavedAt(null);
  }, [getKey]);

  return { hasRestoredDraft, lastSavedAt, clearDraft };
}
