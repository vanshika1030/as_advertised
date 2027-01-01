import { canvas, readPhoto, dataUrl } from './images.mjs';
import { inspectListing } from './check.mjs';
import { angles, portion, signals, status, classify, retakes, validateOffer, weightTarget, measuredPortion,reviewItems,itemWarning } from './claims.mjs';

const titles=['Menu photo',...angles,'Empty container'];
const help=['The image diners will see','Show the entire serving and sides','Show the depth of the serving','Show toppings and ingredients','Empty on scale · show the g symbol'];
const safe=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const icon=(i)=>`<svg class="guide" viewBox="0 0 104 78" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round">
<path d="M6 24V8h18m56 0h18v16M6 54v16h18m56 0h18V54"/>
${[
'<rect x="25" y="18" width="54" height="42" rx="6"/><path d="m26 52 16-15 11 10 9-7 16 15"/><circle cx="63" cy="29" r="5"/>',
'<circle cx="52" cy="39" r="28"/><circle cx="52" cy="39" r="21"/><circle cx="44" cy="38" r="8"/><path d="M56 30l6 4-5 6m-4 10 9-3"/>',
'<path d="M18 37h68q-8 22-22 22H40q-14 0-22-22ZM26 37q0-14 12-12 10-18 22-2 17-5 18 14M33 61h38"/>',
'<circle cx="46" cy="34" r="22"/><path d="m62 50 16 16M33 37q6-10 15-3t11-6m-18-6 3 3m6 17 3 1"/>',
'<path d="M27 30h50l9 28H18zM24 23h56M40 40h24v11H40z"/>'
][i]}</svg>`;
const keys=['menu','top','side','close','tare'];
const url=id=>'/api/menu/image/'+id;

function jpeg(surface){
  return new Promise((resolve,reject)=>surface.toBlob(blob=>blob?resolve(blob):reject(Error('Image conversion failed.')),'image/jpeg',0.95));
}
export async function resize(photo,filter='none'){
  const scale=Math.min(1,1800/Math.max(photo.width,photo.height));
  const {surface,context}=canvas(Math.round(scale*photo.width),Math.round(scale*photo.height));
  context.fillStyle='white'; context.fillRect(0,0,surface.width,surface.height);
  context.filter=filter;
  context.drawImage(photo.image,0,0,surface.width,surface.height);
  return jpeg(surface);
}
// Keep small items intact when the local model can already read the upload.
export function menuPhoto(photo){
  return photo.blob.size<=8000000&&Math.max(photo.width,photo.height)<=2048
    ?photo.blob:resize(photo);
}
const release=p=>{if(p) URL.revokeObjectURL(p.url)};
function fingerprint(p) {
  const data=canvas(24,24,p.image).context.getImageData(0,0,24,24).data;
  return data.filter((_,i)=>i%4!==3);
}
function alike(a,b){
  const x=fingerprint(a), y=fingerprint(b);
  return x.reduce((sum,v,i)=>sum+Math.abs(v-y[i]),0)/x.length<3;
}
function markChip(state) {
  return `<span class="chip ${state==='Plausible'||state==='No flags'?'good':''}">${safe(state)}</span>`;
}
function itemPreview(pic,item){
  const box=item.boxes[0];if(!box)return '';
  const span=Math.max(box.width*pic.width,box.height*pic.height)*1.32;
  const left=(box.x+box.width/2)*pic.width-span/2;
  const top=(box.y+box.height/2)*pic.height-span/2;
  return `<svg class="item-crop" aria-hidden="true" viewBox="${left} ${top} ${span} ${span}"><image href="${pic.url}" width="${pic.width}" height="${pic.height}"/></svg>`;
}
function itemMarks(pic){
  const marks=pic?.items?.flatMap(item=>item.boxes.map(b=>
    `<rect x="${b.x*pic.width}" y="${b.y*pic.height}" width="${b.width*pic.width}" height="${b.height*pic.height}" rx="10" fill="none" stroke="${item.spots?'#9bffcc':'#ffdc7c'}" stroke-width="2.4" vector-effect="non-scaling-stroke"/>`));
  return marks?.length?`<svg aria-hidden="true" class="item-marks" viewBox="0 0 ${pic.width} ${pic.height}">${marks.join('')}</svg>`:'';
}
function options(pic,listingOnly){
  if(!pic)return '';
  if(pic.itemError)return `<p class="note">${safe(pic.itemError)} <button class="text-link" type="button" data-suggest>Try again</button></p>`;
  if(!pic.items)return '<p role="status" class="finding-items">Looking for food and sides in your photo…</p>';
  const changePhoto='<button type="button" class="text-link" data-change-photo>Change photo →</button>';
  const excluded=pic.items.filter(i=>pic.answers[i.label]==='excluded').map(i=>safe(i.label));
  const warning=pic.blocked?'This photo is linked to a diner report. Choose a different photo.':
    excluded.length?'Shown but not included — '+excluded.join(', ')+'. Upload an accurate photo or correct your selection.':'';
  const notice=warning?`<p class="note" role="alert">${warning} ${changePhoto}</p>`:'';
  if(!pic.items.length)return notice||'<p class="note">No clear suggestions. Add visible sides in the ingredients field.</p>';
  const done=pic.items.filter(i=>pic.answers[i.label]).length;
  const choices=pic.items.map((item,n)=>{
    const value=pic.answers[item.label];
    if(listingOnly)return `<label class="menu-choice"><input type="checkbox" data-choice="included" data-item="${n}" ${value==='included'?'checked':''}>${item.count>1?item.count+' × ':''}${safe(item.label)}</label>`;
    return `<div class="item-row" data-answer="${value||''}"><b>${itemPreview(pic,item)}${item.count>1?item.count+' × ':''}${safe(item.label)}</b>
      <div class="item-picks" role="group" aria-label="${safe(item.label)}">
        <label><input type="checkbox" data-choice="included" data-item="${n}" ${value==='included'?'checked':''}>Included</label>
        <button type="button" data-item="${n}" data-choice="excluded" aria-pressed="${value==='excluded'}">Not served</button>
        <button type="button" data-item="${n}" data-choice="misread" aria-pressed="${value==='misread'}">Misread</button>
      </div></div>`;
  }).join('');
  return `<section class="item-check"><div class="line"><h3>What comes with the order?</h3><b>${listingOnly?(pic.items.length-excluded.length)+' included':done+' / '+pic.items.length}</b></div>
    <small>${listingOnly?'We’ve ticked the items we spotted. Untick anything you don’t serve.':'Check what you serve. Choose “Misread” for a wrong guess.'}</small>${listingOnly?'<div class="menu-choices">'+choices+'</div>':choices}
    ${notice}</section>`;
}
function itemResults(items){
  if(!items?.length)return '';
  return `<section class="item-results"><h3>Menu vs serving</h3>${items.map(i=>{
    const warning=itemWarning(i);
    const where=i.seen.map(index=>angles[index]).join(' · ');
    return `<div class="line"><b>${safe(i.label)}</b><small>${where||'No matching view'}</small><span class="chip ${warning?'':'good'}">${warning||'Included'}</span></div>`;
  }).join('')}<small>Visual suggestions can miss hidden ingredients. Check unfamiliar results by eye.</small></section>`;
}
function displayReading(title,reading){
  if(!reading)return `<div class="readout"><small>${title}</small><b>Waiting for photo</b></div>`;
  const {photo,box,grams,src}=reading;
  const path=src||url(photo);
  const [x,y,w,h]=box;
  return `<a class="readout" href="${path}" target="_blank" rel="noopener">
    <div class="frame"><img src="${path}" alt="${title} scale evidence"><i class="mark" style="left:${x*100}%;top:${y*100}%;width:${w*100}%;height:${h*100}%"></i></div>
    <div><small>${title}</small><b>${grams} g ↗</b><small>${reading.passes}/3 reads agree</small></div></a>`;
}
export function resultPanel(check,menu,viewIndex=0,focus=-1){
  const excluded=retakes(check.model);
  const entry=check.views[viewIndex], alerts=excluded.includes(viewIndex)?[]:entry.result.alerts;
  const model=check.model?.views;
  const p=check.portion, measured=portion(p);
  const flags=signals(check);
  const regionMarks=alerts.map((a,i)=>a.boxes.slice(0,10).map(b=>
    (focus===i||focus===-1&&['ingredient','bowl'].includes(a.kind))?
    `<i class="mark ${a.kind}" style="left:${100*b.x}%;top:${100*b.y}%;width:${100*b.width}%;height:${100*b.height}%"></i>`:'').join('')).join('');
  return `<section class="audit-output">
    ${excluded.length?'<p class="note">Retake '+excluded.map(i=>angles[i]).join(' and ')+'. Show the meal clearly. A display alone or an unrelated photo cannot count as a serving view.</p>':''}
    <div class="angle-tabs">${angles.map((label,i)=>`<button type="button" data-view="${i}" aria-pressed="${i===viewIndex}">${label}${excluded.includes(i)?' · Retake':''}</button>`).join('')}</div>
    <div class="pair"><figure><figcaption>On the menu</figcaption><div class="frame"><img src="${menu}" alt="Menu photo">${regionMarks}</div></figure>
    <figure><figcaption>${angles[viewIndex]} · ${entry.camera?'Camera':'Uploaded'}</figcaption><div class="frame"><img src="${entry.src||url(entry.photo)}" alt="${angles[viewIndex]}"></div></figure></div>
    <div class="findings"><h3>${excluded.includes(viewIndex)?'Excluded from comparison':alerts.length?'Inspect possible changes':entry.result.status==='quiet'&&entry.result.detectorAvailable?'No changes flagged in this view':'Check this view manually'}</h3>
    ${alerts.map((a,i)=>`<button type="button" data-signal="${i}" aria-pressed="${focus===i}">${safe(a.label)}</button>`).join('')}
    <p>${focus!==-1?safe(alerts[focus].detail.replace(/original|reference/g,'serving').replace(/draft/g,'menu')):alerts.length?'Tap a finding to locate it. Different angles can change what’s visible.':'Compare only what is visible from this angle.'}</p>
    ${!entry.result.detectorAvailable?'<small>Object counting unavailable. Review items by eye.</small>':''}</div>
    ${itemResults(check.items)}
    <div class="result-grid">
    <section><h3>Three-view findings</h3>${flags.map(([name,indices])=>`<button class="line" type="button" data-jump="${indices[0]}" data-label="${safe(name)}"><b>${safe(name)}</b><small>${indices.map(i=>angles[i]).join(' · ')} ↗</small></button>`).join('')||'<p>No specific extra bowls, vessels or pea-like spots flagged.</p>'}
    <small>Side and detail shots can hide items. Check the full plate before deciding.</small></section>
    <section><h3>Dish name</h3>${titles.slice(0,4).map((label,i)=>`<div class="line">${label} ${markChip(classify(model?.[i]))}</div>`).join('')}
    <small>${model?'Local CLIP comparison · visual clue only':'Local model unavailable. Check the name yourself.'}</small></section>
    <section><h3>${p.promised} ${p.unit} ${p.fromScale?'from scale photos':'advertised'}</h3><p>${measured.detail}</p>
    ${markChip(p.fromScale?'New listing weight':measured.ok?(measured.gap>0?measured.gap+' g above claim':'Consistent'):'Adjust portion')}
    <small>${p.unit==='g'?(check.weightEvidence?'Read from two photos · scale setup unverified':'Legacy manual readings · unverified'):'Counted from your marks'}</small>
    ${check.weightEvidence?`<div class="readings">${displayReading('Empty',check.weightEvidence.empty)}${displayReading('Filled',check.weightEvidence.full)}</div>`:''}</section>
    ${check.sides.length?`<section><h3>Declared sides & ingredients</h3>${check.sides.map((s,i)=>`<div class="line">${safe(s)}<small>${model&&model[0].sides[i]-Math.max(...model.slice(1).map(v=>v.sides[i]))>0.04?'Stronger menu signal':'Confirm by eye'}</small></div>`).join('')}<small>Appearance cannot establish ingredients or allergens.</small></section>`:''}
    </div></section>`;
}
export function connectResult(el,check,menu){
  let index=0,focus=-1;
  const draw=()=>{el.innerHTML=resultPanel(check,menu,index,focus)};
  el.onclick=e=>{
    const d=e.target.closest('button')?.dataset;
    if(!d)return;
    if(d.view!==undefined){index=+d.view;focus=-1}
    if(d.signal!==undefined)focus=focus===+d.signal?-1:+d.signal;
    if(d.jump!==undefined){
      index=+d.jump;focus=check.views[index].result.alerts.findIndex(a=>a.label===d.label);
      el.scrollIntoView({behavior:'smooth'});
    }
    draw();
  };
  draw();
}

export async function wizard(app,api,dishes,practice=false){
  const params=new URLSearchParams(location.search),id=params.get('dish');
  const dish=dishes.find(d=>d.id===id);
  if(id&&!dish)throw Error('Dish unavailable. Open My menu to start again.');
  const listingOnly=!dish;
  const prior=dish?.inspection?.portion;
  const photos={}, state={name:dish?.name||'',restaurant:dish?.restaurant||dishes[0]?.restaurant||'',description:dish?.description||'',
    unit:prior?.unit||'pieces',promised:prior?.unit==='pieces'?prior.promised:1,menu:[],top:[]};
  let pair=null;
  const picture=async p=>({name:'photo.jpg',data:await dataUrl(p.blob)});
  function drawOptions(){
    const node=el('#suggestions');
    if(node)node.innerHTML=options(photos.menu,listingOnly);
    if(listingOnly){
      const save=el('.wizard-actions .primary');
      const blocked=Boolean(photos.menu?.blocked);
      const excluded=Object.values(photos.menu?.answers??{}).includes('excluded');
      const scanning=photos.menu&&!photos.menu.items&&!photos.menu.itemError;
      save.disabled=blocked||excluded||Boolean(scanning);
      save.textContent=blocked?'Change photo to publish':excluded?'Review selection':scanning?'Scanning photo…':'Publish menu photo →';
    }
    const preview=el('[data-drop="menu"]');
    if(preview){
      preview.querySelector('.item-marks')?.remove();
      preview.insertAdjacentHTML('beforeend',itemMarks(photos.menu));
    }
  }
  async function suggest(pic){
    if(!pic||pic.items)return;
    if(pic.searching)return pic.searching;
    pic.itemError=null;
    pic.answers??={};
    pic.searching=(async()=>{
      try{
        const result=await api({action:'ingredients',listingOnly,photo:await picture(pic)});
        pic.items=result.items;pic.blocked=result.blocked;
        if(listingOnly)pic.answers=Object.fromEntries(pic.items.map(item=>[item.label,'included']));
      }
      catch(e){pic.itemError=e.message}
      finally{pic.searching=null;if(pic===photos.menu)drawOptions()}
    })();
    drawOptions();
    return pic.searching;
  }
  const target=()=>weightTarget(state.name,state.description,(backup?.photo??photos.menu)?.printed,prior);
  let step=0,check=null,backup=null,working=false,stream;
  const camera=document.querySelector('#editor');
  function stop(){stream?.getTracks().forEach(track=>track.stop());stream=null}
  camera.addEventListener('close',stop);
  window.addEventListener('pagehide',stop);
  api({action:'recognize',warmup:true}).catch(()=>{});
  const el=s=>app.querySelector(s);
  const field=(label,key,attrs='')=>`<label>${label}<input name="${key}" value="${safe(state[key])}" ${attrs}></label>`;
  function slot(i) {
    const key=keys[i],photo=photos[key];
    const weighed=state.unit==='g'&&['tare','side'].includes(key);
    const label=weighed&&key==='side'?'Filled container · side view':titles[i];
    return `<div class="slot"><div><b>${label}</b><small>${weighed&&key==='side'?'Food and display together · show g':help[i]}</small></div>
      <label class="target" data-drop="${key}"><input type="file" data-slot="${key}" accept="image/jpeg,image/png,image/webp" aria-label="${label}">
      ${photo?`<img src="${photo.url}" alt="${titles[i]}"><span class="source">${photo.camera?'Camera':'Upload'} · Change</span>`:icon(i)+'<span>Choose photo</span>'}</label>
      <div class="photo-actions"><button type="button" class="secondary" data-camera="${key}"><i class="camera"></i>Take photo</button>
      ${practice&&listingOnly&&key==='menu'?'<button type="button" class="primary" data-burger-ad>Load burger ad</button>':''}</div></div>`;
  }
  function marking(key,label) {
    return `<figure><figcaption>${label} · ${state[key].length} <button type="button" class="undo" data-undo="${key}">Undo</button></figcaption>
      <div class="frame count" data-count="${key}"><img draggable="false" src="${photos[key].url}" alt="Mark each piece on ${label}">${state[key].map(([x,y],i)=>`<span style="left:${100*x}%;top:${100*y}%">${i+1}</span>`).join('')}</div></figure>`;
  }
  const measurement=()=>state.unit==='g'?measuredPortion(target(),photos.tare?.reading?.grams,photos.side?.reading?.grams):
    {unit:'pieces',promised:+state.promised,menu:state.menu,top:state.top};
  function weightEvidence(){
    if(state.unit!=='g')return null;
    return {empty:photos.tare?.reading,full:photos.side?.reading};
  }
  function menuStatus(){
    const node=el('#portion-note');if(!node)return;
    const pic=photos.menu;
    node.classList.remove('short');
    try{
      if(pic?.menuError)throw Error(pic.menuError);
      if(pic?.menuPending){node.textContent='Reading the menu photo…';return}
      const claim=target();
      if(claim&&state.unit!=='g')throw Error('This listing promises '+claim+' g. Select scale photos.');
      node.textContent=claim?'Advertised · '+claim+' g. We’ll compare this with the scale.':
        state.unit==='g'?'For food sold by weight, add empty and filled scale photos next.':
        'For a combo, count the main item. One burger is one serving.';
    }catch(e){node.classList.add('short');node.textContent=e.message}
  }
  async function readMenu(pic){
    if(!pic||pic.printed!==undefined)return;
    if(pic.menuPending)return pic.menuPending;
    pic.menuError=null;
    pic.menuPending=(async()=>{
      try{pic.printed=(await api({action:'read-menu',photo:await picture(pic)})).grams}
      catch(error){pic.menuError=error.message}
      finally{pic.menuPending=null;menuStatus()}
    })();
    menuStatus();
    return pic.menuPending;
  }
  async function compareScales(){
    const {tare,side}=photos;
    if(!tare?.reading||!side?.reading||pair)return;
    const current=pair={pending:true};
    try{
      const response=await api({action:'weigh-pair',tare:await picture(tare),full:await picture(side)});
      if(response.net!==side.reading.grams-tare.reading.grams)throw Error('The readings changed. Retake both photos.');
      current.net=response.net;
    }catch(error){current.error=error.message}
    finally{current.pending=false;if(current===pair)weigh()}
  }
  function weigh(){
    const out=el('#net');if(!out)return;
    const results=weightEvidence();
    for(const [key,label] of [['tare','Empty'],['side','Filled']]){
      const pic=photos[key],slot=el('#'+key+'-status');
      slot.innerHTML=pic?.reading?displayReading(label,pic.reading):pic?.error?
        `<div class="rescan"><b>${label} · Retake photo</b><small>${safe(pic.error)}</small><button type="button" data-retry="${key}" class="text-link">Retry reading</button></div>`:
        pic?`<div class="readout loading">Reading ${label.toLowerCase()} scale…</div>`:displayReading(label,null);
    }
    out.className='pending';
    if(!results.empty||!results.full){out.textContent='Waiting for both scale readings';return}
    if(!pair)void compareScales();
    if(pair?.pending){out.textContent='Checking both photos…';return}
    if(pair?.error){out.className='short';out.textContent=pair.error;return}
    out.className='';
    try{
      const m=portion(measurement());
      out.textContent=m.detail+' · '+(target()==null?'New listing weight':m.ok?(m.gap?m.gap+' g above claim':'Meets the advertised weight'):(-m.gap)+' g short');
      out.classList.toggle('short',!m.ok);
    }catch(error){out.textContent=error.message;out.classList.add('short')}
  }
  async function scan(key){
    const pic=photos[key];
    if(!pic||pic.pending||pic.reading||state.unit!=='g')return;
    pic.pending=true;pic.error=null;weigh();
    try{
      const reading=await api({action:'read-scale',photo:{name:'display.jpg',data:await dataUrl(pic.blob)}});
      pic.reading={...reading,src:pic.url};
    }catch(e){pic.error=e.message}
    finally{pic.pending=false;if(photos[key]===pic)weigh()}
  }
  function proof(){
    if(state.unit==='pieces')return `<h3>Count the pieces</h3><p>Tap each advertised piece once on both images. For a whole meal, count the main servings.</p>
      ${photos.top?`<div class="pair">${marking('menu','On the menu')}${marking('top','Top view')}</div>`:'<small>Add the top view to start counting.</small>'}`;
    return `<div class="weigh-panel"><div class="readings"><div id="tare-status"></div><div id="side-status"></div></div>
      <output id="net" aria-live="polite"></output>
      <small>Check the highlighted digits. If they’re wrong, retake the photo. A display reading alone can’t confirm the food’s true weight.</small></div>`;
  }
  function render(){
    app.innerHTML=`<div class="stepsbar" ${listingOnly?'hidden':''}>${['Menu & details','Real serving','Review'].map((name,i)=>`<span class="${step===i?'now':step>i?'done':''}"><b>${step>i?'✓':i+1}</b>${name}</span>`).join('')}</div>
      <div class="wizard"><header><h1>${['What’s on the menu?','Show the real serving.','Check the difference.'][step]}</h1>
      <p>${listingOnly?'Add one menu photo and confirm what’s included. No serving photos needed.':
        [dish.recheck?.due?'Repeated diner concerns · Check this listing against your next serving.':'Serving check · Confirm the menu, then add three views.', 'Three distinct views of the same meal. Use original, unfiltered photos.',safe(state.name)+' · '+safe(state.restaurant)][step]}</p></header>
      <form id="intake" class="panel">
      ${step===0?`<div class="listing-form">${slot(0)}<div class="fields">
        ${field('Restaurant & branch','restaurant','required maxlength="100" '+(dish?'readonly':''))}
        ${field('Dish name','name','required maxlength="90" '+(dish?'readonly':''))}
        ${field('Sides & ingredients <small>Optional · separate with commas</small>','description','maxlength="300"')}
        ${listingOnly?'':`<div class="portion-choice"><b>How is it sold?</b>
        <div role="group" aria-label="Measure by"><button type="button" data-unit="g" aria-pressed="${state.unit==='g'}">Scale photos · g</button>
        <button type="button" data-unit="pieces" aria-pressed="${state.unit==='pieces'}" ${prior?.unit==='g'?'disabled':''}>Count pieces</button></div>
        ${state.unit==='pieces'?field('Advertised pieces','promised','type="number" required min="1" max="100"'):''}
        <small id="portion-note" role="status"></small></div>`}
      </div></div><div id="suggestions"></div>`:step===1?`${state.unit==='g'?`<section class="weigh-steps"><h3>Weigh before and after${target()?' · '+target()+' g advertised':''}</h3><p>Show the same container and the full display in both shots. Use whole grams. Don’t reset the scale between photos.</p></section><div class="two scale-slots">${slot(4)}${slot(2)}</div><div class="proof">${proof()}</div><h3>Two more angles</h3><div class="two scale-slots">${slot(1)}${slot(3)}</div>`:`<div class="viewslots">${[1,2,3].map(slot).join('')}</div><section class="proof">${proof()}</section>`}`:
      `<div class="result-head">${markChip(status(check))}<span>3 views checked</span><button type="button" class="secondary" data-fix>${backup?'Restore previous image':'Use original food'}</button></div>
      ${backup?'<small>Using the top view with gentle brightness and contrast adjustments. All checks have been rerun.</small>':''}
      <div id="comparison"></div>${backup?'<div id="suggestions"></div>':''}
      ${check.items?.some(i=>i.answer==='excluded')?'<p class="note">Your photo shows an item you don’t serve. Choose Use original food or change the menu photo before saving.</p>':''}
      ${!portion(check.portion).ok?`<p class="note">${check.portion.unit==='g'?(-portion(check.portion).gap)+' g short. Go back and photograph a full serving on the scale.':'Piece counts differ. Go back to check the serving and your marks.'}</p>`:''}
      <label class="consent"><input type="checkbox" required>I reviewed these findings and the actual serving.</label>`}
      <div id="issue" role="alert" hidden></div>
      <div class="wizard-actions">${step?'<button type="button" class="secondary" data-back>← Back</button>':'<a href="/merchant">My menu</a>'}
        <button class="primary" ${step===2&&(!portion(check.portion).ok||retakes(check.model).length||check.items?.some(i=>i.answer==='excluded'))?'disabled':''}>${listingOnly?'Save to menu →':[state.unit==='g'?'Weigh the serving →':'Add real photos →','Run three-view check →','Save to menu →'][step]}</button></div>
      </form></div>`;
    if(step===2)connectResult(el('#comparison'),check,photos.menu.url);
    if(step===0){
      menuStatus();if(!listingOnly&&!photos.menu?.menuError)void readMenu(photos.menu);
      if(!photos.menu?.itemError)void suggest(photos.menu);
    }
    drawOptions();
    weigh();
    if(step===1&&state.unit==='g')for(const key of ['tare','side'])if(!photos[key]?.error)void scan(key);
  }
  async function setPic(key,file,live=false,clean=false){
    const raw=await readPhoto(file);
    let pic;
    try{pic=await readPhoto(listingOnly&&key==='menu'&&!clean?await menuPhoto(raw):await resize(raw,clean?'brightness(105%) contrast(104%)':'none'),key+'.jpg')}
    finally{release(raw)}
    if((key==='tare'&&Object.values(photos).some(p=>p!==photos.tare&&p.sha256===pic.sha256))||
       (key!=='tare'&&photos.tare?.sha256===pic.sha256)){
      release(pic);throw Error('Use separate empty and filled photos.');
    }
    if(['top','side','close'].includes(key)&&['top','side','close'].some(other=>other!==key&&photos[other]&&alike(photos[other],pic))){
      release(pic);throw Error('These views look identical. Use a separate photo from each angle.');
    }
    if(backup&&(key==='top'||key==='menu')){
      if(key==='top'){release(photos.menu);photos.menu=backup.photo;state.menu=backup.marks}
      else release(backup.photo);
      backup=null;
    }
    if(key==='top'||key==='menu')state[key]=[];
    release(photos[key]);photos[key]=pic;pic.camera=live;
    if(key==='tare'||key==='side')pair=null;
    check=null;
  }
  async function guard(task){
    if(working)return;
    working=true;
    const form=el('#intake');form.inert=true;
    const error=el('#issue');error.hidden=true;
    try{await task()}catch(e){
      if(!el('#intake'))render();
      if(step===2&&el('.wizard-actions .primary'))el('.wizard-actions .primary').textContent='Save to menu →';
      const node=el('#issue');node.hidden=false;node.textContent=e.message;node.scrollIntoView({block:'nearest'});
    }finally{form.inert=false;working=false}
  }
  async function capture(key){
    try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920}},audio:false})}
    catch{throw Error('Camera unavailable. Allow camera access or choose a saved photo.')}
    document.querySelector('#dialog-title').textContent=titles[keys.indexOf(key)];
    const content=document.querySelector('#editor-content');
    content.innerHTML='<video autoplay playsinline muted></video><button type="button" class="primary" disabled>Capture photo</button>';
    const video=content.querySelector('video'),shoot=content.querySelector('button');
    video.onloadeddata=()=>shoot.disabled=false;
    video.srcObject=stream;camera.showModal();
    shoot.onclick=()=>guard(async()=>{
      const picture=canvas(video.videoWidth,video.videoHeight,video).surface;
      stop();camera.close();
      await setPic(key,await jpeg(picture),true);render();
    });
  }
  async function inspect(){
    if(!photos.top||!photos.side||!photos.close)throw Error('Add all three serving photos first.');
    if(state.unit==='g'&&(!photos.tare?.reading||!photos.side?.reading))
      throw Error('Wait for both readings or retake any unreadable scale photos.');
    if(state.unit==='g'){
      if(pair?.error){const message=pair.error;pair=null;weigh();throw Error(message)}
      if(!pair||pair.pending)throw Error('Wait for the photo comparison to finish.');
    }
    const p=measurement();portion(p);
    const pics=[photos.menu,photos.top,photos.side,photos.close];
    const sides=state.description.split(',').map(x=>x.trim().slice(0,60)).filter(Boolean).slice(0,5);
    const model=Promise.all(pics.map(async pic=>({data:await dataUrl(pic.blob)})))
      .then(([photo,...refs])=>api({action:'recognize',withItems:true,name:state.name,description:state.description,
        photo,views:refs.map(photo=>({photo}))})).catch(()=>null);
    app.innerHTML=`<section class="waiting panel"><div class="scan-image"><img alt="" src="${photos.menu.url}"></div><h2 role="status"></h2><progress max="4" value="0"></progress><p>Photos stay on this computer.</p></section>`;
    window.scrollTo(0,0);
    const views=[];
    for(let i=1;i<=3;i++){
      el('h2').textContent='Comparing '+angles[i-1].toLowerCase()+'…';
      const result=await inspectListing(pics[i],pics[0]);
      views.push({result,src:pics[i].url,camera:pics[i].camera});
      el('progress').value=i;
    }
    el('h2').textContent='Checking the dish name locally…';
    const recognized=await model;
    if(!recognized?.items)throw Error('Local food recognition unavailable. Retry the check.');
    photos.menu.items=recognized.items;
    photos.menu.answers??={};
    if(backup){
      // Only transfer explicit confirmations that still have a visual match.
      for(const i of recognized.items)if(!photos.menu.answers[i.label]&&backup.photo.answers[i.label]==='included')
        photos.menu.answers[i.label]='included';
    }
    const items=recognized.items.map(i=>({...i,answer:photos.menu.answers[i.label]}));
    check={views,portion:p,model:recognized,sides,items,weightEvidence:weightEvidence()};
    step=2;render();
  }
  async function save(){
    reviewItems(check.items,photos.menu.answers);
    el('.wizard-actions .primary').textContent='Saving…';
    const response=await api({action:'publish',dish:dish?.id,listing:dish?.current.id,name:state.name,
      restaurant:state.restaurant,description:state.description,photo:await picture(photos.menu),answers:photos.menu.answers,
      portion:state.unit==='g'?{unit:'g',promised:target()}:check.portion,
      tare:state.unit==='g'?await picture(photos.tare):undefined,
      views:await Promise.all(check.views.map(async(v,i)=>({camera:v.camera,result:v.result,photo:await picture(photos[keys[i+1]])})))});
    location.assign('/merchant?dish='+response.dish+'&saved=1');
  }
  app.addEventListener('input',e=>{
    const t=e.target;
    if(!t.name)return;
    state[t.name]=t.type==='checkbox'?t.checked:t.value;
    menuStatus();
  });
  app.addEventListener('change',e=>{
    const t=e.target;
    if(t.dataset.slot&&t.files.length)guard(async()=>{await setPic(t.dataset.slot,t.files[0]);render()});
  });
  for(const name of ['dragover','drop'])app.addEventListener(name,e=>{
    const box=e.target.closest('[data-drop]');
    if(!box)return;
    e.preventDefault();
    if(name==='drop'&&e.dataTransfer.files.length)guard(async()=>{await setPic(box.dataset.drop,e.dataTransfer.files[0]);render()});
  });
  app.addEventListener('submit',e=>{
    e.preventDefault();e.stopPropagation();
    guard(async()=>{
      if(step===0){
        if(!photos.menu)throw Error('Choose the menu photo first.');
        if(!state.name.trim()||!state.restaurant.trim())throw Error('Enter both the dish and the restaurant.');
        el('.wizard-actions .primary').textContent='Checking menu…';
        await Promise.all([listingOnly?null:readMenu(photos.menu),suggest(photos.menu)]);
        el('.wizard-actions .primary').textContent=listingOnly?'Publish menu photo →':state.unit==='g'?'Weigh the serving →':'Add real photos →';
        if(photos.menu.menuError)throw Error(photos.menu.menuError);
        if(photos.menu.itemError)throw Error(photos.menu.itemError);
        if(!listingOnly&&photos.menu.items.some(i=>!photos.menu.answers[i.label])){
          el('.item-row[data-answer=""] input')?.focus();
          throw Error('Review each suggested item before continuing.');
        }
        if(!listingOnly)reviewItems(photos.menu.items,photos.menu.answers);
        if(listingOnly){
          if(photos.menu.blocked||Object.values(photos.menu.answers).includes('excluded'))
            throw Error('Use a different menu photo showing only what is served.');
          const response=await api({action:'list',restaurant:state.restaurant,name:state.name,
            description:state.description,photo:await picture(photos.menu),answers:photos.menu.answers});
          location.assign('/merchant?dish='+response.dish+'&saved=1');
          return;
        }
        validateOffer(state.name,state.description,{unit:state.unit,promised:state.unit==='g'?target():+state.promised},photos.menu.printed,prior);
        step=1;render();window.scrollTo(0,0);
      }else if(step===1)await inspect();
      else await save();
    });
  });
  app.addEventListener('click',e=>{
    const t=e.target.closest('button,[data-count],input[data-item]');if(!t||working)return;
    const d=t.dataset;
    if(practice&&listingOnly&&d.burgerAd!==undefined){
      guard(async()=>{
        const response=await fetch('/demo/ad.jpg');
        if(!response.ok)throw Error('Choose the burger ad from your files.');
        await setPic('menu',await response.blob());
        state.restaurant||='Harbour Kitchen';
        state.name||='Cheeseburger combo';
        render();
      });
      return;
    }
    if(d.changePhoto!==undefined){
      if(step!==0){step=0;render()}
      el('input[data-slot="menu"]').click();return;
    }
    if(d.suggest!==undefined){void suggest(photos.menu);return}
    if(d.item!==undefined){
      const pic=photos.menu,item=pic.items[+d.item];
      pic.answers[item.label]=listingOnly?(t.checked?'included':'excluded'):(pic.answers[item.label]===d.choice?null:d.choice);
      if(step===2){
        check.items[+d.item].answer=pic.answers[item.label];
        render();
      }else drawOptions();
      el('[data-item="'+d.item+'"][data-choice="'+d.choice+'"]')?.focus({preventScroll:true});
      return;
    }
    if(d.unit){state.unit=d.unit;render();el('[data-unit="'+state.unit+'"]').focus();return}
    if(d.retry)void scan(d.retry);
    if(d.camera)guard(()=>capture(d.camera));
    if(d.back!==undefined){step--;render();window.scrollTo(0,0)}
    if(d.count||d.undo){
      const key=d.count||d.undo;
      if(d.undo)state[key].pop();
      else {
        const rect=t.getBoundingClientRect();
        state[key].push([(e.clientX-rect.left)/rect.width,(e.clientY-rect.top)/rect.height]);
      }
      el('.proof').innerHTML=proof();
    }
    if(d.fix!==undefined)guard(async()=>{
      if(backup){release(photos.menu);photos.menu=backup.photo;state.menu=backup.marks;backup=null}
      else{
        const cleaned=await readPhoto(await resize(photos.top,'brightness(105%) contrast(104%)'),'menu.jpg');
        backup={photo:photos.menu,marks:state.menu};photos.menu=cleaned;state.menu=state.top.slice();
      }
      step=1;await inspect();
    });
  });
  if(dish){
    const source=dish.orders.find(row=>row.id===params.get('order'))?.evidence.find(e=>e.kind==='order');
    const getFile=async hash=>{const r=await fetch(url(hash));if(!r.ok)throw Error('Photo unavailable.');return r.blob()};
    if(source){
      const blob=await getFile(source.photo);
      await setPic('menu',blob,false,true);
      await setPic('top',blob);
    }else{
      // Keep the exact saved pixels so the ingredient suggestions remain stable.
      photos.menu=await readPhoto(await getFile(dish.current.photo),'menu.jpg');
      photos.menu.answers=Object.fromEntries((dish.inspection?.items??dish.declarations??[]).map(i=>[i.label,i.answer]));
      try{if(target())state.unit='g'}catch{ /* show validation in menuStatus */ }
    }
  }
  render();
}
