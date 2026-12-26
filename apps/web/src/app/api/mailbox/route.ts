import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';
import { writeServerAuditLog, sanitizeDbError } from '../../../lib/api-utils';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

const DEFAULT_INSTITUTIONAL_NOTICES = [
  {
    id: 'MSG-INIT-01',
    sender: 'it_superadmin',
    senderRole: 'SUPER_ADMIN_IT',
    senderName: 'Shiv Yaragatti',
    recipient: 'all_staff',
    recipientName: 'All Regional Staff',
    subject: 'Institutional Security Protocol: Four-Eyes Sanction & Aadhaar Masking',
    body: 'All Field Officers and Authorizers must ensure UIDAI first-8 digit masking is verified prior to credit sanction. Direct self-approval is blocked under national NBFC core banking guidelines.',
    timestamp: '2026-11-28 09:00',
    category: 'BRANCH_NOTICE',
    isRead: false,
    referenceId: 'SEC-2026-01'
  },
  {
    id: 'MSG-INIT-02',
    sender: 'suresh_hegde',
    senderRole: 'BRANCH_MANAGER',
    senderName: 'Suresh Hegde',
    recipient: 'all_staff',
    recipientName: 'All Regional Staff',
    subject: 'Daily Doorstep Cash Vault Deposit Cutoff - 16:30 IST',
    body: 'Doorstep cash collections must be presented at the branch cash counter for dual-control physical verification and vault deposit before 16:30 IST daily.',
    timestamp: '2026-11-28 10:15',
    category: 'CASH_VERIFICATION',
    isRead: false,
    referenceId: 'SOL-2020-01'
  }
];

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();
    const { page, pageSize, from, to } = parsePaginationParams(request);
    const uname = String(auth.session.username || '').replace(/[,()]/g, '');

    const [{ data, count, error }, { data: readLogs, error: readErr }] = await Promise.all([
      supabase
        .from('audit_logs')
        .select('*', { count: 'exact' })
        .eq('entity_type', 'STAFF_COMMUNICATION')
        .eq('action', 'STAFF_MESSAGE')
        .or(`payload_after->>recipient.eq.all_staff,payload_after->>recipient.eq.${uname},payload_after->>sender.eq.${uname}`)
        .order('created_at', { ascending: false })
        .range(from, to),
      supabase
        .from('audit_logs')
        .select('entity_id')
        .eq('entity_type', 'STAFF_COMMUNICATION_READ')
        .eq('payload_after->>readerUsername', uname)
        .order('created_at', { ascending: false })
        .limit(500)
    ]);

    if (error || readErr) {
      console.error('[API /api/mailbox GET] Supabase query error:', error || readErr);
      return NextResponse.json({ success: false, message: sanitizeDbError(error || readErr, 'Failed to load mailbox') }, { status: 500, headers: NO_CACHE_HEADERS });
    }

    if (!data || data.length === 0) {
      return NextResponse.json({
        success: true,
        messages: page === 1 ? DEFAULT_INSTITUTIONAL_NOTICES : [],
        pagination: buildPaginationMeta(page, pageSize, 0)
      }, { headers: NO_CACHE_HEADERS });
    }

    const readSet = new Set((readLogs || []).map((r: any) => String(r.entity_id || '')));

    const messages = data.map((log: any) => {
      const payload = log.payload_after || {};
      const dateStr = log.created_at ? new Date(log.created_at).toISOString().replace('T', ' ').slice(0, 16) : 'Just now';
      const msgId = log.entity_id || String(log.id);

      return {
        id: msgId,
        sender: payload.sender || payload.actorUsername || 'Staff',
        senderRole: payload.senderRole || payload.userRole || 'FIELD_OFFICER',
        senderName: payload.senderName || payload.actorUsername || 'Staff Member',
        recipient: payload.recipient || 'all_staff',
        recipientName: payload.recipientName || 'All Regional Staff',
        subject: payload.subject || 'Branch Communication',
        body: payload.body || payload.details || '',
        timestamp: dateStr,
        category: payload.category || 'BRANCH_NOTICE',
        isRead: Boolean(payload.isRead) || readSet.has(msgId) || payload.sender === uname,
        referenceId: payload.referenceId || ''
      };
    });

    return NextResponse.json(
      {
        success: true,
        messages,
        pagination: buildPaginationMeta(page, pageSize, count ?? messages.length)
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/mailbox GET] Internal error:', err);
    return NextResponse.json({ success: false, message: 'Failed to load mailbox' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request);
    if (auth.errorResponse) return auth.errorResponse;
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const supabase = getSupabaseAdminClient();

    if (body?.action === 'MARK_READ') {
      const messageId = String(body.messageId || '').trim();
      if (!messageId) {
        return NextResponse.json({ success: false, message: 'messageId is required' }, { status: 400, headers: NO_CACHE_HEADERS });
      }
      const res = await writeServerAuditLog(supabase, auth.session, request, {
        category: 'OPERATIONAL_BANKING_EVENT',
        action: 'STAFF_COMMUNICATION_READ',
        entityType: 'STAFF_COMMUNICATION_READ',
        entityId: messageId,
        payloadAfter: { messageId, readerUsername: auth.session.username },
        details: `Staff ${auth.session.username} marked message ${messageId} as read`
      });
      if (!res.ok) {
        return NextResponse.json({ success: false, message: res.error || 'Failed to record read receipt' }, { status: 500, headers: NO_CACHE_HEADERS });
      }
      return NextResponse.json({ success: true, message: 'Message marked as read' }, { headers: NO_CACHE_HEADERS });
    }

    const {
      recipient,
      recipientName,
      subject,
      body: messageBody,
      category,
      referenceId
    } = body;

    const sender = auth.session.username;
    const senderRole = auth.session.role;
    const senderName = auth.session.username;

    const rawSubject = String(subject || '').trim();
    const rawBody = String(messageBody || '').trim();
    const cleanRecipient = String(recipient || 'all_staff').trim().slice(0, 64);
    const cleanRefId = referenceId ? String(referenceId).replace(/[<>{}]/g, '').trim().slice(0, 64) : '';

    if (!rawSubject || !rawBody) {
      return NextResponse.json({
        success: false,
        message: 'Message subject and content are required.'
      }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    // Input Sanitization (GEMINI.md Rule 9)
    if (/[<>{}]/.test(rawSubject) || /[<>{}]/.test(rawBody) || /[<>{}]/.test(cleanRecipient)) {
      return NextResponse.json({
        success: false,
        message: 'Message contains disallowed characters or HTML/script injection vectors.'
      }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    if (rawSubject.length < 2 || rawSubject.length > 150) {
      return NextResponse.json({
        success: false,
        message: 'Subject length must be between 2 and 150 characters.'
      }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    if (rawBody.length < 2 || rawBody.length > 2000) {
      return NextResponse.json({
        success: false,
        message: 'Message body must be between 2 and 2,000 characters.'
      }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    const validCategories = ['KYC_CLARIFICATION', 'CASH_VERIFICATION', 'URGENT_AUDIT', 'BRANCH_NOTICE'];
    const assignedCategory = validCategories.includes(category) ? category : 'BRANCH_NOTICE';
    const messageId = `MSG-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const auditRes = await writeServerAuditLog(supabase, auth.session, request, {
      category: 'OPERATIONAL_BANKING_EVENT',
      action: 'STAFF_MESSAGE',
      entityType: 'STAFF_COMMUNICATION',
      entityId: messageId,
      payloadAfter: {
        sender,
        senderRole,
        senderName,
        recipient: cleanRecipient,
        recipientName: recipientName ? String(recipientName).replace(/[<>{}]/g, '').trim().slice(0, 80) : (cleanRecipient === 'all_staff' ? 'All Regional Staff' : cleanRecipient),
        subject: rawSubject,
        body: rawBody,
        category: assignedCategory,
        referenceId: cleanRefId,
        isRead: false
      },
      details: `Inter-branch communication from ${senderName} to ${recipientName || cleanRecipient}: "${rawSubject}"`
    });

    if (!auditRes.ok) {
      return NextResponse.json({ success: false, message: auditRes.error || 'Failed to record message in cloud ledger.' }, { status: 500 });
    }
    const inserted = { id: messageId };

    return NextResponse.json({
      success: true,
      message: 'Message dispatched across institutional network.',
      messageId
    }, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[API /api/mailbox POST] Error:', err);
    return NextResponse.json({ success: false, message: 'Server error delivering message.' }, { status: 500 });
  }
}
