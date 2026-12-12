const {connectLambda,getStore}=require('@netlify/blobs')
const {api}=require('./ebay-catalog')
const stripe=require('stripe')(process.env.STRIPE_SECRET_KEY)
const url='https://retroloots-ca.netlify.app'
function db(event){
 connectLambda(event)
 return getStore('retroloots-ebay-sync')
}
function valid(p){
 return p.status==='Active'&&p.format==='FixedPriceItem'&&!p.variations&&p.currency==='CAD'&&
  p.shippingType==='Flat'&&Number.isSafeInteger(p.shipping)&&p.shipping>=0&&p.cents>0&&p.available>0&&
  !/\b(knives|knife|firearms?|rifles?|pistols?|guns?|ammunition|daggers?|swords?)\b/i.test(p.title)
}
async function quote(store,auth,rows){
 const data=await store.get('catalog',{type:'json'})
 if(!data||Date.now()-data.updated>3600000)throw Error('stale')
 return Promise.all(rows.map(async ([id,q,cents,shipping])=>{
  if(!data.items.some(i=>i.id===id)||!Number.isSafeInteger(q)||q<1)throw Error('invalid')
  const p=await api.detail(auth,id)
  if(!valid(p)||q>p.available||p.cents!==cents||p.shipping!==shipping)throw Error('changed')
  return {id,q,cents,shipping,title:p.title,sold:p.sold,before:p.available,after:p.available-q}
 }))
}
async function checkout(event,items){
 const fail=error=>({statusCode:409,body:JSON.stringify({error})})
 if(!items.length||items.length>4||new Set(items.map(i=>i.id)).size!==items.length||items.some(i=>!/^eb-\d{9,16}$/.test(i.id)))
  return fail('Séparez les articles de la sélection directe des autres produits. Maximum de 4 références par paiement.')
 try{
 const store=db(event)
 const rows=items.map(i=>[i.id.slice(3),i.quantity,Math.round(i.price*100),i.freight])
 const lines=await quote(store,await api.access(store),rows)
 const freight=lines.reduce((s,p)=>s+p.q*p.shipping,0)
 const session=await stripe.checkout.sessions.create({
 mode:'payment',payment_method_types:['card'],payment_intent_data:{capture_method:'manual',metadata:{retroDirect:'1',articles:JSON.stringify(rows)}},
 line_items:lines.map(p=>({price_data:{currency:'cad',product_data:{name:p.title,metadata:{ebayId:p.id}},unit_amount:p.cents},quantity:p.q})),
 shipping_address_collection:{allowed_countries:['CA']},
 shipping_options:[{shipping_rate_data:{type:'fixed_amount',fixed_amount:{currency:'cad',amount:freight},display_name:'Livraison au Canada'}}],
 metadata:{retroDirect:'1',articles:JSON.stringify(rows)},
 custom_text:{submit:{message:'Carte autorisée, puis débitée après vérification du stock. En cas de rupture, l’autorisation sera annulée.'}},
 success_url:url+'/commande.html?session_id={CHECKOUT_SESSION_ID}',cancel_url:url+'/shop.html',
 expires_at:Math.floor(Date.now()/1000)+2100
 })
 if(!session.livemode)return fail('Paiement en mode test indisponible')
 return {statusCode:200,body:JSON.stringify({url:session.url})}
 }catch(e){console.error('Direct checkout',e.code||e.type||'availability');return fail('Prix, livraison ou stock à revérifier. Actualisez la fiche avant de réessayer.')}
}
async function revise(auth,id,n){
 await api.call(auth,'ReviseInventoryStatus','<InventoryStatus><ItemID>'+id+'</ItemID><Quantity>'+n+'</Quantity></InventoryStatus>')
}
async function settle(event,session){
 if(!session.livemode)return 'pending'
 if(session.metadata?.retroDirect!=='1'||session.status!=='complete')return 'pending'
 const store=db(event),pi=session.payment_intent
 const status=async()=> (await stripe.paymentIntents.retrieve(pi)).status
 const state=await status()
 if(state==='succeeded')return 'paid'
 if(state==='canceled')return 'unavailable'
 if(state!=='requires_capture')return 'pending'
 const order='order/'+pi
 if(!(await store.setJSON(order,{state:'checking',at:Date.now()},{onlyIfNew:true})).modified)return 'pending'
 const locks=[],changed=[]
 let auth,lines,capturing=false,inFlight=false,release=true
 try{
 const rows=JSON.parse(session.metadata.articles)
 for(const [id] of rows){
 const key='lock/'+id
 if(!(await store.set(key,pi,{onlyIfNew:true})).modified)throw Error('busy')
 locks.push(key)
 }
 auth=await api.access(store)
 lines=await quote(store,auth,rows)
 if(session.currency!=='cad'||session.amount_total!==lines.reduce((a,p)=>a+p.q*(p.cents+p.shipping),0))throw Error('total')
 await store.setJSON(order,{state:'reserving',lines})
 for(const p of lines){
 inFlight=true
 await revise(auth,p.id,p.after)
 changed.push(p)
 inFlight=false
 }
 await Promise.all(lines.map(async p=>{
 const now=await api.detail(auth,p.id)
 if(now.sold!==p.sold||now.available!==p.after)throw Error('conflict')
 }))
 await store.setJSON(order,{state:'reserved',lines})
 capturing=true
 const result=await stripe.paymentIntents.capture(pi,{}, {idempotencyKey:'retro-'+pi})
 if(result.status!=='succeeded')throw Error('capture')
 await store.setJSON(order,{state:'paid',lines,session:session.id})
 return 'paid'
 }catch(err){
 if(capturing){
 release=false
 const s=await status()
 if(s==='succeeded'){release=true;return 'paid'}
 if(!['requires_capture','canceled'].includes(s))throw err
 release=true
 }
 release=!inFlight
 try{
 await stripe.paymentIntents.cancel(pi,{}, {idempotencyKey:'cancel-'+pi})
 }catch{if(await status()!=='canceled'){release=false;throw err}}
 for(const p of changed){
 try{
 const now=await api.detail(auth,p.id)
 if(now.sold===p.sold&&now.available===p.after)await revise(auth,p.id,p.before)
 else release=false
 }catch{release=false}
 }
 await store.setJSON(order,{state:release?'canceled':'review',lines,session:session.id})
 if(!release)console.error('Inventory review required',pi)
 return 'unavailable'
 }finally{
 if(release)await Promise.all(locks.map(k=>store.delete(k)))
 if(auth&&lines)await api.sync(store,auth).catch(()=>console.error('Refresh pending'))
 }
}
async function recover(event){
 const sessions=await stripe.checkout.sessions.list({limit:100,created:{gte:Math.floor(Date.now()/1000)-7200},status:'complete'})
 for(const s of sessions.data)if(s.metadata?.retroDirect==='1'&&s.payment_status==='unpaid')await settle(event,s)
}
module.exports={checkout,settle,valid,recover}
