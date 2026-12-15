import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  emailEnabled: false,
  sendEmail: vi.fn(),
  updateSubscription: vi.fn()
}));

// No real network, message provider or database is used in this regression.
vi.mock('../lib/db-optimized', () => ({
  connectToDatabase: vi.fn(async () => ({
    db: {
      collection: (name: string) => {
        if (name === 'notification_preferences') {
          return {
            findOne: async () => ({
              email: 'test@example.invalid',
              pushEnabled: true,
              emailEnabled: mocks.emailEnabled,
              nearbyMarkets: true
            })
          };
        }
        if (name === 'push_subscriptions') {
          return {
            findOne: async () => ({ isActive: true, subscription: { endpoint: 'https://example.invalid' } }),
            updateOne: mocks.updateSubscription
          };
        }
        if (name === 'notification_logs') {
          return { insertOne: async () => ({ acknowledged: true }) };
        }
        throw new Error(`Unexpected collection: ${name}`);
      }
    }
  }))
}));
vi.mock('../lib/resend-email', () => ({ sendEmail: mocks.sendEmail }));
vi.mock('../lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

import {
  MARKET_LOCATIONS,
  NOTIFICATION_TYPES,
  sendBulkNotification,
  sendLocationNotification,
  sendNotification
} from '../lib/push-notifications';

describe('notification delivery truth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sendEmail.mockReset();
    mocks.emailEnabled = false;
  });

  it('does not claim a push send just because an active subscription exists', async () => {
    const result = await sendNotification('test@example.invalid', NOTIFICATION_TYPES.WELCOME, {});
    expect(result).toEqual({ push: false, email: false, sms: false });
    expect(mocks.updateSubscription).not.toHaveBeenCalled();
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('counts unsent notifications as skipped, not sent', async () => {
    const result = await sendBulkNotification(['test@example.invalid'], NOTIFICATION_TYPES.WELCOME, {});
    expect(result).toEqual({ sent: 0, failed: 0, skipped: 1 });
  });

  it('does not announce that a nearby-market alert was delivered when it was not', async () => {
    const result = await sendLocationNotification('test@example.invalid', {
      lat: 33.4068,
      lng: -84.7586
    });
    expect(result).toMatchObject({ sent: false, reason: 'delivery_unavailable' });
  });

  it('excludes paused markets from live location marketing', () => {
    expect(MARKET_LOCATIONS.map((market) => market.id)).toEqual(['serenbe']);
  });

  it.each([
    ['provider rejection', { success: false, provider: 'resend' }],
    ['mock success', { success: true, provider: 'mock', messageId: 'MOCK_fixture' }],
    ['unknown provider', { success: true, provider: 'other', messageId: 'fixture-id' }],
    ['missing receipt', { success: true, provider: 'resend' }],
    ['empty receipt', { success: true, provider: 'resend', messageId: '   ' }],
    ['missing result', undefined]
  ])('does not count %s as an accepted channel', async (_label, receipt) => {
    mocks.emailEnabled = true;
    mocks.sendEmail.mockResolvedValue(receipt);

    expect(await sendNotification('test@example.invalid', NOTIFICATION_TYPES.WELCOME, {}))
      .toEqual({ push: false, email: false, sms: false });
    expect(await sendBulkNotification(['test@example.invalid'], NOTIFICATION_TYPES.WELCOME, {}))
      .toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(await sendLocationNotification('test@example.invalid', { lat: 33.4068, lng: -84.7586 }))
      .toMatchObject({ sent: false, reason: 'delivery_unavailable' });
  });

  it('preserves actual email provider acceptance without claiming final delivery', async () => {
    mocks.emailEnabled = true;
    mocks.sendEmail.mockResolvedValue({ success: true, provider: 'resend', messageId: 'accepted-fixture-id' });

    expect(await sendNotification('test@example.invalid', NOTIFICATION_TYPES.WELCOME, {}))
      .toEqual({ push: false, email: true, sms: false });
    expect(mocks.sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'test@example.invalid',
      subject: expect.any(String),
      html: expect.any(String),
      text: expect.any(String),
      listUnsubscribeUrl: expect.stringContaining('/unsubscribe?email=')
    }));
    expect(await sendBulkNotification(['test@example.invalid'], NOTIFICATION_TYPES.WELCOME, {}))
      .toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(await sendLocationNotification('test@example.invalid', { lat: 33.4068, lng: -84.7586 }))
      .toMatchObject({ sent: true, market: 'Serenbe Farmers Market' });
  });

  it('keeps a thrown email-provider failure unsuccessful without retrying', async () => {
    mocks.emailEnabled = true;
    mocks.sendEmail.mockRejectedValue(new Error('synthetic provider failure'));
    expect(await sendBulkNotification(['test@example.invalid'], NOTIFICATION_TYPES.WELCOME, {}))
      .toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
  });
});
