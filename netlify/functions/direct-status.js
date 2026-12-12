const stripe=require('stripe')(process.env.STRIPE_SECRET_KEY)
exports.handler=async event=>{
 const id=event.queryStringParameters?.id||''
 if(!/^cs_(live|test)_[a-zA-Z0-9]{20,150}$/.test(id))return {statusCode:400,body:'invalid'}
 const session=await stripe.checkout.sessions.retrieve(id)
 const state=await require('./_direct').settle(event,session)
 return {statusCode:200,headers:{'Cache-Control':'no-store'},body:state}
}