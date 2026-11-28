/**
 * GGY Finance - Offline-First Sync & Rural Collection Manager
 * Enables field officers to capture doorstep loan applications and repayment collections
 * with zero connectivity, persisting to browser storage and auto-syncing upon reconnection.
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
    address: string;
    maskedAadhaar: string;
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

export function saveOfflineQueue(queue: OfflineQueueItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    window.dispatchEvent(new Event('nbfc_offline_queue_updated'));
  } catch (err) {
    console.error('[OfflineSync] Failed to save queue:', err);
  }
}

export function enqueueLoanApplication(
  payload: QueuedLoanApplication['payload']
): QueuedLoanApplication {
  const timestamp = new Date().toISOString();
  const id = `APP-OFFLINE-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

  const item: QueuedLoanApplication = {
    id,
    type: 'LOAN_APPLICATION',
    timestamp,
    status: 'PENDING',
    retryCount: 0,
    payload
  };

  const queue = getOfflineQueue();
  queue.unshift(item);
  saveOfflineQueue(queue);
  return item;
}

export function enqueueCollectionReceipt(
  payload: QueuedCollectionReceipt['payload']
): QueuedCollectionReceipt {
  const timestamp = new Date().toISOString();
  const dateSegment = timestamp.split('T')[0].replace(/-/g, '');
  const serial = Math.floor(1000 + Math.random() * 9000);
  const receiptNumber = `REC-OFFLINE-${dateSegment}-${serial}`;
  const id = `COL-OFFLINE-${Date.now().toString().slice(-6)}`;

  const item: QueuedCollectionReceipt = {
    id,
    type: 'COLLECTION_RECEIPT',
    timestamp,
    status: 'PENDING',
    retryCount: 0,
    receiptNumber,
    payload
  };

  const queue = getOfflineQueue();
  queue.unshift(item);
  saveOfflineQueue(queue);
  return item;
}

export function removeOfflineItem(id: string): void {
  const queue = getOfflineQueue().filter((item) => item.id !== id);
  saveOfflineQueue(queue);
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
 */
export async function syncPendingQueue(
  onProgress?: (current: number, total: number) => void
): Promise<{
  syncedCount: number;
  failedCount: number;
  results: Array<{ id: string; success: boolean; message: string }>;
}> {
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
    item.status = 'SYNCING';
    item.retryCount += 1;
    saveOfflineQueue(queue);

    if (onProgress) {
      onProgress(i + 1, pendingItems.length);
    }

    try {
      if (item.type === 'LOAN_APPLICATION') {
        const res = await fetch('/api/accounts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'CREATE_APPLICATION',
            ...item.payload
          })
        });

        const data = await res.json();
        if (res.ok && data.success) {
          item.status = 'SYNCED';
          item.syncedResult = {
            accountNumber: data.account?.accountNumber || '',
            customerId: data.account?.customerId || ''
          };
          syncedCount++;
          results.push({
            id: item.id,
            success: true,
            message: `Application synced: CBS Account ${item.syncedResult.accountNumber}`
          });
        } else {
          item.status = 'FAILED';
          item.lastError = data.message || 'Server rejected application';
          failedCount++;
          results.push({ id: item.id, success: false, message: item.lastError || 'Server rejected application' });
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
            notes: `Offline rural collection receipt ${item.receiptNumber}. ${item.payload.notes || ''}`.trim()
          })
        });

        const data = await res.json();
        if (res.ok && data.success) {
          item.status = 'SYNCED';
          item.syncedResult = {
            transactionId: data.transaction?.id || '',
            balanceAfter: data.transaction?.balance_after || 0
          };
          syncedCount++;
          results.push({
            id: item.id,
            success: true,
            message: `Collection synced: Ref ${item.receiptNumber}`
          });
        } else {
          item.status = 'FAILED';
          item.lastError = data.message || 'Server rejected collection';
          failedCount++;
          results.push({ id: item.id, success: false, message: item.lastError || 'Server rejected collection' });
        }
      }
    } catch (err: any) {
      item.status = 'FAILED';
      item.lastError = err.message || 'Network communication failure';
      failedCount++;
      results.push({ id: item.id, success: false, message: item.lastError || 'Network communication failure' });
    }

    saveOfflineQueue(queue);
  }

  return { syncedCount, failedCount, results };
}
