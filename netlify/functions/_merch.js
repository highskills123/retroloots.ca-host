const PRODUCT_IDS = Object.freeze([
  '6b134b53ff0b1435e201409e', '6b134c90fde6d66d7002234d',
  '6b134da1d944034244065999', '6b134e0e2b98876d01085c14',
  '6b134e9393b562136e05cd67', '6b134f71bd6cc083700b26d1',
  '6b134fdef159f4e0c8059284', '6b1350c8fde6d66d70022786',
]);
const SHOP = '30002497';
let cached;
const reply = (statusCode, data) => ({ statusCode, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(data) });
function configured() {
  return Boolean(process.env.PRINTIFY_API_TOKEN && process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET && process.env.MERCH_CHECKOUT_ENABLED === 'true');
}
async function printify(path, body) {
  if (!process.env.PRINTIFY_API_TOKEN) throw new Error('PRINTIFY_NOT_CONFIGURED');
  const res = await fetch(`https://api.printify.com/v1/shops/${SHOP}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${process.env.PRINTIFY_API_TOKEN}`, 'User-Agent': 'RetroLoots.ca/1.0', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000),
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 409 && data.order?.id) return { id: data.order.id, existing: true };
    throw new Error(`PRINTIFY_${res.status}`);
  }
  return data;
}
function retailCad(cost, rate) {
  if (!Number.isInteger(cost) || cost <= 0 || !Number.isFinite(rate) || rate < .5 || rate > 3) throw new Error('INVALID_COST');
  return Math.ceil(cost * rate / .70);
}
async function catalog() {
  if (cached && Date.now() - cached.at < 300000) return cached.data;
  const fxRes = await fetch('https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1', { signal: AbortSignal.timeout(10000) });
  if (!fxRes.ok) throw new Error('FX_UNAVAILABLE');
  const fx = (await fxRes.json()).observations?.[0];
  const rate = Number(fx?.FXUSDCAD?.v);
  if (!fx?.d || Date.now() - Date.parse(fx.d) > 7 * 86400000 || !Number.isFinite(rate)) throw new Error('FX_UNAVAILABLE');
  const raw = await Promise.all(PRODUCT_IDS.map(id => printify(`products/${id}.json`)));
  const products = raw.map(p => {
    const variants = (p.variants || []).filter(v => v.is_enabled && v.is_available !== false && Number.isInteger(v.cost) && v.cost > 0).map(v => ({
      id: v.id, title: v.title, cost: v.cost, price: retailCad(v.cost, rate),
    }));
    const images = (p.images || []).filter(i => /^https:\/\//.test(i.src || ''));
    return { id: p.id, title: p.title, images: images.map(i => ({ src: i.src, variant_ids: i.variant_ids || [], is_default: i.is_default })), variants };
  });
  const data = { currency: 'CAD', fxDate: fx.d, rate, margin: .30, products };
  cached = { at: Date.now(), data };
  return data;
}
function publicCatalog(data) {
  return { currency: data.currency, ready: configured(), products: data.products.map(p => ({ ...p, variants: p.variants.map(({ cost, ...v }) => v) })) };
}
function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 20) throw new Error('INVALID_CART');
  const result = new Map();
  for (const item of items) {
    const match = /^pfy:([a-f0-9]{24}):(\d+)$/.exec(String(item.id));
    if (!match || !PRODUCT_IDS.includes(match[1]) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) throw new Error('INVALID_CART');
    const key = match[1] + ':' + match[2];
    const quantity = (result.get(key)?.quantity || 0) + item.quantity;
    if (quantity > 10) throw new Error('INVALID_CART');
    result.set(key, { product_id: match[1], variant_id: Number(match[2]), quantity });
  }
  return [...result.values()];
}
function address(input) {
  const a = {};
  for (const key of ['first_name','last_name','email','phone','country','region','address1','address2','city','zip']) {
    a[key] = typeof input?.[key] === 'string' ? input[key].trim() : '';
    if (a[key].length > (key === 'email' ? 254 : 150)) throw new Error('INVALID_ADDRESS');
  }
  if (!['CA','US'].includes(a.country) || !/^[A-Z]{2}$/.test(a.region) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email) || ['first_name','last_name','address1','city','zip','phone'].some(k => !a[k])) throw new Error('INVALID_ADDRESS');
  return a;
}
async function quote(items, addressInput) {
  const lines = normalizeItems(items), to = address(addressInput), data = await catalog();
  const priced = lines.map(l => {
    const p = data.products.find(p => p.id === l.product_id), v = p?.variants.find(v => v.id === l.variant_id);
    if (!v) throw new Error('VARIANT_UNAVAILABLE');
    return { ...l, unit_amount: v.price, title: p.title + ' — ' + v.title };
  });
  const shipping = await printify('orders/shipping.json', { line_items: lines, address_to: to });
  if (!Number.isInteger(shipping.standard) || shipping.standard < 0) throw new Error('SHIPPING_UNAVAILABLE');
  const shippingCad = Math.ceil(shipping.standard * data.rate);
  return { address: to, lines: priced, shipping: shippingCad, subtotal: priced.reduce((s,l) => s + l.unit_amount*l.quantity,0), rate: data.rate, created_at: new Date().toISOString() };
}
module.exports = { PRODUCT_IDS, SHOP, reply, configured, printify, retailCad, catalog, publicCatalog, normalizeItems, address, quote };
