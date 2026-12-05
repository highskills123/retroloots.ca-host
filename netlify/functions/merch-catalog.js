const { reply, catalog, publicCatalog } = require('./_merch');
exports.handler = async event => {
  if (event.httpMethod !== 'GET') return reply(405, { error: 'METHOD_NOT_ALLOWED' });
  try { return reply(200, publicCatalog(await catalog())); }
  catch (error) { console.error('Merch catalog:', error.message); return reply(503, { error: 'CATALOG_UNAVAILABLE', ready: false }); }
};
