const assert=require('node:assert/strict');
const {retailCad,normalizeItems,address,publicCatalog}=require('../netlify/functions/_merch');
const id='pfy:6b134e0e2b98876d01085c14:123';
assert.equal(retailCad(1792,1.40),3584);
assert.throws(()=>retailCad(0,1.4));
assert.throws(()=>retailCad(1000,NaN));
assert.deepEqual(normalizeItems([{id,quantity:1},{id,quantity:2}]),[{product_id:'6b134e0e2b98876d01085c14',variant_id:123,quantity:3}]);
for(const items of [[{id,quantity:-1}],[{id,quantity:11}],[{id,quantity:1.5}],[{id:'pfy:000000000000000000000000:1',quantity:1}],[{id,quantity:6},{id,quantity:6}],[]])assert.throws(()=>normalizeItems(items));
assert.throws(()=>address({country:'FR'}));
assert.equal(address({first_name:'A',last_name:'B',email:'a@example.com',phone:'5551234567',country:'CA',region:'QC',address1:'1 Rue Test',city:'Quebec',zip:'G1A 1A1'}).country,'CA');
const pub=publicCatalog({currency:'CAD',products:[{id:'x',variants:[{id:1,cost:100,price:200}]}]});assert.equal(pub.products[0].variants[0].cost,undefined);assert.equal(pub.ready,false);
console.log('Merch pricing, allowlist, variants, quantities, address and secret filtering: passed');
async function integrationChecks(){
  const merch=require('../netlify/functions/_merch');
  process.env.PRINTIFY_API_TOKEN='test-token';
  const calls=[];
  global.fetch=async(url,options)=>{
    calls.push({url,options});
    if(url.includes('bankofcanada'))return {ok:true,json:async()=>({observations:[{d:new Date().toISOString().slice(0,10),FXUSDCAD:{v:'1.4'}}]})};
    if(url.endsWith('orders/shipping.json'))return {ok:true,json:async()=>({standard:1000})};
    const pid=url.split('/').pop().replace('.json','');
    return {ok:true,json:async()=>({id:pid,title:'Test product',images:[],variants:[{id:123,title:'L',is_enabled:true,is_available:true,cost:1792},{id:124,title:'Unavailable',is_enabled:true,is_available:false,cost:1792}]})};
  };
  const a={first_name:'A',last_name:'B',email:'a@example.com',phone:'5551234567',country:'CA',region:'QC',address1:'1 Rue Test',city:'Quebec',zip:'G1A 1A1'};
  const q=await merch.quote([{id,quantity:2,price:0}],a);
  assert.equal(q.subtotal,7168);assert.equal(q.shipping,1400);assert.equal(q.lines[0].unit_amount,3584);
  assert.equal(calls.some(c=>c.url.endsWith('/orders.json')),false);
  const response=await require('../netlify/functions/merch-checkout').handler({httpMethod:'POST',body:JSON.stringify({items:[{id,quantity:1}],address:a,confirm:true})});
  assert.equal(response.statusCode,503);
  await assert.rejects(merch.quote([{id:id.replace(':123',':124'),quantity:1}],a));
  console.log('Live-cost quote ignores client prices, unavailable sizes rejected, no unpaid order submitted, checkout fails closed: passed');
}
integrationChecks().catch(error=>{console.error(error);process.exitCode=1;});
