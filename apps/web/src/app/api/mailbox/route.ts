import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { parsePaginationParams, buildPaginationMeta } from '../../../lib/pagination';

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
    const { data, count, error } = await supabase
      .from('audit_logs')
      .select('*', { count: 'exact' })
      .eq('entity_type', 'STAFF_COMMUNICATION')
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      console.error('[API /api/mailbox GET] Supabase query error:', error);
      return NextResponse.json({
        success: true,
        messages: DEFAULT_INSTITUTIONAL_NOTICES
      }, { headers: NO_CACHE_HEADERS });
    }

    if (!data || data.length === 0) {
      return NextResponse.json({
        success: true,
        messages: DEFAULT_INSTITUTIONAL_NOTICES
      }, { headers: NO_CACHE_HEADERS });
    }

    const messages = data.map((log: any) => {
      const payload = log.payload_after || {};
      const dateStr = log.created_at ? new Date(log.created_at).toISOString().replace('T', ' ').slice(0, 16) : 'Just now';

      return {
        id: log.entity_id || String(log.id),
        sender: payload.sender || payload.actorUsername || 'Staff',
        senderRole: payload.senderRole || payload.userRole || 'FIELD_OFFICER',
        senderName: payload.senderName || payload.actorUsername || 'Staff Member',
        recipient: payload.recipient || 'all_staff',
        recipientName: payload.recipientName || 'All Regional Staff',
        subject: payload.subject || 'Branch Communication',
        body: payload.body || payload.details || '',
        timestamp: dateStr,
        category: payload.category || 'BRANCH_NOTICE',
        isRead: Boolean(payload.isRead),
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
    return NextResponse.json({
      success: true,
      messages: DEFAULT_INSTITUTIONAL_NOTICES
    }, { headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const {
      sender,
      senderRole,
      senderName,
      recipient,
      recipientName,
      subject,
      body: messageBody,
      category,
      referenceId
    } = body;

    const rawSubject = String(subject || '').trim();
    const rawBody = String(messageBody || '').trim();

    if (!rawSubject || !rawBody) {
      return NextResponse.json({
        success: false,
        message: 'Message subject and content are required.'
      }, { status: 400 });
    }

    // Input Sanitization (GEMINI.md Rule 9)
    if (/[<>{}]/.test(rawSubject) || /[<>{}]/.test(rawBody)) {
      return NextResponse.json({
        success: false,
        message: 'Message contains disallowed characters or HTML/script injection vectors.'
      }, { status: 400 });
    }

    if (rawSubject.length < 2 || rawSubject.length > 150) {
      return NextResponse.json({
        success: false,
        message: 'Subject length must be between 2 and 150 characters.'
      }, { status: 400 });
    }

    if (rawBody.length < 2 || rawBody.length > 2000) {
      return NextResponse.json({
        success: false,
        message: 'Message body must be between 2 and 2,000 characters.'
      }, { status: 400 });
    }

    const validCategories = ['KYC_CLARIFICATION', 'CASH_VERIFICATION', 'URGENT_AUDIT', 'BRANCH_NOTICE'];
    const assignedCategory = validCategories.includes(category) ? category : 'BRANCH_NOTICE';
    const messageId = `MSG-${Date.now().toString().slice(-8)}`;

    const supabase = getSupabaseAdminClient();

    const { data: inserted, error: insErr } = await supabase
      .from('audit_logs')
      .insert({
        action: 'STAFF_MESSAGE',
        entity_type: 'STAFF_COMMUNICATION',
        entity_id: messageId,
        category: 'OPERATIONAL_BANKING_EVENT',
        payload_after: {
          sender: sender || 'staff_user',
          senderRole: senderRole || 'FIELD_OFFICER',
          senderName: senderName || 'Field Officer',
          recipient: recipient || 'all_staff',
          recipientName: recipientName || (recipient === 'all_staff' ? 'All Regional Staff' : recipient),
          subject: rawSubject,
          body: rawBody,
          category: assignedCategory,
          referenceId: referenceId ? String(referenceId).trim() : '',
          isRead: false,
          details: `Inter-branch communication from ${senderName || sender} to ${recipientName || recipient}: "${rawSubject}"`
        },
        ip_address: '127.0.0.1'
      })
      .select()
      .single();

    if (insErr) {
      console.error('[API /api/mailbox POST] Supabase insert error:', insErr);
      return NextResponse.json({ success: false, message: 'Failed to record message in cloud ledger.' }, { status: 500 });
    }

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
