// The caller supplies the dispatch-gated Square Sandbox client. No production
// provider, credential, or notification API is accessible in this helper.
const approvedLocation = 'LYSFJ7XXCPQG5';
const usd = money => money?.amount === 1199 && money.currency === 'USD';
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

async function refund({ square, report, eventually, check }) {
  const { paymentId, orderId } = report;
  // Never retry an ambiguous POST. The same deterministic key is recoverable
  // from the QA order ID if independent reconciliation becomes necessary.
  const response = await square('/v2/refunds', 'POST', {
    idempotency_key: 'cert-ref-' + orderId, payment_id: paymentId,
    amount_money: {amount:1199,currency:'USD'}, reason:'Isolated Preview checkout certification refund'
  });
  const id = response.body?.refund?.id;
  check('real Sandbox refund submitted',response.ok && validId(id));
  report.refundId = id;
  const exact = await eventually(async () => {
    const read = await square('/v2/refunds/' + encodeURIComponent(id));
    const row = read.body?.refund;
    return read.ok && row?.status === 'COMPLETED' ? row : null;
  },30,1800);
  check('independently verified full Square Sandbox refund',
    exact?.id === id && exact.payment_id === paymentId && usd(exact.amount_money));
  report.refundVerified = true;
}

async function eventsRecorded(db, orderId, paymentId, refundId) {
  // Square may deliver both created and updated for one object. Require
  // processed signed events for both provider IDs, not a global last-N scan.
  const events = await db.all(
    "SELECT event_id,event_type,result_json FROM webhook_events WHERE provider='square' AND status='processed' " +
    "AND json_extract(CASE WHEN json_valid(result_json) THEN result_json ELSE '{}' END,'$.orderId')=?", orderId);
  const ids = new Set();
  let paid = false, refunded = false;
  for (const event of events) {
    const result = JSON.parse(event.result_json);
    if (!event.event_id || ids.has(event.event_id) || result.orderId !== orderId) return false;
    ids.add(event.event_id);
    if (result.kind === 'captured_or_replayed') {
      if (!['payment.created','payment.updated','payment.completed'].includes(event.event_type) ||
          result.providerObjectId !== paymentId || result.paymentId !== paymentId) return false;
      paid = true;
    } else if (result.kind === 'refunded_or_replayed') {
      if (!['refund.created','refund.updated'].includes(event.event_type) ||
          result.providerObjectId !== refundId || result.paymentId !== paymentId) return false;
      refunded = true;
    }
  }
  return paid && refunded;
}

export async function verifySandboxCapture(ctx) {
  const { db, square, report, check, eventually } = ctx;
  const { orderId, paymentId } = report;
  check('sandbox order and payment identities present',
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(orderId) && validId(paymentId));
  const read = await square('/v2/payments/' + encodeURIComponent(paymentId));
  const payment = read.body?.payment;
  check('independent Square Sandbox capture matches this QA order, location and amount',
    read.ok && payment?.id === paymentId && payment.status === 'COMPLETED' &&
    payment.reference_id === orderId && payment.location_id === approvedLocation &&
    validId(payment.order_id) && usd(payment.amount_money));
  report.captureVerified = true;
  // Preserve the paid-state assertion. A broken database or a missing signed
  // event must never strand an independently confirmed sandbox capture.
  let paidOnce = false;
  try {
    const recorded = await db.get('SELECT payment_status,amount_paid_cents,square_order_id FROM orders WHERE id=?',orderId);
    const payments = await db.all("SELECT square_payment_id,amount_cents,currency FROM payments WHERE order_id=? AND status='COMPLETED'",orderId);
    paidOnce = recorded?.payment_status === 'paid' && recorded.square_order_id === payment.order_id &&
      Number(recorded.amount_paid_cents) === 1199 && payments.length === 1 &&
      payments[0].square_payment_id === paymentId && Number(payments[0].amount_cents) === 1199 && payments[0].currency === 'USD';
  } finally {
    await refund(ctx);
  }
  check('Turso marks order paid exactly once',paidOnce);
  const { refundId } = report;
  const reconciled = await eventually(async () => {
    const row = await db.get('SELECT payment_status FROM orders WHERE id=?',orderId);
    return row?.payment_status === 'refunded' && await eventsRecorded(db,orderId,paymentId,refundId);
  },30,2000);
  check('signed Square payment and refund events reconciled this order',Boolean(reconciled));
  const rows = await db.all(
    'SELECT order_id,payment_id,refund_id,amount_cents,currency FROM square_refund_entries WHERE order_id=? OR payment_id=? OR refund_id=?',
    orderId,paymentId,refundId);
  check('exactly one full refund in the matching ledger',
    rows.length === 1 && rows[0].order_id === orderId && rows[0].payment_id === paymentId &&
    rows[0].refund_id === refundId && Number(rows[0].amount_cents) === 1199 && rows[0].currency === 'USD');
  report.refundReconciled = true;
}
