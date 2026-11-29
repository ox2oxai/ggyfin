import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GATEWAY_CONFIG,
  GatewayConfig,
  isSmsConfigured,
  isWhatsAppConfigured,
  isAnyCommunicationConfigured,
  isWebhookConfigured,
  isEmailConfigured
} from './gateway.dto.js';

describe('Gateway & Webhook Dynamic Configuration Engine', () => {
  it('DEFAULT_GATEWAY_CONFIG has external communications and webhooks unconfigured/disabled by default', () => {
    assert.strictEqual(DEFAULT_GATEWAY_CONFIG.sms.enabled, false);
    assert.strictEqual(DEFAULT_GATEWAY_CONFIG.whatsapp.enabled, false);
    assert.strictEqual(DEFAULT_GATEWAY_CONFIG.webhooks.enabled, false);
    assert.strictEqual(DEFAULT_GATEWAY_CONFIG.email.enabled, false);
    assert.strictEqual(isSmsConfigured(DEFAULT_GATEWAY_CONFIG), false);
    assert.strictEqual(isWhatsAppConfigured(DEFAULT_GATEWAY_CONFIG), false);
    assert.strictEqual(isAnyCommunicationConfigured(DEFAULT_GATEWAY_CONFIG), false);
    assert.strictEqual(isWebhookConfigured(DEFAULT_GATEWAY_CONFIG), false);
    assert.strictEqual(isEmailConfigured(DEFAULT_GATEWAY_CONFIG), false);
  });

  describe('isSmsConfigured', () => {
    it('returns false for null or undefined config', () => {
      assert.strictEqual(isSmsConfigured(null), false);
      assert.strictEqual(isSmsConfigured(undefined), false);
    });

    it('returns false when enabled is true but dltEntityId or senderHeader are empty', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        sms: {
          enabled: true,
          dltEntityId: '   ',
          senderHeader: 'GGYFIN',
          provider: 'Airtel'
        }
      };
      assert.strictEqual(isSmsConfigured(cfg), false);

      cfg.sms.dltEntityId = '1401552890000041289';
      cfg.sms.senderHeader = '';
      assert.strictEqual(isSmsConfigured(cfg), false);
    });

    it('returns true when enabled is true and valid DLT entity ID and sender header are set', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        sms: {
          enabled: true,
          dltEntityId: '1401552890000041289',
          senderHeader: 'GGYFIN',
          provider: 'Airtel IQ TRAI DLT'
        }
      };
      assert.strictEqual(isSmsConfigured(cfg), true);
    });
  });

  describe('isWhatsAppConfigured', () => {
    it('returns false when disabled even with credentials', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        whatsapp: {
          enabled: false,
          wabaId: '928471928471',
          phoneNumberId: '10840192847192',
          cloudApiVersion: 'v20.0',
          webhookSecret: 'secret'
        }
      };
      assert.strictEqual(isWhatsAppConfigured(cfg), false);
    });

    it('returns true when enabled and wabaId + phoneNumberId are present', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        whatsapp: {
          enabled: true,
          wabaId: '928471928471',
          phoneNumberId: '10840192847192',
          cloudApiVersion: 'v20.0',
          webhookSecret: 'secret'
        }
      };
      assert.strictEqual(isWhatsAppConfigured(cfg), true);
    });
  });

  describe('isAnyCommunicationConfigured', () => {
    it('returns false when both SMS and WhatsApp are unconfigured', () => {
      assert.strictEqual(isAnyCommunicationConfigured(DEFAULT_GATEWAY_CONFIG), false);
    });

    it('returns true if only SMS is configured', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        sms: {
          enabled: true,
          dltEntityId: '1401552890000041289',
          senderHeader: 'GGYFIN',
          provider: 'Airtel'
        }
      };
      assert.strictEqual(isAnyCommunicationConfigured(cfg), true);
    });

    it('returns true if only WhatsApp is configured', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        whatsapp: {
          enabled: true,
          wabaId: '928471928471',
          phoneNumberId: '10840192847192',
          cloudApiVersion: 'v20.0',
          webhookSecret: 'secret'
        }
      };
      assert.strictEqual(isAnyCommunicationConfigured(cfg), true);
    });
  });

  describe('isWebhookConfigured', () => {
    it('returns false when disabled', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        webhooks: {
          enabled: false,
          loanEventsUrl: 'https://core.bank.in/webhooks/loans'
        }
      };
      assert.strictEqual(isWebhookConfigured(cfg), false);
    });

    it('returns false when enabled but no URLs specified', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        webhooks: {
          enabled: true,
          loanEventsUrl: '  ',
          repaymentEventsUrl: ''
        }
      };
      assert.strictEqual(isWebhookConfigured(cfg), false);
    });

    it('returns true when enabled and at least one endpoint URL is populated', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        webhooks: {
          enabled: true,
          loanEventsUrl: 'https://core.bank.in/webhooks/loans'
        }
      };
      assert.strictEqual(isWebhookConfigured(cfg), true);
    });
  });

  describe('isEmailConfigured', () => {
    it('returns false when disabled', () => {
      assert.strictEqual(isEmailConfigured(DEFAULT_GATEWAY_CONFIG), false);
    });

    it('returns true when enabled and smtpHost + fromAddress are populated', () => {
      const cfg: GatewayConfig = {
        ...DEFAULT_GATEWAY_CONFIG,
        email: {
          enabled: true,
          smtpHost: 'smtp.sendgrid.net',
          smtpPort: 587,
          secure: false,
          username: 'apikey',
          fromAddress: 'alerts@ggyfinance.in'
        }
      };
      assert.strictEqual(isEmailConfigured(cfg), true);
    });
  });
});
