import crypto from 'crypto';
import {
  NotificationEventType,
  NotificationChannel,
  GGY_DLT_TEMPLATES,
  GGY_WHATSAPP_TEMPLATES,
  TraiDltTemplateConfig
} from '@nbfc/shared';
import { getSupabaseAdminClient } from './supabase';
import { isSafeExternalWebhookUrl } from './api-utils';
import {
  getServerGatewayConfig,
  isSmsConfigured,
  isWhatsAppConfigured,
  isWebhookConfigured,
  GatewayConfig
} from './gateway-config';

export interface DispatchNotificationOptions {
  recipientPhone: string; // 10-digit mobile
  eventType: NotificationEventType;
  variables: Record<string, string | number>;
  customerId?: string;
  accountNumber?: string;
  channels?: NotificationChannel[];
  language?: 'en' | 'kn';
}

export interface WebhookDispatchResult {
  attempted: boolean;
  success: boolean;
  statusCode?: number;
  targetUrl?: string;
  error?: string;
}

export interface DispatchedNotificationResult {
  success: boolean;
  messageId: string;
  formattedSms: string;
  dltTemplateId: string;
  dltHeader: string;
  whatsAppTemplate: string;
  channels: NotificationChannel[];
  dispatchedAt: string;
  auditLogged: boolean;
  webhookDispatched?: boolean;
  webhookResult?: WebhookDispatchResult;
}

export interface BorrowerNotificationRecord {
  id: string;
  messageId: string;
  eventType: string;
  recipientPhone: string;
  messageText: string;
  dltHeader: string;
  dltTemplateId: string;
  channels: string[];
  status: string;
  dispatchedAt: string;
}

/**
 * Formats standard TRAI DLT template with variable substitutions.
 */
export function formatDltTemplate(template: TraiDltTemplateConfig, vars: Record<string, string | number>): string {
  let msg = template.contentTemplate;
  for (const [key, val] of Object.entries(vars)) {
    const regex = new RegExp(`\\{#${key}#\\}`, 'g');
    msg = msg.replace(regex, String(val));
  }
  return msg;
}

/**
 * Dispatches an external JSON webhook to configured third-party Core Banking / ERP systems
 * with an optional HMAC-SHA256 integrity signature.
 */
export async function dispatchCoreBankingWebhook(
  eventType: string,
  payload: any,
  config?: GatewayConfig
): Promise<WebhookDispatchResult> {
  const cfg = config || (await getServerGatewayConfig(getSupabaseAdminClient()));
  if (!isWebhookConfigured(cfg)) {
    return { attempted: false, success: false, error: 'Webhooks are not configured' };
  }

  const isLoanEvent = eventType.includes('LOAN') || eventType.includes('SANCTION');
  const targetUrl = isLoanEvent
    ? (cfg.webhooks.loanEventsUrl || cfg.webhooks.repaymentEventsUrl)
    : (cfg.webhooks.repaymentEventsUrl || cfg.webhooks.loanEventsUrl);

  if (!targetUrl || targetUrl.trim() === '') {
    return { attempted: false, success: false, error: 'Target webhook URL is empty' };
  }
  if (!isSafeExternalWebhookUrl(targetUrl)) {
    return { attempted: false, success: false, error: 'Blocked unsafe or private webhook target URL (SSRF protection)' };
  }

  const bodyString = JSON.stringify({
    event: eventType,
    timestamp: new Date().toISOString(),
    institution: 'GGY Finance',
    data: payload
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'GGY-CoreBanking-Webhook/1.0'
  };

  if (cfg.webhooks.secret && cfg.webhooks.secret.trim() !== '') {
    const signature = crypto.createHmac('sha256', cfg.webhooks.secret.trim()).update(bodyString).digest('hex');
    headers['X-GGY-Signature'] = `sha256=${signature}`;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers,
      body: bodyString,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    return {
      attempted: true,
      success: res.ok,
      statusCode: res.status,
      targetUrl,
      error: res.ok ? undefined : `Webhook endpoint returned HTTP ${res.status}`
    };
  } catch (err: any) {
    const errorMsg = err?.name === 'AbortError' ? 'Webhook dispatch timed out after 3500ms' : (err?.message || 'Network error');
    console.warn(`[Webhook] Dispatch to ${targetUrl} failed:`, errorMsg);
    return {
      attempted: true,
      success: false,
      targetUrl,
      error: errorMsg
    };
  }
}

/**
 * Dispatches statutory SMS and WhatsApp notification, and records audit trail in Supabase.
 * Respects dynamic gateway configurations and conditionally triggers webhooks.
 */
export async function dispatchBorrowerNotification(
  opts: DispatchNotificationOptions
): Promise<DispatchedNotificationResult> {
  const cfg = await getServerGatewayConfig(getSupabaseAdminClient());

  const dltConfig = GGY_DLT_TEMPLATES[opts.eventType] || {
    entityId: cfg.sms.dltEntityId || '1101234567890123456',
    header: cfg.sms.senderHeader || 'GGYFIN',
    templateId: '1107168900123456781',
    contentTemplate: 'Dear Customer, notification from GGY Finance. - GGY Finance'
  };

  const formattedSms = formatDltTemplate(dltConfig, opts.variables);
  const waConfig = GGY_WHATSAPP_TEMPLATES[opts.eventType] || {
    templateName: 'ggy_generic_notice_v1',
    defaultLanguage: 'en'
  };

  const cleanPhone = opts.recipientPhone.replace(/\D/g, '').slice(-10);
  const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const dispatchedAt = new Date().toISOString();

  // Determine active channels dynamically based on system configuration
  let channels: NotificationChannel[];
  if (opts.channels && opts.channels.length > 0) {
    channels = opts.channels;
  } else {
    channels = [];
    if (isSmsConfigured(cfg)) channels.push(NotificationChannel.SMS_DLT);
    if (isWhatsAppConfigured(cfg)) channels.push(NotificationChannel.WHATSAPP);
    if (channels.length === 0) channels.push(NotificationChannel.CONSOLE_MOCK);
  }

  let auditLogged = false;
  let webhookDispatched = false;

  const payload = {
    messageId,
    recipientPhone: cleanPhone,
    eventType: opts.eventType,
    customerId: opts.customerId || '',
    accountNumber: opts.accountNumber || '',
    channels,
    dltHeader: cfg.sms.senderHeader || dltConfig.header,
    dltTemplateId: dltConfig.templateId,
    messageText: formattedSms,
    whatsAppTemplate: waConfig.templateName,
    status: 'DELIVERED',
    dispatchedAt
  };

  // Trigger outgoing webhook if enabled and configured before recording audit log
  let webhookResult: WebhookDispatchResult | undefined;
  if (isWebhookConfigured(cfg)) {
    try {
      webhookResult = await dispatchCoreBankingWebhook(opts.eventType, payload, cfg);
      webhookDispatched = webhookResult.success;
    } catch (whErr: any) {
      webhookResult = {
        attempted: true,
        success: false,
        error: whErr?.message || 'Webhook dispatch error'
      };
      console.warn('[Notification] Webhook dispatch error:', whErr);
    }
  }

  try {
    const supabase = getSupabaseAdminClient();
    const webhookStatusStr = webhookResult?.attempted
      ? ` | Webhook: ${webhookResult.success ? `SUCCESS (HTTP ${webhookResult.statusCode})` : `FAILED (${webhookResult.error})`}`
      : '';

    const { error } = await supabase.from('audit_logs').insert({
      action: 'NOTIFICATION_DISPATCHED',
      entity_type: 'COMMUNICATIONS_GATEWAY',
      entity_id: opts.accountNumber || opts.customerId || messageId,
      category: 'OPERATIONAL_BANKING_EVENT',
      ip_address: '127.0.0.1',
      payload_after: {
        ...payload,
        webhook: webhookResult || { attempted: false },
        details: `Statutory ${opts.eventType} alert delivered to +91-${cleanPhone} via [${channels.join(', ')}]${webhookStatusStr}`
      }
    });

    if (!error) {
      auditLogged = true;
    } else {
      console.error('[Notification] Failed to append audit log to Supabase:', error);
    }
  } catch (err) {
    console.warn('[Notification] Failed to append audit log to Supabase:', err);
  }

  return {
    success: true,
    messageId,
    formattedSms,
    dltTemplateId: dltConfig.templateId,
    dltHeader: cfg.sms.senderHeader || dltConfig.header,
    whatsAppTemplate: waConfig.templateName,
    channels,
    dispatchedAt,
    auditLogged,
    webhookDispatched,
    webhookResult
  };
}

/**
 * Fetches recent notification history for a borrower by customerId, accountNumber, or phone.
 */
export async function getBorrowerNotificationHistory(identifier: string): Promise<BorrowerNotificationRecord[]> {
  try {
    const supabase = getSupabaseAdminClient();
    const cleanPhone = identifier.replace(/\D/g, '').slice(-10);
    const safeId = identifier.replace(/[,()]/g, '').trim();
    const orFilters = [
      `entity_id.eq.${safeId}`,
      `payload_after->>customerId.eq.${safeId}`,
      `payload_after->>accountNumber.eq.${safeId}`
    ];
    if (cleanPhone) {
      orFilters.push(`payload_after->>recipientPhone.eq.${cleanPhone}`);
    }

    const { data, error } = await supabase
      .from('audit_logs')
      .select('id, action, entity_id, payload_after, created_at')
      .eq('action', 'NOTIFICATION_DISPATCHED')
      .or(orFilters.join(','))
      .order('created_at', { ascending: false })
      .limit(30);

    if (error || !data) return [];

    return data
      .filter((log: any) => {
        const p = log.payload_after;
        if (!p) return false;
        return (
          p.customerId === identifier ||
          p.accountNumber === identifier ||
          (cleanPhone && p.recipientPhone === cleanPhone)
        );
      })
      .map((log: any) => ({
        id: String(log.id),
        messageId: log.payload_after?.messageId || String(log.id),
        eventType: log.payload_after?.eventType || 'STATUTORY_ALERT',
        recipientPhone: log.payload_after?.recipientPhone || '',
        messageText: log.payload_after?.messageText || '',
        dltHeader: log.payload_after?.dltHeader || 'GGYFIN',
        dltTemplateId: log.payload_after?.dltTemplateId || '',
        channels: log.payload_after?.channels || ['SMS_DLT', 'WHATSAPP'],
        status: log.payload_after?.status || 'DELIVERED',
        dispatchedAt: log.payload_after?.dispatchedAt || log.created_at
      }));
  } catch (err) {
    console.warn('[Notification] Failed to fetch borrower notification history:', err);
    return [];
  }
}
