const { reply } = require('./_merch');
exports.handler = async event => {
  if(event.httpMethod !== 'GET') return reply(405,{error:'METHOD_NOT_ALLOWED'});
  const id=event.queryStringParameters?.session_id;
  if(!/^cs_(live|test)_[A-Za-z0-9]{20,}$/.test(id||'')) return reply(400,{error:'INVALID_SESSION'});
  try {
    const session=await require('stripe')(process.env.STRIPE_SECRET_KEY).checkout.sessions.retrieve(id);
    return reply(200,{paid:session.payment_status==='paid' && session.currency==='cad' && !!session.metadata?.merchOrderId});
  } catch { return reply(503,{error:'STATUS_UNAVAILABLE'}); }
};
