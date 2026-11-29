/**
 * GGY Finance - Gateway and Webhook Configuration Types & Predicates
 * Symmetrically shared across API backend, Web portal, Field Officer PWA, and shared test suites.
 */

export interface EmailGatewayConfig {
  enabled: boolean;
  smtpHost: string;
  smtpPort: number;
  secure: boolean;
  username: string;
  fromAddress: string;
}

export interface WhatsAppGatewayConfig {
  enabled: boolean;
  phoneNumberId: string;
  wabaId: string;
  cloudApiVersion: string;
  webhookSecret: string;
  webhookCallbackUrl?: string;
}

export interface SmsGatewayConfig {
  enabled: boolean;
  dltEntityId: string;
  senderHeader: string;
  provider: string;
  apiKey?: string;
}

export interface StorageGatewayConfig {
  enabled: boolean;
  provider: 'LOCAL' | 'AWS_S3' | 'CLOUDFLARE_R2';
  bucketName: string;
  region: string;
  encryption: string;
}

export interface WebhookIntegrationConfig {
  enabled: boolean;
  loanEventsUrl?: string;
  repaymentEventsUrl?: string;
  secret?: string;
}

export interface GatewayConfig {
  email: EmailGatewayConfig;
  whatsapp: WhatsAppGatewayConfig;
  sms: SmsGatewayConfig;
  storage: StorageGatewayConfig;
  webhooks: WebhookIntegrationConfig;
}

export const DEFAULT_GATEWAY_CONFIG: GatewayConfig = {
  email: {
    enabled: false,
    smtpHost: '',
    smtpPort: 587,
    secure: false,
    username: '',
    fromAddress: ''
  },
  whatsapp: {
    enabled: false,
    phoneNumberId: '',
    wabaId: '',
    cloudApiVersion: 'v20.0',
    webhookSecret: '',
    webhookCallbackUrl: ''
  },
  sms: {
    enabled: false,
    dltEntityId: '',
    senderHeader: '',
    provider: 'AIRTEL_IQ_DLT',
    apiKey: ''
  },
  storage: {
    enabled: true,
    provider: 'LOCAL',
    bucketName: 'ggy-kyc-vault-secure',
    region: 'ap-south-1',
    encryption: 'AES-256-GCM Envelope Active'
  },
  webhooks: {
    enabled: false,
    loanEventsUrl: '',
    repaymentEventsUrl: '',
    secret: ''
  }
};

export function isSmsConfigured(config?: GatewayConfig | null): boolean {
  if (!config?.sms) return false;
  return Boolean(
    config.sms.enabled &&
    config.sms.dltEntityId &&
    config.sms.dltEntityId.trim() !== '' &&
    config.sms.senderHeader &&
    config.sms.senderHeader.trim() !== ''
  );
}

export function isWhatsAppConfigured(config?: GatewayConfig | null): boolean {
  if (!config?.whatsapp) return false;
  return Boolean(
    config.whatsapp.enabled &&
    config.whatsapp.wabaId &&
    config.whatsapp.wabaId.trim() !== '' &&
    config.whatsapp.phoneNumberId &&
    config.whatsapp.phoneNumberId.trim() !== ''
  );
}

export function isAnyCommunicationConfigured(config?: GatewayConfig | null): boolean {
  return isSmsConfigured(config) || isWhatsAppConfigured(config);
}

export function isWebhookConfigured(config?: GatewayConfig | null): boolean {
  if (!config?.webhooks) return false;
  return Boolean(
    config.webhooks.enabled &&
    ((config.webhooks.loanEventsUrl && config.webhooks.loanEventsUrl.trim() !== '') ||
     (config.webhooks.repaymentEventsUrl && config.webhooks.repaymentEventsUrl.trim() !== ''))
  );
}

export function isEmailConfigured(config?: GatewayConfig | null): boolean {
  if (!config?.email) return false;
  return Boolean(
    config.email.enabled &&
    config.email.smtpHost &&
    config.email.smtpHost.trim() !== '' &&
    config.email.fromAddress &&
    config.email.fromAddress.trim() !== ''
  );
}
