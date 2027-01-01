import {resize} from './intake.mjs';
import {readPhoto,dataUrl} from './images.mjs';
import {readout,step} from './pair-state.mjs';

const $=selector=>document.querySelector(selector);
const screen=$('#screen');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const button=(act,label,style='')=>`<button type="button" class="${style}" data-act="${act}">${label}</button>`;
const adHash='cb21bab6981ceb6c99030052ee0cf471761d8a370a2d2cb942fed29d43eded78';
const mealHash='0557ffce9d5cd6dc566ef84b4717ad8c7fed775d84d9714f7a6a27721f3de431';
// Manual illustration coordinates only for these exact pixels. No classifications here.
const guides={'Fries':[67,28,19,30],'Milkshake':[56,3,18,25],'Onion rings':[62,63,24,31],'Corn dog':[8,42,17,21]};
let state,db,busy=false,urls=[],role=new URLSearchParams(location.search).get('role')==='diner'?'diner':'merchant';
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('pair-demo-v1'):null;
function warn(message=''){
  $('#notice').textContent=message;
  $('#notice').hidden=!message;
}
function connect(){
  return new Promise((ok,fail)=>{
    const request=indexedDB.open('as-advertised-demo',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('practice');
    request.onsuccess=()=>ok(request.result);
    request.onerror=()=>fail(request.error);
  });
}
function transact(update){
  return new Promise((ok,fail)=>{
    const tx=db.transaction('practice',update?'readwrite':'readonly');
    const store=tx.objectStore('practice'),get=store.get('pair');
    let next;
    get.onsuccess=()=>{
      try{
        next=update?update(get.result):get.result;
        if(update)store.put(next,'pair');
      }catch(e){tx.abort();fail(e)}
    };
    tx.oncomplete=()=>ok(next);
    tx.onabort=()=>fail(tx.error||Error('Could not save the demo.'));
  });
}
async function save(update){
  state=db?await transact(update):update(state);
  channel?.postMessage('changed');
  render();
}
async function infer(blob){
  const photo=await readPhoto(blob);
  try{
    // Avoid degrading distant sides by resampling an already supported image.
    const input=photo.blob.size<=8000000&&Math.max(photo.width,photo.height)<=2048
      ?photo.blob:await resize(photo);
    const response=await fetch('/api/menu',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'ingredients',photo:{name:'Photo',data:await dataUrl(input)}})});
    const body=await response.json();
    if(!response.ok)throw Error(body.error||'Photo check failed.');
    return body.items;
  }finally{URL.revokeObjectURL(photo.url)}
}
async function getBlob(path){
  const res=await fetch('/demo/'+path);
  if(!res.ok)throw Error('Choose two photos below to begin.');
  return res.blob();
}
async function pair(ad,meal,name){
  const a=await readPhoto(ad);
  let b;
  try{
    b=await readPhoto(meal);
    if(a.sha256===b.sha256)throw Error('Choose two different photos.');
    const preset=a.sha256===adHash&&b.sha256===mealHash;
    const cache=preset?await fetch('/demo/results.json').then(r=>r.ok?r.json():null).catch(()=>null):null;
    const cached=cache?.['ad.jpg']?.hash===a.sha256&&cache?.['meal.png']?.hash===b.sha256;
    const menu=cached?cache['ad.jpg'].items:await infer(ad);
    const serving=cached?cache['meal.png'].items:await infer(meal);
    return {id:crypto.randomUUID(),name:name.trim()||(preset?'Burger combo':'My order'),preset,cached,ad,serving:meal,menu,meal:serving,reviewed:[],report:null,fixed:null};
  }finally{URL.revokeObjectURL(a.url);if(b)URL.revokeObjectURL(b.url)}
}
async function reset(){
  const [ad,meal]=await Promise.all([getBlob('ad.jpg'),getBlob('meal.png')]);
  const fresh=await pair(ad,meal,'');
  await save(()=>fresh);
}
function showRole(value){
  role=value;
  history.replaceState(null,'',role==='merchant'?'/demo':'/demo?role=diner');
  render();
}
function url(blob){
  const value=URL.createObjectURL(blob); urls.push(value); return value;
}
function mark(item,index){
  const box=item.boxes?.[0];
  const point=state.preset?guides[item.label]:null;
  if(!point&&!box)return '';
  const [x,y,w,h]=point||[box.x*100,box.y*100,box.width*100,box.height*100];
  return `<button type="button" class="mark" data-spot="${index}" aria-label="Highlight ${esc(item.label)}" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"><b>${index+1}</b></button>`;
}
function figure(label,blob,items=[],marks=''){
  return `<figure><figcaption>${label}</figcaption><div class="image${state.preset&&blob===state.ad?' preset-ad':''}"><div class="frame"><img src="${url(blob)}" alt="${label}">${marks}</div></div>
    ${items.length?`<p class="tags">${items.map(item=>esc(item.label)).join(' · ')}</p>`:''}</figure>`;
}
function upload(){
  return `<form id="upload"><label>Dish name<input name="dish" maxlength="65" placeholder="Optional"></label>
    <label>Menu photo<input type="file" name="ad" accept="image/png,image/jpeg,image/webp" required></label>
    <label>Real serving<input type="file" name="meal" accept="image/png,image/jpeg,image/webp" required></label>
    <button class="primary">Compare photos →</button></form><small>Starts a new practice order and clears the previous demo report.</small>`;
}
function reportPanel(data){
  const r=state.report;
  const merchant=role==='merchant';
  if(!r){
    const note=state.preset?'I couldn’t see the fries or onion rings, and the drink looks different from the photo.':'';
    return `<h2>What arrived?</h2><p>Report a difference in this order to the merchant.</p>
    <form id="report"><label>Message to the restaurant<textarea name="text" maxlength="500" required placeholder="What was missing or different?">${note}</textarea></label>
    <label class="permit"><input type="checkbox" name="reuse"> Allow menu use of my photo</label><button class="primary">Send report →</button></form>`;
  }
  const reply=state.fixed?'Thanks for flagging this. I’ve replaced the menu photo with the real serving.':'Thanks for flagging this. I’ll review the menu photo with the kitchen.';
  return `<h2>${data.status}</h2><blockquote><strong>Diner</strong>${esc(r.note)}</blockquote>
  ${r.reply?`<blockquote><strong>Merchant</strong>${esc(r.reply)}</blockquote>`:merchant?`<form id="reply"><label>Your reply<textarea name="text" required maxlength="500">${reply}</textarea></label><button class="primary">Send reply →</button></form>`:'<p>Sent to the merchant. Your order photo stays attached.</p>'}
  ${!merchant&&r.reply&&!r.resolved?button('resolve','Mark resolved','primary'):''}
  ${button(merchant?'diner':'merchant',merchant?'View as diner →':'View as merchant →','secondary')}`;
}
function render(){
  urls.forEach(u=>URL.revokeObjectURL(u));urls=[];
  for(const b of document.querySelectorAll('nav button'))b.setAttribute('aria-pressed',String(b.dataset.act===role));
  if(!state){screen.innerHTML='<h1>Compare two photos</h1>'+upload();return}
  const merchant=role==='merchant',fixed=merchant&&state.fixed;
  const data=readout(state);
  // An acknowledgement by the kitchen doesn't alter the diner's evidence.
  const flags=merchant?data.pending:data.gaps;
  const spots=flags.map(mark).join('');
  const list=flags.map((item,i)=>`<div class="item"><button data-spot="${i}"><b>${i+1}</b>${esc(item.label)}</button>
    <button data-act="review" data-index="${i}" title="I can see this in the serving">Seen in both</button></div>`).join('');
  const reviews=state.reviewed.map(label=>`<button class="undo" data-act="review" data-label="${esc(label)}">Reviewed · ${esc(label)} ↶</button>`).join('');
  const review=fixed?`<div class="tick">✓</div><h2>Menu photo updated</h2>
    <p>Only brightness and contrast changed. Diners now see this serving in the demo menu.</p>
    <a class="primary" href="${url(state.fixed)}" download="menu-photo.jpg">Download menu photo ↓</a>
    ${state.report?'':button('undo','Restore previous photo','quiet')}`:
    `<h2>${flags.length?flags.length+' to review':'Review the photos'}</h2>
    <p>${flags.length?'The checker only spotted these in the ad. Can you see any in both photos?':'No outstanding suggestions. A single view can miss hidden items.'}</p>
    ${list}${reviews}
    ${state.report?`<form id="fix"><p>${state.report.reuse?'The diner allows menu use. Choose their photo or upload your own.':'The diner hasn’t allowed menu use. Take a new kitchen photo.'}</p>
      <label>Kitchen photo<input type="file" name="kitchen" accept="image/png,image/jpeg,image/webp" ${state.report.reuse?'':'required'}></label>
      <label class="permit"><input type="checkbox" required> I approve this menu replacement</label>
      <button class="primary">Update menu photo →</button>
      ${state.report.reuse?'<small>Without a kitchen upload, the diner photo will be used.</small>':''}</form>`:
      button('replace','Use original food →','primary')+'<small>Replaces the demo listing with a lightly brightened serving photo.</small>'}`;
  screen.innerHTML=`<div class="intro"><div><div class="eyebrow">${merchant?'Merchant · Menu review':'Diner · Order history'} / Demo</div>
    <h1>${merchant?(fixed?'Your new listing':'Does the photo match?'):'What I ordered vs. what arrived'}</h1>
    <p class="dish">${esc(state.name)} · Practice order 01</p></div>
    ${button(merchant?'diner':state.report?'open-inbox':'merchant',merchant?'View as diner →':(state.report?'See merchant inbox →':'View as merchant →'),'secondary')}</div>
    <div class="layout">
    <section><div class="photos">
    ${figure(fixed?'Updated menu':merchant?'Menu photo':'Photo at checkout',fixed||data.ordered,fixed?[]:state.menu,fixed?'':spots)}
    ${figure(merchant?'Real serving':'Delivered meal',state.serving,state.meal)}
    </div>
    <div class="caption"><span>${fixed?'Original serving · Brightness +5% · Contrast +4%':(state.cached?'Saved OpenCLIP results':'OpenCLIP · Local run')}${spots&&!fixed&&state.preset?' · Hand-marked locations':''}</span>
    ${merchant&&!fixed?button('scan','Recheck photos ↻'):''}</div>
    ${!merchant&&state.fixed?`<div class="latest"><img src="${url(data.current)}" alt="Updated menu"><div><strong>Menu updated since your order</strong><p>Your report still shows the photo you ordered from.</p></div></div>`:''}
    </section>
    <aside>${merchant?review:reportPanel(data)}</aside></div>
    ${merchant&&state.report?`<div class="inbox"><div><div class="eyebrow">Merchant inbox</div><h2>${esc(state.name)}</h2><p>Order 01 · Original photo at checkout</p><div class="thumbs"><img src="${url(data.ordered)}" alt="At checkout"><img src="${url(state.serving)}" alt="Received"></div></div><div>${reportPanel(data)}</div></div>`:''}
    ${merchant?'<details><summary>Compare your own photos</summary>'+upload()+'</details>':'<a class="secondary" href="/diner?reports">Explore community reports →</a>'}`;
  if(merchant&&state.report&&!state.report.reply){
    const intro=$('.intro');
    intro.insertAdjacentHTML('afterend','<button class="alert" data-act="inbox">1 open diner report · Reply ↓</button>');
  }
}
async function run(task,progress){
  if(busy)return;
  busy=true;warn();screen.inert=true;
  if(progress)warn(progress);
  try{await task();warn()}
  catch(error){if(!state)render();warn(error.message);$('#notice').scrollIntoView({block:'nearest'})}
  finally{screen.inert=false;busy=false}
}
function change(update){
  const id=state.id;
  return save(current=>{
    if(current?.id!==id)throw Error('The order changed. Refresh before continuing.');
    return update(current);
  });
}
document.addEventListener('click',e=>{
  const spot=e.target.closest('[data-spot]');
  if(spot){
    for(const el of document.querySelectorAll('[data-spot]'))el.classList.toggle('active',el.dataset.spot===spot.dataset.spot);
    if(!spot.classList.contains('mark')&&innerWidth<820) $('.mark.active')?.scrollIntoView({block:'center'});
    return;
  }
  const el=e.target.closest('[data-act]');if(!el||busy)return;
  const action=el.dataset.act;
  if(action==='open-inbox'){showRole('merchant');$('.inbox')?.scrollIntoView({block:'center'});return}
  if(['merchant','diner'].includes(action)){showRole(action);scrollTo(0,0);return}
  if(action==='inbox'){$('.inbox').scrollIntoView({block:'center'});return}
  run(async()=>{
    if(action==='reset'){await reset();showRole('merchant');scrollTo(0,0);return}
    if(action==='scan'){
      const menu=await infer(state.ad),meal=await infer(state.serving);
      await change(s=>({...s,menu,meal,cached:false,reviewed:[]}));return;
    }
    let value='';
    if(action==='review')value=el.dataset.label||readout(state).pending[Number(el.dataset.index)].label;
    if(action==='replace'){
      const photo=await readPhoto(state.serving);
      try{value=await resize(photo,'brightness(105%) contrast(104%)')}finally{URL.revokeObjectURL(photo.url)}
    }
    await change(s=>step(s,action,value));
  },action==='scan'?'Checking both photos locally. The first run can take a minute…':'');
});
screen.addEventListener('submit',event=>{
  event.preventDefault();
  const form=event.target,values=new FormData(form);
  run(async()=>{
    if(form.id==='upload'){
      const fresh=await pair(values.get('ad'),values.get('meal'),values.get('dish'));
      await save(()=>fresh);showRole('merchant');
    }else if(form.id==='fix'){
      const upload=values.get('kitchen');
      if(!upload?.size&&!state.report.reuse)throw Error('Provide a kitchen photo.');
      const picture=await readPhoto(upload?.size?upload:state.serving);
      try{
        const reference=await readPhoto(state.ad),served=await readPhoto(state.serving);
        URL.revokeObjectURL(reference.url);URL.revokeObjectURL(served.url);
        if(picture.sha256===reference.sha256||(!state.report.reuse&&picture.sha256===served.sha256))throw Error('Choose a fresh kitchen photo.');
        const cleaned=await resize(picture,'brightness(105%) contrast(104%)');
        await change(s=>step(s,'replace',cleaned));
      }finally{URL.revokeObjectURL(picture.url)}
    }else if(form.id==='report'){
      await change(s=>{
        const next=step(s,'report',values.get('text'));
        next.report.reuse=values.has('reuse');
        return next;
      });
    }else await change(s=>step(s,form.id,values.get('text')));
    scrollTo(0,0);
  },form.id==='upload'?'Checking both photos locally…':'');
});
if(channel)channel.onmessage=async()=>{if(db&&!busy){state=await transact();render()}};
await run(async()=>{
  try{db=await connect();state=await transact()}catch{db=null}
  if(state)render();else await reset();
});
