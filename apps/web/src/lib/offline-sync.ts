/**
 * GGY Finance - Offline-First Sync & Rural Collection Manager
 * Enables field officers to capture doorstep loan applications and repayment collections
 * with zero connectivity, persisting to browser storage with atomic item updates
 * and auto-syncing upon reconnection without race conditions or silent data loss.
 */

export type OfflineItemType = 'LOAN_APPLICATION' | 'COLLECTION_RECEIPT';
export type SyncStatus = 'PENDING' | 'SYNCING' | 'SYNCED' | 'FAILED';

export interface QueuedLoanApplication {
  id: string;
  type: 'LOAN_APPLICATION';
  timestamp: string;
  status: SyncStatus;
  retryCount: number;
  lastError?: string;
  payload: {
    borrowerName: string;
    phone: string;
    dob?: string;
    gender?: string;
    address: string;
    pincode?: string;
    state?: string;
    maskedAadhaar: string;
    selfieDataUrl?: string;
    idProofDataUrl?: string;
    idProofFileName?: string;
    product: string;
    principal: number;
    interestRate: number;
    tenureMonths: number;
    branchCode: string;
    makerId: string;
    emiAmount?: number;
  };
  syncedResult?: {
    accountNumber: string;
    customerId: string;
  };
}

export interface QueuedCollectionReceipt {
  id: string;
  type: 'COLLECTION_RECEIPT';
  timestamp: string;
  status: SyncStatus;
  retryCount: number;
  lastError?: string;
  receiptNumber: string;
  payload: {
    accountNumber: string;
    borrowerName: string;
    amount: number;
    mode: 'CASH' | 'UPI';
    utr?: string;
    officerStaffNumber: string;
    notes?: string;
  };
  syncedResult?: {
    transactionId: string;
    balanceAfter: number;
  };
}

export type OfflineQueueItem = QueuedLoanApplication | QueuedCollectionReceipt;

const QUEUE_STORAGE_KEY = 'nbfc_offline_sync_queue';
const IDB_DB_NAME = 'ggy_offline_kyc_store';
const IDB_STORE_NAME = 'kyc_media';
let isSyncInProgress = false;

interface OfflineKycMedia {
  id: string;
  selfieDataUrl?: string;
  idProofDataUrl?: string;
}

function openKycMediaDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
          db.createObjectStore(IDB_STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveOfflineKycMedia(media: OfflineKycMedia): Promise<boolean> {
  const db = await openKycMediaDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).put(media);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

async function loadOfflineKycMedia(id: string): Promise<OfflineKycMedia | null> {
  const db = await openKycMediaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const req = tx.objectStore(IDB_STORE_NAME).get(id);
      req.onsuccess = () => { db.close(); resolve((req.result as OfflineKycMedia) || null); };
      req.onerror = () => { db.close(); resolve(null); };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function deleteOfflineKycMedia(id: string): Promise<void> {
  const db = await openKycMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      tx.objectStore(IDB_STORE_NAME).delete(id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); resolve(); };
    } catch {
      db.close();
      resolve();
    }
  });
}

export function getOfflineQueue(): OfflineQueueItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error('[OfflineSync] Failed to read queue:', err);
    return [];
  }
}

/**
 * Persists the offline queue with error detection for quota limits.
 * Dispatches 'nbfc_storage_quota_error' on failure so UI surfaces immediate feedback.
 */
export function saveOfflineQueue(queue: OfflineQueueItem[]): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const serialized = JSON.stringify(queue);
    localStorage.setItem(QUEUE_STORAGE_KEY, serialized);
    window.dispatchEvent(new Event('nbfc_offline_queue_updated'));
    return true;
  } catch (err: any) {
    console.error('[OfflineSync] CRITICAL: Failed to persist offline queue to localStorage:', err);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('nbfc_storage_quota_error', {
          detail: {
            message: err?.message || 'Device storage full or private mode disabled storage.',
            queueLength: queue.length
          }
        })
      );
    }
    return false;
  }
}

/**
 * Atomically updates a single item in the live offline queue without overwriting
 * concurrent items newly added by the user during asynchronous sync.
 */
export function updateQueueItem(
  id: string,
  patch: Partial<OfflineQueueItem>
): OfflineQueueItem | null {
  const current = getOfflineQueue();
  const index = current.findIndex((item) => item.id === id);
  if (index === -1) return null;

  const updatedItem = {
    ...current[index],
    ...patch
  } as OfflineQueueItem;

  current[index] = updatedItem;
  saveOfflineQueue(current);
  return updatedItem;
}

export function enqueueLoanApplication(
  payload: QueuedLoanApplication['payload'],
  initialError?: string
): QueuedLoanApplication {
  const timestamp = new Date().toISOString();
  const id = `APP-OFFLINE-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

  const hasMedia = Boolean(payload.selfieDataUrl || payload.idProofDataUrl);
  const lightweightPayload: QueuedLoanApplication['payload'] = { ...payload };
  if (hasMedia && typeof window !== 'undefined' && 'indexedDB' in window) {
    void saveOfflineKycMedia({
      id,
      selfieDataUrl: payload.selfieDataUrl,
      idProofDataUrl: payload.idProofDataUrl
    });
    delete lightweightPayload.selfieDataUrl;
    delete lightweightPayload.idProofDataUrl;
  }

  const item: QueuedLoanApplication = {
    id,
    type: 'LOAN_APPLICATION',
    timestamp,
    status: initialError ? 'FAILED' : 'PENDING',
    retryCount: 0,
    lastError: initialError,
    payload: lightweightPayload
  };

  const queue = getOfflineQueue();
  queue.unshift(item);
  const saved = saveOfflineQueue(queue);
  if (!saved) {
    item.lastError = 'CRITICAL: Failed to save to local browser storage. Do not close tab.';
  }
  return item;
}

export function enqueueCollectionReceipt(
  payload: QueuedCollectionReceipt['payload'],
  initialError?: string
): QueuedCollectionReceipt {
  const timestamp = new Date().toISOString();
  const dateSegment = timestamp.split('T')[0].replace(/-/g, '');
  const serial = Math.floor(1000 + Math.random() * 9000);
  const receiptNumber = `REC-OFFLINE-${dateSegment}-${serial}`;
  const id = `COL-OFFLINE-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

  const item: QueuedCollectionReceipt = {
    id,
    type: 'COLLECTION_RECEIPT',
    timestamp,
    status: initialError ? 'FAILED' : 'PENDING',
    retryCount: 0,
    lastError: initialError,
    receiptNumber,
    payload
  };

  const queue = getOfflineQueue();
  queue.unshift(item);
  const saved = saveOfflineQueue(queue);
  if (!saved) {
    item.lastError = 'CRITICAL: Failed to save to local browser storage. Do not close tab.';
  }
  return item;
}

export function removeOfflineItem(id: string): void {
  const queue = getOfflineQueue().filter((item) => item.id !== id);
  saveOfflineQueue(queue);
  void deleteOfflineKycMedia(id);
}

export function clearSyncedItems(): void {
  const queue = getOfflineQueue().filter((item) => item.status !== 'SYNCED');
  saveOfflineQueue(queue);
}

/**
 * Formats statutory TRAI DLT compliant offline transaction receipt.
 * Header: GGYFIN
 */
export function generateOfflineReceiptText(receipt: QueuedCollectionReceipt): string {
  const dateStr = receipt.timestamp.split('T')[0];
  const modeStr = receipt.payload.mode === 'UPI' ? `UPI (UTR: ${receipt.payload.utr || 'PENDING'})` : 'Cash Doorstep Collection';
  return `GGYFIN: Received Rs.${receipt.payload.amount.toLocaleString('en-IN')} for Account ${receipt.payload.accountNumber} via ${modeStr} on ${dateStr}. Receipt No: ${receipt.receiptNumber}. GGY Finance Pvt Ltd.`;
}

/**
 * Processes all pending queue items sequentially against the live API endpoints.
 * Thread-safe: Uses atomic single-item updates and concurrency locking to prevent
 * duplicate executions or data loss from concurrent additions.
 */
export async function syncPendingQueue(
  onProgress?: (current: number, total: number) => void
): Promise<{
  syncedCount: number;
  failedCount: number;
  results: Array<{ id: string; success: boolean; message: string }>;
  isLocked?: boolean;
}> {
  if (isSyncInProgress) {
    console.warn('[OfflineSync] Sync already in progress, skipping concurrent trigger.');
    return { syncedCount: 0, failedCount: 0, results: [], isLocked: true };
  }

  isSyncInProgress = true;
  try {
    const queue = getOfflineQueue();
    const pendingItems = queue.filter((item) => item.status === 'PENDING' || item.status === 'FAILED');

    if (pendingItems.length === 0) {
      return { syncedCount: 0, failedCount: 0, results: [] };
    }

    let syncedCount = 0;
    let failedCount = 0;
    const results: Array<{ id: string; success: boolean; message: string }> = [];

    for (let i = 0; i < pendingItems.length; i++) {
      const item = pendingItems[i];

      // Mark atomic state: SYNCING
      updateQueueItem(item.id, {
        status: 'SYNCING',
        retryCount: item.retryCount + 1
      });

      if (onProgress) {
        onProgress(i + 1, pendingItems.length);
      }

      try {
        if (item.type === 'LOAN_APPLICATION') {
          const media = await loadOfflineKycMedia(item.id);
          const mergedPayload = {
            ...item.payload,
            selfieDataUrl: item.payload.selfieDataUrl || media?.selfieDataUrl,
            idProofDataUrl: item.payload.idProofDataUrl || media?.idProofDataUrl
          };
          const res = await fetch('/api/accounts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'CREATE_APPLICATION',
              ...mergedPayload
            })
          });

          let data: any = {};
          try {
            data = await res.json();
          } catch {
            data = { success: false, message: `Server returned HTTP ${res.status} with non-JSON response.` };
          }

          if (res.ok && data.success) {
            void deleteOfflineKycMedia(item.id);
            const syncedResult = {
              accountNumber: data.account?.accountNumber || '',
              customerId: data.account?.customerId || ''
            };
            updateQueueItem(item.id, {
              status: 'SYNCED',
              syncedResult,
              lastError: undefined
            });
            syncedCount++;
            results.push({
              id: item.id,
              success: true,
              message: `Application synced: CBS Account ${syncedResult.accountNumber}`
            });
          } else {
            const errorMsg = data.message || `Server rejected application (HTTP ${res.status})`;
            updateQueueItem(item.id, {
              status: 'FAILED',
              lastError: errorMsg
            });
            failedCount++;
            results.push({ id: item.id, success: false, message: errorMsg });
          }
        } else if (item.type === 'COLLECTION_RECEIPT') {
          const res = await fetch('/api/transactions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              accountNumber: item.payload.accountNumber,
              amount: item.payload.amount,
              txnType: 'CREDIT',
              mode: item.payload.mode,
              utrNumber: item.payload.utr || item.receiptNumber || undefined,
              isPendingCash: item.payload.mode === 'CASH',
              remarks: `Offline rural collection receipt ${item.receiptNumber}. ${item.payload.notes || ''}`.trim(),
              notes: `Offline rural collection receipt ${item.receiptNumber}. ${item.payload.notes || ''}`.trim()
            })
          });

          let data: any = {};
          try {
            data = await res.json();
          } catch {
            data = { success: false, message: `Server returned HTTP ${res.status} with non-JSON response.` };
          }

          if (res.ok && data.success) {
            const syncedResult = {
              transactionId: data.transaction?.id || '',
              balanceAfter: data.transaction?.balance_after || 0
            };
            updateQueueItem(item.id, {
              status: 'SYNCED',
              syncedResult,
              lastError: undefined
            });
            syncedCount++;
            results.push({
              id: item.id,
              success: true,
              message: `Collection synced: Ref ${item.receiptNumber}`
            });
          } else {
            const errorMsg = data.message || `Server rejected collection (HTTP ${res.status})`;
            updateQueueItem(item.id, {
              status: 'FAILED',
              lastError: errorMsg
            });
            failedCount++;
            results.push({ id: item.id, success: false, message: errorMsg });
          }
        }
      } catch (err: any) {
        const errorMsg = err.message || 'Network communication failure';
        updateQueueItem(item.id, {
          status: 'FAILED',
          lastError: errorMsg
        });
        failedCount++;
        results.push({ id: item.id, success: false, message: errorMsg });
      }
    }

    return { syncedCount, failedCount, results };
  } finally {
    isSyncInProgress = false;
  }
}
