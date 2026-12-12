(async()=>{
 if(location.search.includes('category='))return
 const data=await fetch('/.netlify/functions/ebay-catalog').then(r=>r.json())
 if(!data.items.length)return
 const section=document.createElement('section'),heading=document.createElement('h2'),grid=document.createElement('div')
 grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fill,minmax(min(185px,100%),1fr));gap:18px'
 section.style.cssText='margin:2rem auto;max-width:1200px;padding:1rem'
 section.append(heading,grid)
 document.querySelector('.shop-toolbar').after(section)
 const input=document.querySelector('#searchInput')
 function show(){
 const fr=document.documentElement.lang.startsWith('fr')
 const items=data.items.filter(i=>i.title.toLowerCase().includes(input.value.trim().toLowerCase()))
 heading.textContent=(fr?'Nos annonces eBay':'Our eBay listings')+' ('+items.length+')'
 grid.replaceChildren()
 for(const item of items){
 const a=document.createElement('a'),title=document.createElement('strong'),price=document.createElement('span')
 a.href='https://www.ebay.ca/itm/'+item.id
 a.style.cssText='display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid #8886;border-radius:14px;color:inherit;overflow-wrap:anywhere'
 if(item.img){const img=new Image();img.alt='';img.loading='lazy';img.src=item.img;img.style.cssText='width:100%;height:160px;object-fit:contain';a.append(img)}
 title.textContent=item.title
 price.textContent=item.price+' '+item.currency+(fr?' · Voir sur eBay ↗':' · View on eBay ↗')
 price.style.marginTop='auto'
 a.append(title,price);grid.append(a)
 }
 }
 input.addEventListener('input',show);show()
})().catch(()=>{})