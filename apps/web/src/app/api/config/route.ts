import { NextResponse } from 'next/server';
import { getSupabaseAdminClient } from '../../../lib/supabase';
import { requireStaffSession } from '../../../lib/server-auth';
import { writeServerAuditLog } from '../../../lib/api-utils';
import { getProductPermissions } from '../../../lib/product-permissions';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'private, no-cache'
};

const DEFAULT_CONFIG = {
  organizationName: 'GGY Finance Ltd',
  platformTagline: 'National Micro-Lending Platform • Direct Doorstep Credit',
  registrationNumber: 'NBFC-ND/2026/7742',
  supportEmail: 'support@ggyfinance.in',
  supportPhone: '1800-889-2020',
  nodalOfficerName: 'Smt. Anita Deshmukh',
  nodalOfficerContact: 'grievance@ggyfinance.in • 080-28491001',
  headOfficeAddress: '#104, Institutional Financial Zone, Outer Ring Road, Bengaluru - 560001',
  logoUrl: '',
  upiVpa: 'ggycollect@icici',
  upiPayeeName: 'GGY Finance Ltd',
  upiMerchantCode: '6012',
  upiAccountNumber: '1084-0101-702-0039-4',
  qrImageUrl: '',
  enablePublicQr: true,
  collectionInstructions: 'Scan using BHIM UPI, Google Pay, PhonePe, or Paytm. Specify your Loan Account Number in remarks for instant automated ledger credit.',
  cbsBankCode: '1084',
  cbsSeedAccountSerial: 1001,
  cbsSeedCifSerial: 100001,
  enableSavingsAccounts: false,
  enableFixedDeposits: false,
  enableRecurringDeposits: false
};

export async function GET(request: Request) {
  const isStaff = !requireStaffSession(request).errorResponse;
  try {
    const supabase = getSupabaseAdminClient();
    const [{ data, error }, { data: seedLogs, error: seedErr }, productPerms] = await Promise.all([
      supabase.from('institution_config').select('*').eq('id', 'PRIMARY_CONFIG').maybeSingle(),
      isStaff
        ? supabase.from('audit_logs').select('payload_after').eq('action', 'CBS_NUMBERING_SEED_UPDATED').order('created_at', { ascending: false }).limit(1)
        : Promise.resolve({ data: null, error: null }),
      isStaff ? getProductPermissions(supabase) : Promise.resolve({})
    ]);
    if (seedErr) {
      console.warn('[API /api/config] Seed log read error:', seedErr.message);
    }
    const seedMeta = (seedLogs?.[0]?.payload_after && typeof seedLogs[0].payload_after === 'object' ? seedLogs[0].payload_after : {}) as any;
    const seedFields = isStaff
      ? {
          cbsBankCode: typeof seedMeta.cbsBankCode === 'string' && /^\d{4}$/.test(seedMeta.cbsBankCode) ? seedMeta.cbsBankCode : DEFAULT_CONFIG.cbsBankCode,
          cbsSeedAccountSerial: Number.isFinite(Number(seedMeta.cbsSeedAccountSerial)) && Number(seedMeta.cbsSeedAccountSerial) >= 1 ? Math.floor(Number(seedMeta.cbsSeedAccountSerial)) : DEFAULT_CONFIG.cbsSeedAccountSerial,
          cbsSeedCifSerial: Number.isFinite(Number(seedMeta.cbsSeedCifSerial)) && Number(seedMeta.cbsSeedCifSerial) >= 1 ? Math.floor(Number(seedMeta.cbsSeedCifSerial)) : DEFAULT_CONFIG.cbsSeedCifSerial,
          ...productPerms
        }
      : {};

    if (!error && !data) {
      const publicDefaults = {
        organizationName: DEFAULT_CONFIG.organizationName,
        platformTagline: DEFAULT_CONFIG.platformTagline,
        registrationNumber: DEFAULT_CONFIG.registrationNumber,
        supportEmail: DEFAULT_CONFIG.supportEmail,
        supportPhone: DEFAULT_CONFIG.supportPhone,
        nodalOfficerName: DEFAULT_CONFIG.nodalOfficerName,
        nodalOfficerContact: DEFAULT_CONFIG.nodalOfficerContact,
        headOfficeAddress: DEFAULT_CONFIG.headOfficeAddress,
        logoUrl: DEFAULT_CONFIG.logoUrl,
        upiVpa: DEFAULT_CONFIG.upiVpa,
        upiPayeeName: DEFAULT_CONFIG.upiPayeeName,
        qrImageUrl: DEFAULT_CONFIG.qrImageUrl,
        enablePublicQr: DEFAULT_CONFIG.enablePublicQr,
        collectionInstructions: DEFAULT_CONFIG.collectionInstructions
      };
      return NextResponse.json(
        { success: true, config: isStaff ? { ...DEFAULT_CONFIG, ...seedFields } : publicDefaults },
        { headers: NO_CACHE_HEADERS }
      );
    }
    if (!error && data) {
      const baseConfig = {
        organizationName: data.organization_name || DEFAULT_CONFIG.organizationName,
        platformTagline: data.platform_tagline || DEFAULT_CONFIG.platformTagline,
        registrationNumber: data.registration_number || DEFAULT_CONFIG.registrationNumber,
        supportEmail: data.support_email || DEFAULT_CONFIG.supportEmail,
        supportPhone: data.support_phone || DEFAULT_CONFIG.supportPhone,
        nodalOfficerName: data.nodal_officer_name || DEFAULT_CONFIG.nodalOfficerName,
        nodalOfficerContact: data.nodal_officer_contact || DEFAULT_CONFIG.nodalOfficerContact,
        headOfficeAddress: data.head_office_address || DEFAULT_CONFIG.headOfficeAddress,
        logoUrl: data.logo_url || DEFAULT_CONFIG.logoUrl,
        upiVpa: data.upi_vpa || DEFAULT_CONFIG.upiVpa,
        upiPayeeName: data.upi_payee_name || DEFAULT_CONFIG.upiPayeeName,
        qrImageUrl: data.qr_image_url || DEFAULT_CONFIG.qrImageUrl,
        enablePublicQr: data.enable_public_qr ?? DEFAULT_CONFIG.enablePublicQr,
        collectionInstructions: data.collection_instructions || DEFAULT_CONFIG.collectionInstructions
      };
      const config = isStaff
        ? {
            ...baseConfig,
            upiMerchantCode: data.upi_merchant_code || DEFAULT_CONFIG.upiMerchantCode,
            upiAccountNumber: data.upi_account_number || DEFAULT_CONFIG.upiAccountNumber,
            ...seedFields
          }
        : baseConfig;
      return NextResponse.json({ success: true, config }, { headers: NO_CACHE_HEADERS });
    }
  } catch (err) {
    console.error('[API /api/config] Supabase read error:', err);
  }

  const publicFallback = {
    organizationName: DEFAULT_CONFIG.organizationName,
    platformTagline: DEFAULT_CONFIG.platformTagline,
    registrationNumber: DEFAULT_CONFIG.registrationNumber,
    supportEmail: DEFAULT_CONFIG.supportEmail,
    supportPhone: DEFAULT_CONFIG.supportPhone,
    nodalOfficerName: DEFAULT_CONFIG.nodalOfficerName,
    nodalOfficerContact: DEFAULT_CONFIG.nodalOfficerContact,
    headOfficeAddress: DEFAULT_CONFIG.headOfficeAddress,
    logoUrl: DEFAULT_CONFIG.logoUrl,
    upiVpa: DEFAULT_CONFIG.upiVpa,
    upiPayeeName: DEFAULT_CONFIG.upiPayeeName,
    qrImageUrl: DEFAULT_CONFIG.qrImageUrl,
    enablePublicQr: DEFAULT_CONFIG.enablePublicQr,
    collectionInstructions: DEFAULT_CONFIG.collectionInstructions,
    enableSavingsAccounts: false,
    enableFixedDeposits: false,
    enableRecurringDeposits: false
  };
  return NextResponse.json({ success: true, config: publicFallback }, { headers: NO_CACHE_HEADERS });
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
    const config = body?.config;

    if (!config || typeof config !== 'object' || Array.isArray(config)) {
      return NextResponse.json(
        { success: false, message: 'Invalid configuration payload' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const merged = { ...DEFAULT_CONFIG, ...config };
    const supabase = getSupabaseAdminClient();

    const { error } = await supabase.from('institution_config').upsert({
      id: 'PRIMARY_CONFIG',
      organization_name: merged.organizationName,
      platform_tagline: merged.platformTagline,
      registration_number: merged.registrationNumber,
      support_email: merged.supportEmail,
      support_phone: merged.supportPhone,
      nodal_officer_name: merged.nodalOfficerName,
      nodal_officer_contact: merged.nodalOfficerContact,
      head_office_address: merged.headOfficeAddress,
      logo_url: merged.logoUrl,
      upi_vpa: merged.upiVpa,
      upi_payee_name: merged.upiPayeeName,
      upi_merchant_code: merged.upiMerchantCode,
      upi_account_number: merged.upiAccountNumber,
      qr_image_url: merged.qrImageUrl,
      enable_public_qr: merged.enablePublicQr ?? true,
      collection_instructions: merged.collectionInstructions,
      updated_at: new Date().toISOString()
    });

    if (error) {
      console.error('[API /api/config] Supabase upsert error:', error);
      return NextResponse.json(
        { success: false, message: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const cleanBankCode = String(merged.cbsBankCode || '1084').replace(/\D/g, '').padStart(4, '0').slice(0, 4);
    const cleanAccSeed = Math.max(1, Math.min(9999, Math.floor(Number(merged.cbsSeedAccountSerial) || 1001)));
    const cleanCifSeed = Math.max(1, Math.min(999999, Math.floor(Number(merged.cbsSeedCifSerial) || 100001)));
    merged.cbsBankCode = cleanBankCode;
    merged.cbsSeedAccountSerial = cleanAccSeed;
    merged.cbsSeedCifSerial = cleanCifSeed;
    const seedAuditRes = await writeServerAuditLog(supabase, auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'CBS_NUMBERING_SEED_UPDATED',
      entityType: 'INSTITUTION_CONFIG',
      entityId: 'PRIMARY_CONFIG',
      payloadAfter: { cbsBankCode: cleanBankCode, cbsSeedAccountSerial: cleanAccSeed, cbsSeedCifSerial: cleanCifSeed },
      details: `CBS numbering seed updated (Bank: ${cleanBankCode}, AccSeed: ${cleanAccSeed}, CifSeed: ${cleanCifSeed})`
    });
    if (!seedAuditRes.ok) {
      return NextResponse.json(
        { success: false, message: `Failed to persist CBS numbering seed: ${seedAuditRes.error}` },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const enableSavingsAccounts = merged.enableSavingsAccounts === true;
    const enableFixedDeposits = merged.enableFixedDeposits === true;
    const enableRecurringDeposits = merged.enableRecurringDeposits === true;
    merged.enableSavingsAccounts = enableSavingsAccounts;
    merged.enableFixedDeposits = enableFixedDeposits;
    merged.enableRecurringDeposits = enableRecurringDeposits;
    const permAuditRes = await writeServerAuditLog(supabase, auth.session, request, {
      category: 'INTENDED_ADMIN_UPDATE',
      action: 'PRODUCT_PERMISSIONS_UPDATED',
      entityType: 'INSTITUTION_CONFIG',
      entityId: 'PRIMARY_CONFIG',
      payloadAfter: { enableSavingsAccounts, enableFixedDeposits, enableRecurringDeposits },
      details: `Product permissions updated (Savings: ${enableSavingsAccounts}, FD: ${enableFixedDeposits}, RD: ${enableRecurringDeposits})`
    });
    if (!permAuditRes.ok) {
      return NextResponse.json(
        { success: false, message: `Failed to persist product permissions: ${permAuditRes.error}` },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    return NextResponse.json(
      { success: true, message: 'Configuration saved directly to Supabase', config: merged },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/config] POST error:', err);
    return NextResponse.json(
      { success: false, message: 'Internal server error' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
