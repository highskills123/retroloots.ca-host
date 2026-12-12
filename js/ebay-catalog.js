(async()=>{
 if(location.search.includes('category='))return
 const endpoint='/.netlify/functions/ebay-catalog'
 const data=await fetch(endpoint).then(r=>r.json())
 const fr=document.documentElement.lang.startsWith('fr')
 const money=c=>new Intl.NumberFormat(fr?'fr-CA':'en-CA',{style:'currency',currency:'CAD'}).format(c/100)
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e}
 const section=el('section',null,'rl-market'),heading=el('h2'),grid=el('div',null,'rl-grid'),modal=el('dialog',null,'rl-product')
 if(!data.items.length)return
 section.append(heading,grid,modal)
 document.querySelector('.shop-toolbar').after(section)
 const input=document.querySelector('#searchInput'),sort=document.querySelector('#sortSelect')
 let current
 async function open(item){
 current=item.id
 const close=el('button',fr?'Fermer ×':'Close ×','rl-close')
 close.onclick=()=>modal.close()
 const body=el('div',fr?'Vérification du stock…':'Checking availability…')
 modal.replaceChildren(close,body);modal.showModal()
 try{
 const p=await fetch(endpoint+'?item='+item.id).then(r=>r.json())
 if(current!==item.id)return
 const gallery=el('div',null,'rl-gallery')
 for(const src of p.pics){const img=new Image();img.src=src;img.alt=p.title;gallery.append(img)}
 body.replaceChildren(el('h2',p.title),gallery,el('h3',money(p.cents)+' CAD'))
 if(p.buyable){
 body.append(el('p',(fr?'Livraison au Canada par article · ':'Shipping per item in Canada · ')+money(p.shipping)),el('strong',(fr?'Total pour un article · ':'Total for one · ')+money(p.cents+p.shipping)+' CAD'))
 const add=el('button',fr?'Ajouter au panier':'Add to cart','button button-primary')
 add.onclick=()=>{
 const cart=loadCart(),id='eb-'+item.id,old=cart.find(i=>i.id===id)
 if(old&&old.quantity>=p.available){alert(fr?'Quantité maximale atteinte':'Maximum quantity reached');return}
 const line={id,name:p.title,quantity:(old?.quantity||0)+1,price:p.cents/100,freight:p.shipping,max:p.available}
 if(old)Object.assign(old,line);else cart.push(line)
 saveCart(cart);renderCart();modal.close();document.getElementById('cartButton').click()
 }
 body.append(add)
 }else body.append(el('p',fr?'Achat en ligne indisponible pour cet article.':'Online purchase unavailable for this item.'))
 body.append(el('p',p.description))
 }catch{if(current===item.id)body.textContent=fr?'Fiche temporairement indisponible.':'Temporarily unavailable.'}
 }
 function show(){
 const items=data.items.filter(i=>i.currency==='CAD'&&!/\b(knives|knife|firearms?|rifles?|pistols?|guns?|ammunition|daggers?|swords?)\b/i.test(i.title)&&i.title.toLowerCase().includes(input.value.trim().toLowerCase()))
 if(sort.value==='name')items.sort((a,b)=>a.title.localeCompare(b.title))
 if(sort.value.startsWith('price'))items.sort((a,b)=>(a.price-b.price)*(sort.value==='price-asc'?1:-1))
 heading.textContent=(fr?'Sélection Retro Loots · ':'Retro Loots picks · ')+items.length
 grid.replaceChildren()
 for(const item of items){
 const a=el('button',null,'rl-tile'),price=el('div',null,'rl-price')
 a.onclick=()=>open(item)
 if(item.img){const img=new Image();img.alt='';img.loading='lazy';img.src=item.img;a.append(img)}
 price.append(el('strong',money(item.cents??Math.round(Math.round(item.price*100)*.9))),el('small','−10 %'))
 a.append(el('span',item.title),price,el('b',fr?'Voir la fiche →':'View details →'));grid.append(a)
 }
 }
 input.addEventListener('input',show);sort.addEventListener('change',show);show()
})().catch(()=>{})