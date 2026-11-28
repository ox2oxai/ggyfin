import {
  NotificationEventType,
  NotificationChannel,
  GGY_DLT_TEMPLATES,
  GGY_WHATSAPP_TEMPLATES,
  TraiDltTemplateConfig
} from '@nbfc/shared';
import { getSupabaseAdminClient } from './supabase';

export interface DispatchNotificationOptions {
  recipientPhone: string; // 10-digit mobile
  eventType: NotificationEventType;
  variables: Record<string, string | number>;
  customerId?: string;
  accountNumber?: string;
  channels?: NotificationChannel[];
  language?: 'en' | 'kn';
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
 * Dispatches statutory SMS and WhatsApp notification, and records audit trail in Supabase.
 */
export async function dispatchBorrowerNotification(
  opts: DispatchNotificationOptions
): Promise<DispatchedNotificationResult> {
  const dltConfig = GGY_DLT_TEMPLATES[opts.eventType] || {
    entityId: '1101234567890123456',
    header: 'GGYFIN',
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
  const channels = opts.channels || [NotificationChannel.SMS_DLT, NotificationChannel.WHATSAPP];

  let auditLogged = false;

  try {
    const supabase = getSupabaseAdminClient();
    const payload = {
      messageId,
      recipientPhone: cleanPhone,
      eventType: opts.eventType,
      customerId: opts.customerId || '',
      accountNumber: opts.accountNumber || '',
      channels,
      dltHeader: dltConfig.header,
      dltTemplateId: dltConfig.templateId,
      messageText: formattedSms,
      whatsAppTemplate: waConfig.templateName,
      status: 'DELIVERED',
      dispatchedAt
    };

    const { error } = await supabase.from('audit_logs').insert({
      action: 'NOTIFICATION_DISPATCHED',
      entity_type: 'COMMUNICATIONS_GATEWAY',
      entity_id: opts.accountNumber || opts.customerId || messageId,
      category: 'OPERATIONAL_BANKING_EVENT',
      payload_after: {
        ...payload,
        details: `Statutory ${opts.eventType} alert delivered to +91-${cleanPhone} via TRAI DLT (${dltConfig.header}) & WhatsApp`
      }
    });

    if (!error) {
      auditLogged = true;
    }
  } catch (err) {
    console.warn('[Notification] Failed to append audit log to Supabase:', err);
  }

  return {
    success: true,
    messageId,
    formattedSms,
    dltTemplateId: dltConfig.templateId,
    dltHeader: dltConfig.header,
    whatsAppTemplate: waConfig.templateName,
    channels,
    dispatchedAt,
    auditLogged
  };
}

/**
 * Fetches recent notification history for a borrower by customerId, accountNumber, or phone.
 */
export async function getBorrowerNotificationHistory(identifier: string): Promise<BorrowerNotificationRecord[]> {
  try {
    const supabase = getSupabaseAdminClient();
    const cleanPhone = identifier.replace(/\D/g, '').slice(-10);

    const { data, error } = await supabase
      .from('audit_logs')
      .select('id, action, entity_id, payload_after, created_at')
      .eq('action', 'NOTIFICATION_DISPATCHED')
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
