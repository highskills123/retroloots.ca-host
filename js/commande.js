(async()=>{
 const note=document.getElementById('note')
 const id=new URLSearchParams(location.search).get('session_id')
 for(let i=0;i<12;i++){
 try{
 const res=await fetch('/.netlify/functions/direct-status?id='+encodeURIComponent(id))
 const s=await res.text()
 if(s==='paid'){note.textContent='Merci ! Paiement reçu et commande confirmée.';localStorage.removeItem('cart-v1');return}
 if(s==='unavailable'){note.textContent='Commande non confirmée. L’autorisation de paiement a été annulée.';return}
 }catch{}
 await new Promise(r=>setTimeout(r,3000))
 }
 note.textContent='Vérification en cours. Ne payez pas une deuxième fois. Actualisez cette page dans quelques minutes.'
})()