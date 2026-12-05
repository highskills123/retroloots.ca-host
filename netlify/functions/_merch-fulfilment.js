const { getStore, connectLambda } = require('@netlify/blobs');
const { printify } = require('./_merch');
async function fulfillMerch(event, session) {
  if (session.payment_status !== 'paid' || session.currency !== 'cad') throw new Error('MERCH_NOT_PAID');
  const id = session.metadata?.merchOrderId;
  if (!/^[a-f0-9-]{36}$/.test(id || '')) throw new Error('INVALID_MERCH_ORDER');
  connectLambda(event);
  // Legacy Lambda provides the edge store. A missing/stale payment record fails
  // closed; Stripe retries the webhook after the write has propagated.
  const store = getStore({ name:'retroloots-merch-orders' });
  const record = await store.get(id, { type:'json' });
  if (!record || record.stripe_session !== session.id || session.amount_total !== record.total) throw new Error('MERCH_ORDER_MISMATCH');
  if (record.status === 'submitted') return;
  // Printify external_id uniqueness makes retries and concurrent Stripe events safe.
  const order = await printify('orders.json', {
    external_id: session.id, label: 'RL-' + id.slice(0,8),
    line_items: record.lines.map(({ product_id, variant_id, quantity }) => ({ product_id, variant_id, quantity })),
    address_to: record.address, shipping_method:1, send_shipping_notification:true,
  });
  await store.setJSON(id, { ...record, status:'submitted', printify_order_id:order.id, paid_at:new Date().toISOString() });
}
module.exports = { fulfillMerch };
