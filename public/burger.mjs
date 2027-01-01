import {readPhoto,dataUrl} from './images.mjs';
import {resize} from './intake.mjs';
import {startOrder,advance,checklist} from './burger-state.mjs';

const $=s=>document.querySelector(s);
const screen=$('#screen'),notice=$('#notice');
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const button=(act,text,kind='primary')=>`<button type="button" class="${kind}" data-act="${act}">${text}</button>`;
const file=(label,kind)=>`<label class="upload secondary">${label}<input data-file="${kind}" type="file" accept="image/png,image/jpeg,image/webp"></label>`;
const paths=['ad.jpg','meal.png','replacement.png'];
const photos=new Map(),uploads=new Set();
let order,loading=false;
const guides={
  'ad.jpg':{'Fries':[68,28,18,28],'Onion rings':[63,64,23,30],'Milkshake':[57,3,16,25]},
  'replacement.png':{'Fries':[65,15,32,31],'Patty looks different':[6,57,77,15]}
};
function figure(label,photo,flags=[]){
  const boxes=flags.map(({label},i)=>{
    const coords=guides[photo.key]?.[label];
    if(!coords)return '';
    const [x,y,w,h]=coords;
    return `<span class="mark" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%" aria-label="${esc(label)}"><b>${i+1}</b></span>`;
  }).join('');
  return `<figure><figcaption>${label}</figcaption><div class="image ${photo.key==='ad.jpg'?'preset-ad':''}"><div class="frame"><img src="${photo.src}" alt="${label}">${boxes}</div></div></figure>`;
}
const findings=flags=>flags.length?`<ol class="findings">${flags.map(({label,detail})=>`<li><strong>${esc(label)}</strong><p>${esc(detail)}</p></li>`).join('')}</ol>`:
  '<p>No clear difference in the sides or patty. Check both photos before deciding.</p>';
function show(role,title,left,right,step,note=''){
  screen.innerHTML=`<div class="intro"><div><div class="eyebrow">${role} &nbsp; / &nbsp; Order #1042</div><h1>${title}</h1></div>
  <div class="trail">${['Menu','Delivery','Review','Update'].map((name,i)=>`<span class="${i===step?'now':i<step?'done':''}">${i<step?'✓ ':''}${name}</span>`).join('')}</div></div>
  <div class="layout"><section>${left}${note?`<div class="caption">${note}</div>`:''}</section><aside>${right}</aside></div>`;
}
function render(){
  const s=order,{ad,meal,report}=s;
  const pair=(label,photo,flags=[])=>`<div class="photos ${photo.key==='replacement.png'?'portrait':''}">${figure(label,photo,flags)}${figure('Delivered meal',meal)}</div>`;
  const caption=photo=>`${photo.key?'Saved':'Local'} OpenCLIP suggestions · Burger-specific checks${guides[photo.key]?' · Hand-marked locations':''}`;
  if(s.stage==='draft'){
    const missing=s.unchecked;
    show('Merchant','What comes with the combo?',
      figure('Cheeseburger combo &nbsp; · &nbsp; Menu photo',ad)+
      `<div class="caption">${ad.key?'Saved':'Local'} OpenCLIP suggestions · Confirm before publishing ${file('Change photo','draft')}</div>`,
      `<h2>Included in the order</h2><p>We’ve ticked what looks visible. Untick anything you don’t serve.</p>
      <div class="checklist">${checklist(ad).map(item=>`<label><input type="checkbox" data-item="${item}" ${missing.includes(item)?'':'checked'}>${item}</label>`).join('')}</div>
      ${missing.length?`<div class="warning" role="status"><strong>Photo change needed</strong><p>Shown but not included — ${missing.join(', ')}. Choose another photo or correct your selection.</p>${file('Upload a new photo','draft')}</div>`:''}
      <button class="primary" data-act="publish" ${missing.length?'disabled':''}>Publish menu photo →</button>
      <small>Restaurant declaration · Serving unverified</small>`,0);
  }else if(s.stage==='delivered'){
    show('Diner · Menu published','Did your order match?',pair('Photo at checkout',ad),
      `<h2>Report a difference</h2><p>Your delivery photo is attached to this order.</p>
      <form id="complaint"><label>What was different?<textarea required maxlength="400" name="note" placeholder="Describe what arrived">${ad.key==='ad.jpg'?'My fries and onion rings were missing. I got a soft drink instead of the milkshake.':''}</textarea></label>
      <label class="permit"><input type="checkbox" name="permission">Allow the restaurant to use my photo on its menu</label>
      <button class="primary">Send report →</button></form><small>Menu use is optional. The merchant can still review your evidence.</small>`,1);
  }else if(s.stage==='sent'){
    show('Diner · Report sent',report.flags.length?'Your photos show possible differences':'Your report is ready for review',
      pair('Photo at checkout',ad,report.flags),
      `<h2>Photo check</h2>${findings(report.flags)}<small>Report sent to the merchant. No score change from this report alone.</small>${button('open','Open merchant inbox →')}`,1,caption(ad));
  }else if(s.stage==='permission'){
    show('Diner · Photo permission','Can the restaurant use your photo?',
      figure('Your delivery photo',meal),
      `<h2>Menu photo request</h2><p>The restaurant wants to show your photo to future diners. Your report stays open either way.</p>
      ${button('allow','Allow menu use →')}${button('decline','Keep photo private','secondary')}`,2);
  }else if(s.stage==='review'){
    const trial=s.attempts.at(-1);
    const photo=trial?.photo??ad;
    const flags=trial?.flags??report.flags;
    const rejected=trial&&flags.length>0;
    const source=trial?'Proposed menu photo':'Reported menu photo';
    const message=`<div class="message"><strong>Diner · Order #1042</strong><span>${esc(report.note)}</span></div>`;
    const trialButton=!s.attempts.some(t=>t.photo.key==='replacement.png')&&ad.key!=='replacement.png'?
      `<button class="candidate" data-act="trial"><img src="/demo/replacement.png" alt="Alternative burger ad"><span>Check replacement photo<small>Another burger ad</small></span>→</button>`:'';
    show('Merchant · 1 diner report',!trial?'Review the cheeseburger complaint':rejected?'This photo still doesn’t match':'Review the replacement',
      pair(source,photo,flags)+message,
      `<h2>${!trial?'Change the menu photo':rejected?'Replacement on hold':'Ready for your review'}</h2>${findings(flags)}
      ${trial&&!rejected?button('kitchen','Approve kitchen photo →'):''}
      ${trialButton}
      ${file('Upload kitchen photo','review')}
      ${report.permission?`<div class="permission">✓ Diner gave permission</div>${button('diner','Approve & use diner photo →')}`:
      '<p class="warning">The diner hasn’t approved menu use. Upload your own photo or ask for permission.</p>'+button('request','Ask diner for permission →','secondary')}`,2,caption(photo));
  }else{
    show('Merchant · Menu updated','The real meal is now on the menu',
      `<div class="photos">${figure('Previous menu',ad)}${figure('New menu',s.current)}</div>`,
      `<div class="tick">✓</div><h2>Cheeseburger combo</h2><p>${s.source==='diner'?'The diner and restaurant both approved this photo.':'You approved the kitchen photo.'}</p>
      <p>The original order and report stay on file.</p>
      <a href="${s.current.src}" class="primary" download="cheeseburger-combo.jpg">Download new menu photo ↓</a>
      ${button('receipt','View as diner →','secondary')}`,3,'Brightness +5% · Contrast +4% · No generated food');
  }
}
function receipt(){
  show('Diner · Order history','The restaurant changed its photo',
    `<div class="photos">${figure('Your checkout photo',order.ad)}${figure('Current menu',order.current)}</div>`,
    `<h2>Merchant updated the listing</h2><blockquote>${esc(order.report.note)}</blockquote><div class="latest"><img src="${order.meal.src}" alt="Original delivery"><strong>Your delivery photo</strong></div>
    ${button('back','Back to merchant','secondary')}${button('start','Restart demo ↻','quiet')}`,3);
}
async function run(task){
  if(loading)return;
  loading=true;notice.hidden=true;screen.inert=true;
  try{await task();notice.hidden=true}
  catch(e){notice.hidden=false;notice.textContent=e.message;notice.scrollIntoView({block:'nearest'})}
  finally{screen.inert=false;loading=false}
}
function reset(diner=false){
  for(const src of uploads)URL.revokeObjectURL(src);
  uploads.clear();
  order=startOrder(photos.get('ad.jpg'),photos.get('meal.png'));
  if(diner)order=advance(order,'publish');
  render();scrollTo(0,0);
}
async function classify(photo){
  const blob=photo.blob.size>8000000||Math.max(photo.width,photo.height)>2048?await resize(photo):photo.blob;
  const res=await fetch('/api/menu',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'ingredients',burgerReview:true,photo:{name:'burger',data:await dataUrl(blob)}})});
  const result=await res.json();
  if(!res.ok)throw Error(result.error||'Could not check the photo.');
  return result;
}
async function readUpload(blob){
  const photo=await readPhoto(blob);
  try{
    for(const known of photos.values())if(known.hash===photo.sha256)return known;
    notice.hidden=false;notice.textContent='Checking the new photo locally…';
    const result=await classify(photo);
    if(!result.burger)throw Error('The burger isn’t clear. Try another photo.');
    const src=URL.createObjectURL(blob);uploads.add(src);
    return {...result,src,hash:photo.sha256,blob};
  }finally{URL.revokeObjectURL(photo.url)}
}
async function approve(source){
  const next=advance(order,'approve',source);
  const p=await readPhoto(next.current.blob);
  try{
    const blob=await resize(p,'brightness(105%) contrast(104%)');
    const src=URL.createObjectURL(blob);uploads.add(src);
    next.current={...next.current,src,blob};
    order=next;
  }finally{URL.revokeObjectURL(p.url)}
}
$('#reset').onclick=()=>run(()=>order?reset():location.reload());
screen.addEventListener('change',e=>run(async()=>{
  const t=e.target;
  if(t.dataset.item){
    order=advance(order,'toggle',t.dataset.item);
    render();screen.querySelector('[data-item="'+t.dataset.item+'"]')?.focus({preventScroll:true});
  }else if(t.dataset.file&&t.files.length){
    const file=t.files[0];t.value='';
    const value=await readUpload(file);
    if(t.dataset.file==='draft'){
      if(value.hash===order.meal.hash)throw Error('This is the delivery photo. Choose your own menu photo.');
      order=startOrder(value,order.meal);
    }else order=advance(order,'check',value);
    render();scrollTo(0,0);
  }
}));
screen.addEventListener('submit',event=>{
  event.preventDefault();
  run(()=>{
    const form=new FormData(event.target);
    order=advance(order,'report',{note:form.get('note'),permission:form.has('permission')});
    render();scrollTo(0,0);
  });
});
screen.addEventListener('click',event=>{
  const action=event.target.closest('[data-act]')?.dataset.act;
  if(!action)return;
  run(async()=>{
    if(action==='start')return reset();
    if(action==='receipt'){receipt();scrollTo(0,0);return}
    if(action==='trial')order=advance(order,'check',photos.get('replacement.png'));
    else if(action==='allow'||action==='decline')order=advance(order,'respond',action==='allow');
    else if(action==='kitchen'||action==='diner')await approve(action);
    else if(action!=='back')order=advance(order,action);
    render();scrollTo(0,0);
  });
});
await run(async()=>{
  const cache=await fetch('/demo/burger.json').then(r=>r.ok?r.json():{}).catch(()=>({}));
  await Promise.all(paths.map(async key=>{
    const src='/demo/'+key;
    const response=await fetch(src);
    if(!response.ok)throw Error('The local cheeseburger photos are missing. Open the photo comparison demo instead.');
    const blob=await response.blob(),photo=await readPhoto(blob);
    try{
      const saved=cache[key];
      const result=saved?.hash===photo.sha256&&saved.burger?saved:await classify(photo);
      photos.set(key,{...result,key,src,hash:photo.sha256,blob});
    }finally{URL.revokeObjectURL(photo.url)}
  }));
  reset(new URLSearchParams(location.search).get('role')==='diner');
});
