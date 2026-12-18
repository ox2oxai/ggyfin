/**
 * GGY Finance - Dynamic Gateway & Webhook Configuration Engine
 * Determines conditional feature visibility across Borrower Portal, Field Officer PWA,
 * and Transactions based on whether external communications and webhooks are active.
 */

export type {
  EmailGatewayConfig,
  WhatsAppGatewayConfig,
  SmsGatewayConfig,
  StorageGatewayConfig,
  WebhookIntegrationConfig,
  GatewayConfig
} from '@nbfc/shared';

export {
  DEFAULT_GATEWAY_CONFIG,
  isSmsConfigured,
  isWhatsAppConfigured,
  isAnyCommunicationConfigured,
  isWebhookConfigured,
  isEmailConfigured
} from '@nbfc/shared';

import {
  GatewayConfig,
  DEFAULT_GATEWAY_CONFIG
} from '@nbfc/shared';

const GATEWAY_STORAGE_KEY = 'nbfc_gateway_config';

export function getGatewayConfigSync(): GatewayConfig {
  if (typeof window === 'undefined') return DEFAULT_GATEWAY_CONFIG;
  try {
    const raw = localStorage.getItem(GATEWAY_STORAGE_KEY);
    if (!raw) return DEFAULT_GATEWAY_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      email: { ...DEFAULT_GATEWAY_CONFIG.email, ...(parsed.email || {}) },
      whatsapp: { ...DEFAULT_GATEWAY_CONFIG.whatsapp, ...(parsed.whatsapp || {}) },
      sms: { ...DEFAULT_GATEWAY_CONFIG.sms, ...(parsed.sms || {}) },
      storage: { ...DEFAULT_GATEWAY_CONFIG.storage, ...(parsed.storage || {}) },
      webhooks: { ...DEFAULT_GATEWAY_CONFIG.webhooks, ...(parsed.webhooks || {}) }
    };
  } catch {
    return DEFAULT_GATEWAY_CONFIG;
  }
}

const GATEWAY_CACHE_TTL_MS = 60_000;
let gatewayCache: { value: GatewayConfig; expiresAt: number } | null = null;
let gatewayInFlight: Promise<GatewayConfig> | null = null;

export function saveGatewayConfigSync(config: GatewayConfig): void {
  gatewayCache = { value: config, expiresAt: Date.now() + GATEWAY_CACHE_TTL_MS };
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(GATEWAY_STORAGE_KEY, JSON.stringify(config));
    window.dispatchEvent(new Event('nbfc_gateway_config_updated'));
  } catch (err) {
    console.error('[GatewayConfig] Failed to save local config:', err);
  }
}

export async function getGatewayConfigAsync(): Promise<GatewayConfig> {
  if (gatewayCache && Date.now() < gatewayCache.expiresAt) return gatewayCache.value;
  if (gatewayInFlight) return gatewayInFlight;
  gatewayInFlight = (async () => {
    try {
      const res = await fetch('/api/config/gateways');
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.config) {
          saveGatewayConfigSync(data.config);
          return data.config;
        }
      }
    } catch (err) {
      console.warn('[GatewayConfig] Failed to fetch remote config, using local cache:', err);
    }
    return getGatewayConfigSync();
  })().finally(() => { gatewayInFlight = null; });
  return gatewayInFlight;
}
