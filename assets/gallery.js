(()=>{const g=document.getElementById('home-gallery'),box=document.getElementById('gallery-more');if(!g||!box)return;
const all=[...g.querySelectorAll('a.lb')],init=+g.dataset.initial||24,batch=+g.dataset.batch||24;let shown=init;
const more=document.getElementById('gallery-more-btn'),allb=document.getElementById('gallery-all-btn'),less=document.getElementById('gallery-less-btn'),cnt=box.querySelector('.gallery-count');
function render(){all.forEach((a,i)=>a.classList.toggle('g-extra',i>=shown));const done=shown>=all.length;
cnt.textContent=done?'Showing all '+all.length+' photos':'Showing '+shown+' of '+all.length+' photos';
more.hidden=done;allb.hidden=done;less.hidden=shown<=init;}
more.onclick=()=>{const first=shown;shown=Math.min(all.length,shown+batch);render();const a=all[first];if(a)a.focus({preventScroll:true})};
allb.onclick=()=>{shown=all.length;render()};
less.onclick=()=>{shown=init;render();document.getElementById('photos').scrollIntoView({behavior:'smooth',block:'start'})};
render();})();
