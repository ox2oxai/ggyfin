import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { writeServerAuditLog, NO_CACHE_HEADERS, sanitizeDbError, isSafeExternalWebhookUrl } from '../../../../lib/api-utils';
import { DEFAULT_GATEWAY_CONFIG, GatewayConfig, invalidateServerGatewayCache } from '../../../../lib/gateway-config';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const supabase = getSupabaseAdminClient();

    // Query most recent gateway configuration from audit_logs
    const { data: logs, error } = await supabase
      .from('audit_logs')
      .select('payload_after, created_at')
      .eq('category', 'INTENDED_ADMIN_UPDATE')
      .eq('action', 'GATEWAY_CONFIG_UPDATED')
      .order('created_at', { ascending: false })
      .limit(1);

    if (error) {
      console.error('[API /api/config/gateways] Database read error:', error);
      return NextResponse.json(
        { success: false, message: sanitizeDbError(error, 'Database error loading gateways') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    if (logs && logs.length > 0 && logs[0].payload_after) {
      const savedConfig = logs[0].payload_after as GatewayConfig;
      const merged: GatewayConfig = {
        email: { ...DEFAULT_GATEWAY_CONFIG.email, ...(savedConfig.email || {}) },
        whatsapp: { ...DEFAULT_GATEWAY_CONFIG.whatsapp, ...(savedConfig.whatsapp || {}) },
        sms: { ...DEFAULT_GATEWAY_CONFIG.sms, ...(savedConfig.sms || {}) },
        storage: { ...DEFAULT_GATEWAY_CONFIG.storage, ...(savedConfig.storage || {}) },
        webhooks: { ...DEFAULT_GATEWAY_CONFIG.webhooks, ...(savedConfig.webhooks || {}) }
      };
      return NextResponse.json({ success: true, config: merged }, { headers: NO_CACHE_HEADERS });
    }
  } catch (err: any) {
    console.error('[API /api/config/gateways] Failed to load config from database:', err);
    return NextResponse.json(
      { success: false, message: sanitizeDbError(err, 'Failed to load gateway config') },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  return NextResponse.json({ success: true, config: DEFAULT_GATEWAY_CONFIG }, { headers: NO_CACHE_HEADERS });
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ success: false, message: 'Invalid JSON request body.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }
    const config = body?.config as GatewayConfig;

    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return NextResponse.json(
        { success: false, message: 'Invalid gateway configuration payload' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const candidateUrls = [config?.webhooks?.loanEventsUrl, config?.webhooks?.repaymentEventsUrl].filter(
      (u): u is string => typeof u === 'string' && u.trim().length > 0
    );
    if (candidateUrls.some((u) => !isSafeExternalWebhookUrl(u))) {
      return NextResponse.json(
        { success: false, message: 'Unsafe webhook URL rejected: must be public HTTPS (private/loopback/metadata hosts blocked).' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const supabase = getSupabaseAdminClient();
    const { data: latestLogs } = await supabase
      .from('audit_logs')
      .select('payload_after')
      .eq('category', 'INTENDED_ADMIN_UPDATE')
      .eq('action', 'GATEWAY_CONFIG_UPDATED')
      .order('created_at', { ascending: false })
      .limit(1);
    const existing = (latestLogs?.[0]?.payload_after || {}) as Partial<GatewayConfig>;

    const merged: GatewayConfig = {
      email: { ...DEFAULT_GATEWAY_CONFIG.email, ...(existing.email || {}), ...(config.email || {}) },
      whatsapp: { ...DEFAULT_GATEWAY_CONFIG.whatsapp, ...(existing.whatsapp || {}), ...(config.whatsapp || {}) },
      sms: { ...DEFAULT_GATEWAY_CONFIG.sms, ...(existing.sms || {}), ...(config.sms || {}) },
      storage: { ...DEFAULT_GATEWAY_CONFIG.storage, ...(existing.storage || {}), ...(config.storage || {}) },
      webhooks: { ...DEFAULT_GATEWAY_CONFIG.webhooks, ...(existing.webhooks || {}), ...(config.webhooks || {}) }
    };

    const auditRes = await writeServerAuditLog(supabase, auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'GATEWAY_CONFIG_UPDATED',
      entityType: 'SYSTEM_GATEWAYS',
      entityId: 'GATEWAY_CONFIG',
      payloadAfter: {
        ...merged,
        target: 'SYSTEM_GATEWAYS'
      },
      details: `Technical gateway and webhook configuration parameters updated by ${auth.session.staffNumber}`
    });

    if (!auditRes.ok) {
      return NextResponse.json(
        { success: false, message: sanitizeDbError(auditRes.error, 'Database error persisting gateways') },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    invalidateServerGatewayCache();

    return NextResponse.json(
      { success: true, message: 'Gateway configurations saved successfully', config: merged },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/config/gateways] Unexpected error:', err);
    return NextResponse.json(
      { success: false, message: sanitizeDbError(err, 'Internal server error saving gateways') },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
