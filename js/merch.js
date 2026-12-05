(function () {
  const KEY = 'retroloots-merch-cart-v1';
  const fr = () => window.SiteLocale?.getLang() === 'fr';
  const t = (a,b) => fr() ? a : b;
  const money = cents => new Intl.NumberFormat(fr() ? 'fr-CA' : 'en-CA', { style:'currency', currency:'CAD' }).format(cents/100);
  const variantLabel = title => title.replace(/\s*\/?\s*Seam thread color automatically matched to design/ig,'').replace(/\s*\/\s*$/,'').trim();
  const sizeRank = title => { const sizes=['XS','S','M','L','XL','2XL','3XL','4XL','5XL']; const size=variantLabel(title).split(/\s*\/\s*/).find(x=>sizes.includes(x)); return size ? sizes.indexOf(size) : 99; };
  const grid = document.getElementById('merchProducts');
  if (!grid) return;
  let catalog, total, selection = [];
  try { selection = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!Array.isArray(selection)) selection=[]; } catch {}
  const el = (tag, text, cls) => { const e=document.createElement(tag); if (text != null) e.textContent=text; if(cls)e.className=cls;return e; };
  const note = document.getElementById('merchMessage');
  const form = document.getElementById('merchDelivery');
  const quoteButton = document.getElementById('merchQuote');
  const payButton = document.getElementById('merchPay');
  const totals = document.getElementById('merchTotals');
  const paidSession = new URLSearchParams(location.search).get('session_id');
  if(paidSession) fetch('/.netlify/functions/merch-payment-status?session_id='+encodeURIComponent(paidSession)).then(r=>r.json()).then(data=>{
    if(data.paid){selection=[];save();note.textContent=t('Paiement confirmé. Merci ! Ta commande sera transmise à Printify.','Payment confirmed. Thank you! Your order will be forwarded to Printify.');history.replaceState(null,'',location.pathname);}
  }).catch(()=>{});
  function invalidate(){ total=undefined; payButton.hidden=true; totals.textContent=''; }
  function save(){ localStorage.setItem(KEY,JSON.stringify(selection)); invalidate(); renderCart(); }
  function selectedItem(item){
    const match=/^pfy:([a-f0-9]{24}):(\d+)$/.exec(item.id);
    const p=catalog?.products.find(p=>p.id===match?.[1]);
    return { p, v:p?.variants.find(v=>String(v.id)===match?.[2]) };
  }
  function renderCart(){
    const box=document.getElementById('merchSelection'); box.replaceChildren(); let subtotal=0;
    selection.forEach(item=>{
      const {p,v}=selectedItem(item); if(!p||!v)return;
      subtotal+=v.price*item.quantity;
      const row=el('div',null,'merch-cart-row'); row.append(el('span',`${p.title} — ${variantLabel(v.title)}`));
      const qty=el('input');qty.type='number';qty.min='1';qty.max='10';qty.value=item.quantity;qty.setAttribute('aria-label',t('Quantité pour ','Quantity for ')+p.title+' '+v.title);
      qty.addEventListener('change',()=>{item.quantity=Math.max(1,Math.min(10,Number(qty.value)||1));save();});
      const remove=el('button',t('Retirer','Remove'),'button');remove.type='button';remove.addEventListener('click',()=>{selection=selection.filter(x=>x!==item);save();});
      row.append(qty,el('strong',money(v.price*item.quantity)),remove);box.append(row);
    });
    if(!selection.length)box.append(el('p',t('Choisis une pièce et une taille pour commencer.','Choose a piece and a size to start.')));
    document.getElementById('merchSubtotal').textContent=t('Sous-total : ','Subtotal: ')+money(subtotal);
    form.hidden=!catalog?.ready||!selection.length;
  }
  function render(){
    grid.replaceChildren();
    catalog.products.forEach(p=>{
      const card=el('article',null,'merch-card');
      const image=el('img');image.loading='lazy';image.alt=p.title;
      const initial=p.images.find(i=>i.is_default)||p.images[0];if(initial)image.src=initial.src;
      const title=el('h2',p.title), price=el('p'), label=el('label',t('Couleur / taille','Colour / size'));
      const select=el('select'); select.id='variant-'+p.id;label.htmlFor=select.id;
      [...p.variants].sort((a,b)=>sizeRank(a.title)-sizeRank(b.title)).forEach(v=>{const o=el('option',variantLabel(v.title));o.value=v.id;select.append(o);});
      const medium=p.variants.find(v=>sizeRank(v.title)===2); if(medium)select.value=medium.id;
      const add=el('button',t('Ajouter aux vêtements','Add to clothing order'),'button button-primary');add.type='button';
      const change=()=>{const v=p.variants.find(v=>String(v.id)===select.value);price.textContent=v?money(v.price):t('Indisponible','Unavailable');add.disabled=!catalog.ready||!v;const i=p.images.find(i=>i.variant_ids.includes(v?.id))||initial;if(i)image.src=i.src;};
      select.addEventListener('change',change);change();
      add.addEventListener('click',()=>{const id='pfy:'+p.id+':'+select.value;const old=selection.find(i=>i.id===id);if(old){old.quantity=Math.min(10,old.quantity+1);}else selection.push({id,quantity:1});save();note.textContent=t('Ajouté à ta sélection vêtements.','Added to your clothing selection.');});
      card.append(image,title,price,label,select,add);grid.append(card);
    });
    note.textContent=catalog.ready?t('Prix en CAD. Livraison calculée selon ton adresse. Vêtements fabriqués sur commande et expédiés séparément des jeux et collectibles.','Prices in CAD. Delivery calculated for your address. Clothing is made to order and ships separately from games and collectibles.'):t('Les pièces et les prix CAD sont prêts. L’ouverture des paiements est en préparation.','The collection and CAD prices are ready. Checkout is being prepared.');
    document.querySelectorAll('.merch-status').forEach(e=>{e.removeAttribute('data-i18n-key');e.textContent=catalog.ready?t('Collection disponible','Collection available'):t('Paiement en préparation','Checkout in preparation');});
    renderCart();
  }
  async function request(confirm){
    if(!form.reportValidity())return;
    const button=confirm?payButton:quoteButton;button.disabled=true;
    try {
      const address=Object.fromEntries(new FormData(form));
      const response=await fetch('/.netlify/functions/merch-checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({items:selection,address,confirm,expectedTotal:total})});
      const data=await response.json();
      if(!response.ok){invalidate();throw new Error(data.error||'CHECKOUT_UNAVAILABLE');}
      if(data.url){location.assign(data.url);return;}
      total=data.total;totals.textContent=t('Articles : ','Items: ')+money(data.subtotal)+t(' · Livraison : ',' · Delivery: ')+money(data.shipping)+t(' · Total : ',' · Total: ')+money(data.total);
      payButton.textContent=t('Payer ','Pay ')+money(total);payButton.hidden=false;
    } catch(error){note.textContent=t('Impossible de préparer le paiement. Vérifie ton adresse et réessaie. Aucun montant n’a été prélevé.','Unable to prepare checkout. Check your address and try again. No payment was taken.');}
    finally{button.disabled=false;}
  }
  form.addEventListener('input',invalidate);form.addEventListener('change',invalidate);
  form.addEventListener('submit',e=>{e.preventDefault();request(false);});
  payButton.addEventListener('click',()=>request(true));
  window.SiteLocale?.onChange(()=>{invalidate();if(catalog)render();});
  fetch('/.netlify/functions/merch-catalog').then(async r=>{if(!r.ok)throw Error();catalog=await r.json();selection=selection.filter(i=>{const {v}=selectedItem(i);return v&&Number.isInteger(i.quantity)&&i.quantity>=1&&i.quantity<=10;});render();}).catch(()=>{note.textContent=t('La collection est temporairement indisponible. Réessaie dans un instant.','The collection is temporarily unavailable. Please try again shortly.');});
})();
