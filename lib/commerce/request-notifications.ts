import { Resend } from 'resend';
import { EMAIL_SENDERS, getFromAddress } from '@/lib/email-config';
import { allowRequestNotifications } from './request-database.mjs';
import { preorderAcknowledgementCopy } from '@/lib/preorder/customer-acknowledgement';
import type { validatedRequest } from './nonmarket-order-request';

// Requests are durable before these best-effort notices. Never send from a preview.
export async function acknowledgeRequest(id: string, draft: ReturnType<typeof validatedRequest>) {
  if (!allowRequestNotifications() || !process.env.RESEND_API_KEY) return null;
  const {subject, text} = preorderAcknowledgementCopy({
    _id:id, productName:'Bottled products', quantity:draft.totalUnits,
    items:draft.items, customer:draft.customer, fulfillmentType:draft.fulfillmentType,
  });
  const result = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: EMAIL_SENDERS.orders.formatted, to: draft.customer.email, reply_to: EMAIL_SENDERS.support.address,
    subject, text,
  });
  return !result.error && result.data?.id || null;
}

export async function alertRequestOwner(id: string, messageId?: string) {
  const to = process.env.ALERT_EMAIL?.split(',').map(address=>address.trim()).filter(Boolean);
  if (!allowRequestNotifications() || !process.env.RESEND_API_KEY || !to?.length) return;
  await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: getFromAddress('alert'), to,
    subject: messageId ? 'New website order question' : 'New website order request',
    text: `Review request ${id.slice(-12)} in the merchant inbox. No payment or reservation has been made.\nhttps://tasteofgratitude.shop/admin/nonmarket-orders`,
  });
}
