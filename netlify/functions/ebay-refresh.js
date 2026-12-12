const {handler}=require('./ebay-catalog')
exports.handler=async event=>{
 const result=await handler({...event,scheduled:true})
 if(result.statusCode!==200)throw Error('eBay sync failed')
 await require('./_direct').recover(event)
 return result
}