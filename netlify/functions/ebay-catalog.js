const {getStore,connectLambda}=require('@netlify/blobs')
const crypto=require('node:crypto')
const runame='Bruno_Pierre_Ro-BrunoPie-RetroL-useyueafd'
const client=process.env.EBAY_CLIENT_ID, secret=process.env.EBAY_CLIENT_SECRET
const scope='https://api.ebay.com/oauth/api_scope'
const reply=(statusCode,body,headers={})=>({statusCode,body,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',...headers}})
async function token(params){
 const res=await fetch('https://api.ebay.com/identity/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(client+':'+secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params)})
 if(!res.ok)throw Error('OAuth '+res.status)
 return res.json()
}
const read=(xml,name)=>xml.match(new RegExp('<'+name+'(?: [^>]*)?>([\\s\\S]*?)</'+name+'>'))?.[1]||''
async function call(auth,name,body){
 const res=await fetch('https://api.ebay.com/ws/api.dll',{method:'POST',headers:{'X-EBAY-API-IAF-TOKEN':auth,'X-EBAY-API-CALL-NAME':name,'X-EBAY-API-SITEID':'2','X-EBAY-API-COMPATIBILITY-LEVEL':'1423','Content-Type':'text/xml'},body:'<?xml version="1.0" encoding="utf-8"?><'+name+'Request xmlns="urn:ebay:apis:eBLBaseComponents">'+body+'</'+name+'Request>'})
 const xml=await res.text()

 if(!res.ok||!['Success','Warning'].includes(read(xml,'Ack')))throw Error(name+' '+(read(xml,'ErrorCode').match(/^\d+$/)?.[0]||res.status))
 return xml
}
async function list(auth){
 const items=new Map()
 for(let page=1;page<=20;page++){
 const xml=await call(auth,'GetMyeBaySelling','<ActiveList><Include>true</Include><Pagination><EntriesPerPage>100</EntriesPerPage><PageNumber>'+page+'</PageNumber></Pagination></ActiveList><SoldList><Include>false</Include></SoldList><UnsoldList><Include>false</Include></UnsoldList>')
 const active=read(xml,'ActiveList'),pages=read(active,'TotalNumberOfPages')
 if(!/^\d+$/.test(pages))throw Error('Pagination')
 for(const [block] of active.matchAll(/<Item(?: [^>]*)?>[\s\S]*?<\/Item>/g)){
 const id=read(block,'ItemID'),price=read(block,'CurrentPrice'),currency=block.match(/<CurrentPrice currencyID="([A-Z]+)"/)?.[1]
 if(!/^\d+$/.test(id)||!price||!currency||!read(block,'Title'))throw Error('Article incomplet')
 if(read(block,'QuantityAvailable')==='0'||/\b(knives|knife|firearms?|rifles?|pistols?|guns?|ammunition|daggers?|swords?)\b/i.test(read(block,'Title')))continue
 const decode=s=>s.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/,'$1').replaceAll('&quot;','"').replaceAll('&apos;',"'").replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')
 const img=decode(read(block,'GalleryURL')||read(block,'PictureURL'))
 items.set(id,{id,cents:discount(price),available:Number(read(block,'QuantityAvailable')),format:read(block,'ListingType'),title:decode(read(block,'Title')),price,currency,img:/^https:\/\/[\w.-]+\.ebayimg\.com\//.test(img)?img:''})
 }
 if(page>=Number(pages))return [...items.values()]
 }
 throw Error('Pagination')
}
async function sync(store,auth){
 const items=await list(auth)
 await store.setJSON('catalog',{updated:Date.now(),items})
 return items.length
}
exports.handler=async e=>{
 try{
 connectLambda(e)
 const store=getStore('retroloots-ebay-sync')
 const q=e.queryStringParameters||{}
 if(e.scheduled===true){
 const refresh=await store.get('refresh')
 if(refresh)await sync(store,(await token({grant_type:'refresh_token',refresh_token:refresh})).access_token)
 return reply(200,'ok')
 }
 if(q.start==='1'){
 const state=crypto.randomBytes(32).toString('hex')
 const url='https://auth.ebay.ca/oauth2/authorize?'+new URLSearchParams({client_id:client,redirect_uri:runame,response_type:'code',scope,state})
 return reply(302,'',{Location:url,'Set-Cookie':'__Host-ebay='+state+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=900'})
 }
 if(q.code){
 if(!/^[a-f0-9]{64}$/.test(q.state||'')||!e.headers.cookie?.split(/; */).includes('__Host-ebay='+q.state))return reply(403,'Session expirée')
 const t=await token({grant_type:'authorization_code',code:q.code,redirect_uri:runame})
 if(!t.refresh_token||read(await call(t.access_token,'GetUser','<DetailLevel>ReturnAll</DetailLevel>'),'UserID').toLowerCase()!=='retroloots')return reply(403,'Compte vendeur à vérifier')
 await store.set('refresh',t.refresh_token)
 const n=await sync(store,t.access_token)
 return reply(200,n+' annonces eBay synchronisées.')
 }
 const data=await store.get('catalog',{type:'json'})
 if(q.item){
 if(!data?.items.some(i=>i.id===q.item&&!/\b(knives|knife|firearms?|rifles?|pistols?|guns?|ammunition|daggers?|swords?)\b/i.test(i.title)))return reply(404,'Absent')
 const item=await detail(await access(store),q.item)
 item.buyable=require('./_direct').valid(item)
 return reply(200,JSON.stringify(item),{'Content-Type':'application/json'})
 }
 return reply(200,JSON.stringify(data&&Date.now()-data.updated<3600000?data:{items:[],version:3}),{'Content-Type':'application/json'})
 }catch(err){console.error('eBay',/^(OAuth|GetUser|GetMyeBaySelling) \d+$/.test(err.message)?err.message:'sync failed');return reply(503,'Synchronisation indisponible')}
}
function discount(price){
 const cents=Math.round(Number(price)*100)
 if(!Number.isSafeInteger(cents)||cents<1)throw Error('price')
 return Math.floor((cents*9+5)/10)
}
async function access(store){
 return (await token({grant_type:'refresh_token',refresh_token:await store.get('refresh')})).access_token
}
function plain(s){
 const decode=x=>x.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&apos;',"'").replaceAll('&nbsp;',' ').replaceAll('&amp;','&')
 return decode(decode(s.replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/,'$1')).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim().slice(0,4000)
}
async function detail(auth,id){
 if(!/^\d{9,16}$/.test(id))throw Error('id')
 const xml=await call(auth,'GetItem','<DetailLevel>ReturnAll</DetailLevel><ItemID>'+id+'</ItemID>')
 const x=read(xml,'Item'),s=read(x,'SellingStatus')
 if(read(x,'ItemID')!==id||read(read(x,'Seller'),'UserID').toLowerCase()!=='retroloots')throw Error('seller')
 const sold=read(s,'QuantitySold'),total=read(x,'Quantity')
 const available=/^\d+$/.test(sold)&&/^\d+$/.test(total)?Number(total)-Number(sold):null
 const pics=[...read(x,'PictureDetails').matchAll(/<PictureURL>([^<]+)<\/PictureURL>/g)].map(m=>plain(m[1])).filter(u=>/^https:\/\/[\w.-]+\.ebayimg\.com\//.test(u))
 const shipping=read(x,'ShippingDetails'),service=read(shipping,'ShippingServiceOptions')
 const rate=read(service,'FreeShipping')==='true'?0:read(service,'ShippingServiceCost')
 return {id,available,sold:Number(sold),pics,description:plain(read(x,'Description')),title:plain(read(x,'Title')),format:read(x,'ListingType'),status:read(s,'ListingStatus'),currency:s.match(/<CurrentPrice currencyID="([A-Z]+)"/)?.[1],cents:discount(read(s,'CurrentPrice')),variations:x.includes('<Variations>'),shippingType:read(shipping,'ShippingType'),shipping:rate!==''?Math.round(Number(rate)*100):null}
}
module.exports.api={detail,access,call,discount,sync}
