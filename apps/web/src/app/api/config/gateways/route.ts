import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../../lib/supabase';
import { requireStaffSession } from '../../../../lib/server-auth';
import { DEFAULT_GATEWAY_CONFIG, GatewayConfig } from '../../../../lib/gateway-config';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0'
};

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

    if (!error && logs && logs.length > 0 && logs[0].payload_after) {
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
  } catch (err) {
    console.warn('[API /api/config/gateways] Failed to load config from database:', err);
  }

  return NextResponse.json({ success: true, config: DEFAULT_GATEWAY_CONFIG }, { headers: NO_CACHE_HEADERS });
}

export async function POST(request: Request) {
  try {
    const auth = requireStaffSession(request, ['SUPER_ADMIN_IT', 'SYSTEM_ADMIN']);
    if (auth.errorResponse) return auth.errorResponse;
    const body = await request.json();
    const config = body.config as GatewayConfig;

    if (!config || typeof config !== 'object') {
      return NextResponse.json(
        { success: false, message: 'Invalid gateway configuration payload' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const merged: GatewayConfig = {
      email: { ...DEFAULT_GATEWAY_CONFIG.email, ...(config.email || {}) },
      whatsapp: { ...DEFAULT_GATEWAY_CONFIG.whatsapp, ...(config.whatsapp || {}) },
      sms: { ...DEFAULT_GATEWAY_CONFIG.sms, ...(config.sms || {}) },
      storage: { ...DEFAULT_GATEWAY_CONFIG.storage, ...(config.storage || {}) },
      webhooks: { ...DEFAULT_GATEWAY_CONFIG.webhooks, ...(config.webhooks || {}) }
    };

    const supabase = getSupabaseAdminClient();

    // Persist immutable audit record in Supabase
    try {
      const { error: insertError } = await supabase.from('audit_logs').insert({
        category: 'INTENDED_ADMIN_UPDATE',
        action: 'GATEWAY_CONFIG_UPDATED',
        entity_type: 'SYSTEM_GATEWAYS',
        entity_id: 'GATEWAY_CONFIG',
        ip_address: '127.0.0.1',
        payload_after: {
          ...merged,
          actorStaffNumber: '202010',
          actorUsername: 'it_superadmin',
          actorRole: 'SUPER_ADMIN_IT',
          target: 'SYSTEM_GATEWAYS',
          details: 'Technical gateway and webhook configuration parameters updated by IT Super Admin'
        }
      });

      if (insertError) {
        console.error('[API /api/config/gateways] Database persistence error:', insertError);
        return NextResponse.json(
          { success: false, message: `Database error persisting gateways: ${insertError.message}` },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
    } catch (dbErr: any) {
      console.error('[API /api/config/gateways] Database persistence exception:', dbErr);
      return NextResponse.json(
        { success: false, message: `Database connection error: ${dbErr?.message || dbErr}` },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, message: 'Gateway configurations saved successfully', config: merged },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/config/gateways] Unexpected error:', err);
    return NextResponse.json(
      { success: false, message: err.message || 'Internal server error saving gateways' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
