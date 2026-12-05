const { randomUUID } = require('node:crypto');
const { getStore, connectLambda } = require('@netlify/blobs');
const { reply, configured, quote } = require('./_merch');
exports.handler = async event => {
  if (event.httpMethod !== 'POST') return reply(405, { error: 'METHOD_NOT_ALLOWED' });
  if (!configured()) return reply(503, { error: 'CHECKOUT_NOT_READY' });
  let body;
  try { if ((event.body || '').length > 20000) throw Error(); body = JSON.parse(event.body); }
  catch { return reply(400, { error: 'INVALID_REQUEST' }); }
  try {
    const q = await quote(body.items, body.address);
    // No order is submitted to Printify until Stripe confirms a paid session.
    if (!body.confirm) return reply(200, { currency: 'CAD', subtotal: q.subtotal, shipping: q.shipping, total: q.subtotal + q.shipping });
    if (body.expectedTotal !== q.subtotal + q.shipping) return reply(409, { error: 'QUOTE_CHANGED', subtotal: q.subtotal, shipping: q.shipping, total: q.subtotal + q.shipping });
    connectLambda(event);
    const store = getStore({ name: 'retroloots-merch-orders' });
    const id = randomUUID();
    await store.setJSON(id, { ...q, status: 'awaiting_payment', total: q.subtotal + q.shipping }, { onlyIfNew: true });
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    const a = q.address;
    const session = await stripe.checkout.sessions.create({
      mode: 'payment', payment_method_types: ['card'], customer_email: a.email,
      adaptive_pricing: { enabled: false },
      line_items: q.lines.map(l => ({ price_data: { currency: 'cad', product_data: { name: l.title }, unit_amount: l.unit_amount }, quantity: l.quantity })),
      shipping_options: [{ shipping_rate_data: { type: 'fixed_amount', fixed_amount: { amount: q.shipping, currency: 'cad' }, display_name: 'Livraison standard / Standard delivery' } }],
      payment_intent_data: { shipping: { name: a.first_name + ' ' + a.last_name, phone: a.phone, address: { line1:a.address1, line2:a.address2, city:a.city, postal_code:a.zip, state:a.region, country:a.country } } },
      metadata: { merchOrderId: id },
      expires_at: Math.floor(Date.now()/1000) + 1800,
      success_url: `${process.env.URL || 'https://retroloots-ca.netlify.app'}/vetements.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.URL || 'https://retroloots-ca.netlify.app'}/vetements.html#merch-delivery`,
      custom_text: { submit: { message: 'Vêtements fabriqués sur commande et expédiés par nos partenaires Printify. / Clothing made to order and shipped by Printify partners.' } },
    }, { idempotencyKey: 'merch-session-' + id });
    await store.setJSON(id, { ...q, status: 'awaiting_payment', total: q.subtotal + q.shipping, stripe_session: session.id });
    return reply(200, { url: session.url });
  } catch (error) {
    console.error('Merch checkout:', error.message);
    const bad = ['INVALID_CART','INVALID_ADDRESS','VARIANT_UNAVAILABLE'].includes(error.message);
    return reply(bad ? 400 : 503, { error: bad ? error.message : 'CHECKOUT_UNAVAILABLE' });
  }
};