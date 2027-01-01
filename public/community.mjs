import {categories} from './claims.mjs';
import {examples} from './feed-examples.mjs';
const signs=[
  ['thali','Thali menu','A freestanding board with photographs of thalis outside a restaurant'],
  ['shore','Beach café','A snack and fruit menu beside the water'],
  ['music','Food & music','Colourful restaurant and opening posters on a roadside pole'],
  ['street','Local shops','Signs for a guest house and a craft shop on a turquoise wall'],
  ['sugarcane','Juice stall','A sugarcane juice banner above a small shop']
];
function offset(i,current){
  const n=signs.length;
  return (i-current+n+2)%n-2;
}
function caption(index){
  return `${signs[index][1]} · Goa`;
}
export function postcards(index=0){
  return `<section class="postcards" aria-label="Street signs in Goa" aria-roledescription="carousel" data-index="${index}">
    <div class="prints">${signs.map(([id,name,alt],i)=>`<figure data-offset="${offset(i,index)}" aria-hidden="${i!==index}">
      <img src="/goa/${id}.png" alt="${alt}" class="sign-${id}" draggable="false">
    </figure>`).join('')}</div>
    <div class="photo-nav">
      <button type="button" data-move="-1" aria-label="Previous photo">←</button>
      <div aria-live="polite" aria-atomic="true"><strong>${caption(index)}</strong><span>${index+1} of ${signs.length}</span></div>
      <button type="button" data-move="1" aria-label="Next photo">→</button>
    </div>
  </section>`;
}
export function movePostcard(gallery,direction){
  const index=(Number(gallery.dataset.index)+direction+signs.length)%signs.length;
  gallery.dataset.index=index;
  gallery.querySelectorAll('figure').forEach((item,i)=>{
    item.dataset.offset=offset(i,index);
    item.setAttribute('aria-hidden',String(index!==i));
  });
  gallery.querySelector('strong').textContent=caption(index);
  gallery.querySelector('span').textContent=`${index+1} of ${signs.length}`;
}
export function home() {
  return `<section class="hero">
    <div class="hero-copy"><span class="kicker"><i></i> Menu photo verification</span>
    <h1>Looks good.<br>But is it <em>true?</em></h1>
    <p>Catch extras in menu photos before diners order. When a diner reports a mismatch, update the listing with a real serving.</p>
    <div class="actions"><a class="primary" href="/check">Add a dish <span>↗</span></a>
    <a class="secondary" href="/diner">I’m a diner →</a></div></div>
    ${postcards()}
  </section>
  <section class="road"><div><span>01</span><div><h3>Check what’s included</h3><p>Review items spotted in your menu photo.</p></div></div>
  <div><span>02</span><div><h3>Listen to diners</h3><p>Diners can report a mismatch with a photo.</p></div></div>
  <div><span>03</span><div><h3>Fix the photo</h3><p>Use a kitchen photo or one the diner agrees to share.</p></div></div></section>
  <details class="future"><summary>Beyond food · Where else could this work?</summary>
    <div class="two"><p><b>Events</b><br>Compare specific stage and seating promises on a poster with venue photos.</p>
    <p><b>Online shopping</b><br>Compare catalogue details such as pockets and accessories with product photos.</p></div>
    <small>Concepts for future checks. This version checks food listings.</small></details>`;
}

export const types=categories.map(c=>`<option>${c}</option>`).join('');
export async function community(root,esc,merchant,dishes,open,matchBadge=()=>''){
  const response=await fetch('/api/menu/feed',{cache:'no-store'});
  if(!response.ok)throw Error('Could not load reports.');
  const shared=await response.json();
  const rows=merchant?dishes.flatMap(d=>d.orders.flatMap(o=>o.evidence.filter(e=>e.kind==='report').map(e=>({
    ...e,dish:d.id,restaurant:d.restaurant,name:d.name,menu:d.versions.find(v=>v.id===o.listing).photo,code:o.code,
    findings:e.result.alerts.filter(a=>['ingredient','bowl','count'].includes(a.kind)).map(a=>a.label)
  })))).sort((a,b)=>b.created.localeCompare(a.created)):[...shared,...examples];
  const restaurants=[...new Set(rows.map(d=>d.restaurant))];
  const src=(r,key)=>r.demo?r[key]:'/api/menu/image/'+r[key];
  root.innerHTML=`<section class="feed-tools"><label>Restaurant<select id="branch"><option value="">All restaurants</option>${restaurants.map(r=>`<option>${esc(r)}</option>`).join('')}</select></label>
    <label>Issue<select id="issue-type"><option value="">All issues</option>${types}</select></label>
    ${merchant?'':'<label>Show<select id="source-filter"><option value="">All posts</option><option value="local">Diner reports</option><option value="demo">Demo examples</option></select></label>'}</section>
    <p class="feed-description">${merchant?'All reports sent to this kitchen workspace. Replies to shared reports appear in the diner feed.':'Demo posts pair AI-generated ads with real food photos. The restaurants and reports are fictional and never affect ratings.'}</p>
    <div class="community"></div>`;
  const branch=root.querySelector('#branch'),type=root.querySelector('#issue-type'),grid=root.querySelector('.community');
  function draw(){
    const source=root.querySelector('#source-filter')?.value;
    const visible=rows.filter(r=>(!source||Boolean(r.demo)===(source==='demo'))&&(!branch.value||r.restaurant===branch.value)&&(!type.value||r.category===type.value));
    grid.innerHTML=visible.map(r=>`<article class="panel post">
    <header><div><small>${esc(r.restaurant)}</small><h2>${esc(r.name)}</h2></div><span class="chip ${r.resolved?'good':''}">${r.demo?'Demo':r.resolved?'Closed by kitchen':'Reported'}</span></header>
    ${r.demo?'':matchBadge(dishes.find(d=>d.id===r.dish))}
    <div class="pair ${r.demo?'example-pair':''}">${['menu','photo'].map((key,i)=>`<figure><figcaption>${i?'Received':r.demo?'Advertised · AI':'Advertised'}</figcaption><a href="${src(r,key)}" target="_blank" rel="noopener"><img src="${src(r,key)}" alt="${i?'Serving':r.demo?'AI-generated ad':'Menu'} · ${esc(r.name)}"></a></figure>`).join('')}</div>
    <b>${esc(r.category||'Mismatch')}</b><p>${esc(r.note)}</p>
    ${r.findings.length?`<small>Photo flags · ${r.findings.map(esc).join(' · ')}</small>`:''}
    ${r.reply?`<blockquote><b>Merchant response</b><p>${esc(r.reply)}</p></blockquote>`:''}
    ${r.missing?.length?`<p>Not spotted in the serving · ${r.missing.map(esc).join(', ')}</p>`:''}
    ${r.demo?r.credits:`<small>${new Date(r.created).toLocaleDateString()} · ${r.verified?'Verified receipt':'Unverified order'} ${merchant?' · '+(r.shared?'Shared':'Private')+' · Order '+esc(r.code):''}</small>`}
    ${merchant&&r.category?`<button class="text-link" data-reply="${r.id}">${r.reply?'Update response':'Respond to report'} →</button>`:''}</article>`).join('')||
    `<div class="blank"><h2>${rows.length?'No matching reports':'No reports yet'}</h2><p>${rows.length?'Try another restaurant or issue.':merchant?'Diner reports will appear here.':'Select a dish to report what arrived. You choose whether to share it here.'}</p>${merchant?'':'<a class="primary" href="/diner">Browse menu →</a>'}</div>`;
  }
  branch.onchange=type.onchange=draw;draw();
  if(!merchant)root.querySelector('#source-filter').onchange=draw;
  grid.onclick=e=>{
    if(!merchant||!e.target.dataset.reply)return;
    const r=rows.find(x=>x.id===e.target.dataset.reply);if(!r)return;
    open('Respond to report',`<form data-task="respond" data-report="${r.id}"><p>${esc(r.note)}</p><label>Kitchen reply<textarea required name="reply" rows="4" maxlength="400">${esc(r.reply||'')}</textarea></label><label class="consent"><input type="checkbox" name="resolved" ${r.resolved?'checked':''}>Mark as closed by kitchen</label><small>${r.shared?'Your reply will appear in the local diner feed.':'This report is private.'}</small><button class="primary">Save response</button></form>`);
  };
}
