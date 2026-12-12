(()=>{const S=window.SITE,p=S.photos;if(!p.length)return;
// Photo of the Day: same photo for everyone on a given (local) date. fb.js may re-pick once approved uploads are loaded.
const d=new Date(),key=d.getFullYear()*10000+(d.getMonth()+1)*100+d.getDate();let h=key;h=Math.imul(h^(h>>>16),2246822507)>>>0;h=Math.imul(h^(h>>>13),3266489909)>>>0;
const a=document.getElementById('potd-link'),img=document.getElementById('potd-img'),cap=document.getElementById('potd-cap'),open=document.getElementById('potd-open'),dt=document.getElementById('potd-date');
window.POTD_HASH=h;
window.potdShow=item=>{if(!a)return;img.src=item.full;a.href=item.full;if(cap)cap.textContent=item.cap||'One of the photos family and friends shared of your Tata.';
const go=ev=>{ev.preventDefault();openLB(item.full)};a.onclick=go;if(open)open.onclick=go};
if(dt)dt.textContent=d.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
window.POTD_STATIC=p.map(s=>({full:'media/full/'+s+'.webp'}));
window.potdShow(window.POTD_STATIC[h%p.length]);
// Birthday / remembrance notes
const md=String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'),q=new URLSearchParams(location.search).get('preview');
let note=null,photo=null;
if(S.birthday&&(md===S.birthday||q==='birthday')){note=S.birthday_note;photo=S.birthday_photo}
else if(S.remembrance&&(md===S.remembrance||q==='remembrance')){note=S.remembrance_note;photo=S.remembrance_photo}
if(note){const el=document.getElementById('special');el.hidden=false;el.innerHTML=(photo?'<img src="media/thumb/'+photo+'.webp" alt="">':'')+'<p></p>';el.querySelector('p').textContent=note}})();
