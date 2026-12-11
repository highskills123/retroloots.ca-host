const { createHash, createVerify } = require('node:crypto');
const reply = (statusCode, data) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(data) });
const keys = new Map();
let access;
async function publicKey(kid, env) {
  const cached = keys.get(kid);
  if (cached && cached.until > Date.now()) return cached.key;
  if (!access || access.until < Date.now()) {
    const response = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
      method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(env.EBAY_CLIENT_ID + ':' + env.EBAY_CLIENT_SECRET).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope', signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('EBAY_AUTH_UNAVAILABLE');
    const data = await response.json();
    if (!data.access_token || !Number.isFinite(data.expires_in)) throw new Error('EBAY_AUTH_INVALID');
    access = { token: data.access_token, until: Date.now() + Math.max(0, data.expires_in - 60) * 1000 };
  }
  const response = await fetch('https://api.ebay.com/commerce/notification/v1/public_key/' + encodeURIComponent(kid), {
    headers: { Authorization: 'Bearer ' + access.token }, signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('EBAY_KEY_UNAVAILABLE');
  const data = await response.json();
  if (typeof data.key !== 'string' || !data.key.includes('BEGIN PUBLIC KEY')) throw new Error('EBAY_KEY_INVALID');
  const key = data.key.replace('-----BEGIN PUBLIC KEY-----', '-----BEGIN PUBLIC KEY-----\n').replace('-----END PUBLIC KEY-----', '\n-----END PUBLIC KEY-----');
  if (keys.size >= 100) keys.delete(keys.keys().next().value);
  keys.set(kid, { key, until: Date.now() + 3600000 });
  return key;
}
async function persist(event, id, record) {
  const { connectLambda, getStore } = require('@netlify/blobs');
  connectLambda(event);
  // Acknowledge only after durable receipt. No public route reads this store.
  // The import must remain disabled until its deletion worker is implemented.
  await getStore({ name: 'retroloots-ebay-deletion-inbox' }).setJSON(id, record);
}
function createHandler({ env = process.env, getKey = publicKey, save = persist } = {}) {
  return async event => {
    const token = env.EBAY_DELETION_VERIFICATION_TOKEN;
    const endpoint = env.EBAY_DELETION_ENDPOINT;
    if (!/^[A-Za-z0-9_-]{32,80}$/.test(token || '') || !/^https:\/\//.test(endpoint || '')) return reply(503, { error: 'NOT_CONFIGURED' });
    if (event.httpMethod === 'GET') {
      const challenge = event.queryStringParameters?.challenge_code;
      if (typeof challenge !== 'string' || !challenge.length || challenge.length > 1024) return reply(400, { error: 'INVALID_CHALLENGE' });
      return reply(200, { challengeResponse: createHash('sha256').update(challenge + token + endpoint).digest('hex') });
    }
    if (event.httpMethod !== 'POST') return reply(405, { error: 'METHOD_NOT_ALLOWED' });
    if (!env.EBAY_CLIENT_ID || !env.EBAY_CLIENT_SECRET) return reply(503, { error: 'NOT_CONFIGURED' });
    if (typeof event.body !== 'string' || event.body.length > 24000) return reply(413, { error: 'BODY_TOO_LARGE' });
    let message, signature;
    try {
      const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
      if (Buffer.byteLength(raw) > 16000) return reply(413, { error: 'BODY_TOO_LARGE' });
      message = JSON.parse(raw);
      const header = Object.entries(event.headers || {}).find(([k]) => k.toLowerCase() === 'x-ebay-signature')?.[1];
      if (typeof header !== 'string' || header.length > 4096) throw new Error();
      signature = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(signature.kid || '') || typeof signature.signature !== 'string') throw new Error();
      if (message.metadata?.topic !== 'MARKETPLACE_ACCOUNT_DELETION' || typeof message.notification?.notificationId !== 'string' || !message.notification?.data?.userId) throw new Error();
    } catch { return reply(400, { error: 'INVALID_NOTIFICATION' }); }
    try {
      const key = await getKey(signature.kid, env);
      const verifier = createVerify('SHA1'); // Algorithm specified by eBay's notification SDK.
      verifier.update(JSON.stringify(message));
      if (!verifier.verify(key, signature.signature, 'base64')) return reply(412, { error: 'INVALID_SIGNATURE' });
      // Key by the authenticated payload: retries cannot generate unbounded duplicates.
      const id = createHash('sha256').update(JSON.stringify(message)).digest('hex');
      await save(event, id, { status: 'pending', receivedAt: new Date().toISOString(), notification: message.notification });
      return reply(202, { received: true });
    } catch { return reply(503, { error: 'RETRY_LATER' }); }
  };
}
exports.handler = createHandler();
exports.createHandler = createHandler;

