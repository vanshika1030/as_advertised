import { inspectListing } from './check.mjs';
import { wizard, connectResult, resize, menuPhoto } from './intake.mjs';
import { home, community, types, postcards, movePostcard } from './community.mjs';
import { status } from './claims.mjs';
import { dataUrl, readPhoto } from './images.mjs';

const diner = location.pathname === '/diner';
if(diner)document.querySelector('#demo-link').href='/cheeseburger?role=diner';
const app = document.querySelector('#app');
const dialog = document.querySelector('#editor');
const content = document.querySelector('#editor-content');
const base = '/api/menu';
const verdicts = { pending: 'Needs review', match: 'Match', mismatch: 'Mismatch', unclear: 'Unclear' };
let dishes = [];
let dish;
let ticket;
let filter = 'all';
let busy = false;
let practice=false;
let previewUrl;

let activeEvidence;

const landing=location.pathname==='/', editing=location.pathname==='/check';
const query=new URLSearchParams(location.search);
const feed=query.has('reports');
const notices=typeof BroadcastChannel==='function'?new BroadcastChannel('menu-updates'):null;
if(!landing)document.querySelector(diner?'nav a[href="/diner"]':'nav a[href="/merchant"]').setAttribute('aria-current','page');

function escape(value) {
  const span = document.createElement('span');
  span.textContent = value;
  return span.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function message(value = '') {
  const el = document.querySelector(dialog.open ? '#dialog-message' : '#message');
  el.hidden = !value;
  el.textContent = value;
}

function image(id) { return base + '/image/' + id; }

async function api(input) {
  const response = input ? await fetch(base, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  }) : await fetch(base + (diner||landing ? '/diner' : ''), { cache: 'no-store' });
  const result = await response.json();
  if(response.headers.get('X-Rehearsal')==='1'&&!practice){
    practice=true;
    document.body.classList.add('practice');
    const reset=document.querySelector('#demo-link');
    reset.textContent='New take ↻';
    reset.href='#restart';
    reset.onclick=event=>{
      event.preventDefault();
      if(!busy&&confirm('Start a new take? This restores the four sample dishes and clears temporary orders.')){
        void run(async()=>{await api({action:'restart-take'});location.assign('/')});
      }
    };
    document.querySelector('footer span').textContent='Practice workspace · Sample dishes and ratings';
  }
  if (!response.ok) throw new Error(result.error || 'Could not complete the operation.');
  return result;
}

function upload(label, camera = false) {
  return `<div class="upload">
    <label class="drop">
      <input name="photo" type="file" aria-label="${label}" accept="image/jpeg,image/png,image/webp">
      <img class="preview" alt="Selected photo" hidden>
      <span class="upload-copy"><span class="camera" aria-hidden="true"></span><b>${label}</b>
      <small>Drop here or choose a file · up to 15 MB</small></span>
    </label>
    ${camera ? '<label class="take">Take a photo<input type="file" name="capture" accept="image/*" capture="environment"></label>' : ''}
  </div>`;
}

function empty() {
  return `<section class="empty panel">${postcards(diner?1:4)}<div><h2>${diner?'No dishes here yet':'Start with your first dish'}</h2>
    <p>${diner?'A merchant needs to save a listing first.':'Start with the menu photo. You can check a serving later.'}</p>
    <a href="${diner?'/merchant':'/check'}" class="primary">${diner?'Open merchant view':'Add a dish'} →</a></div></section>`;
}

function matchBadge(row){
  if(!row)return '';
  const sample=practice&&row.exampleRate;
  const percent=sample?Math.round(100*sample.matched/sample.count):row.score.percent;
  const pending=row.photoPending||row.recheck?.due;
  const label=pending?'Photo under review':percent!=null?percent+'% photo match':
    row.current.version>1?'Photo updated':row.servingChecked||row.inspection?'Serving checked':'New listing';
  const tone=pending?'review':percent!=null||row.current.version>1?'match':'fresh';
  return `<span class="match-badge ${tone}">${label}${sample&&!pending?'<span>Demo</span>':''}</span>`;
}
function metric(row) {
  const {score}=row;
  if(practice||score.state==='offline'){
    const sample=practice&&row.exampleRate;
    const copy=row.photoPending||row.recheck?.due?'Waiting for a replacement photo.':
      sample?sample.matched+' of '+sample.count+' sample diners said the photo matched.':
      row.current.version>1?'Earlier reports stay with this dish.':'Waiting for verified diner feedback.';
    return `<div class="match-summary">${matchBadge(row)}<small>${copy}</small></div>`;
  }
  const label = {
    collecting: score.count + ' of ' + score.minBuyers + ' diners needed',
    stale: 'No recent delivery records',
    'low-coverage': 'Too few customers responded',
    published: score.matched + ' of ' + score.count + ' diners said it matched'
  };
  return `<div class="score">
    <span class="ring" style="--progress:${score.percent ?? 0}%"><strong>${score.percent === null ? '—' : score.percent + '%'}</strong></span>
    <div><h3>Diner match rate</h3>
    <p>${label[score.state]}</p>
    <small>All photos · Last ${score.days} days · ${score.coverage}% response coverage</small></div>
  </div>`;
}

function methodology(score) {
  return `<details class="explain"><summary>How the rate works</summary>
    ${practice?'<p>Demo percentages illustrate the share of diners who said the dish matched its photo. Practice reports never change these examples.</p>':''}
    <p>Only a verified receipt can cast a vote. Reporting a mismatch with a receipt counts once. Kitchen decisions, photo scans and reports without receipts have no vote.</p>
    <p>We count each buyer’s latest definite response by delivery date across all photos of this dish over ${score.days} days. Changing the photo keeps that history.</p>
    <p>Showing a rate requires ${score.minBuyers} responding buyers, responses from at least ${score.minCoverage}% of eligible buyers and a delivery within ${score.freshnessDays} days.</p>
    ${score.state !== 'offline' ? '<p>' + score.count + ' of ' + score.eligible + ' distinct buyers gave a definite answer.</p>' : ''}
    ${score.interval ? '<p>95% Wilson interval for respondents · ' + score.interval.join('–') + '%. Buyers who skipped the question may have had different experiences.</p>' : ''}
    </details>`;
}

function dishList() {
  return `<aside class="panel list"><header><h2>${diner ? 'Menu' : 'My menu'}</h2>
    <button data-action="reload" class="square" aria-label="Refresh menu" title="Refresh menu">↻</button></header>
    <div class="menu-items">${dishes.map(row => `
      <button class="menu-item" data-dish="${row.id}" aria-pressed="${row.id === dish.id}">
        ${diner&&row.photoPending?'<span class="held-thumb">In review</span>':`<img src="${image(row.current.photo)}" alt="">`}<span><b>${escape(row.name)}</b>
        <small>${escape(row.restaurant)}</small>
        ${matchBadge(row)}
        ${!diner&&row.orders.some(needsReview)?'<small class="attention">'+row.orders.filter(needsReview).length+' to review</small>':''}</span>
      </button>`).join('')}</div>

  </aside>`;
}

function needsReview(order) {
  return order.verdict === 'pending' || order.evidence.some(item => item.kind === 'report' && (!order.reviewed || item.created > order.reviewed));
}

function concernText(row){
  const {reports,buyers}=row.recheck;
  return reports?reports+(reports===1?' order reported a mismatch.':' orders reported a mismatch.'):
    buyers?'A verified diner raised a concern.':'This photo shows items marked as not served.';
}
function photoRequest(row){
  const reports=row.orders.filter(o=>o.listing===row.current.id).flatMap(o=>o.evidence.filter(e=>e.kind==='report'));
  const allowed=reports.filter(r=>r.reuse);
  open('Replace the menu photo',`<form data-task="correct" data-dish="${row.id}" data-listing="${row.current.id}">
    <div class="serving-request"><div><h3>${escape(row.name)}</h3><small>${escape(row.restaurant)} · ${concernText(row)}</small></div></div>
    ${reports[0]?`<div class="order-pair"><figure><figcaption>Menu at checkout</figcaption><img src="${image(row.current.photo)}" alt="Current listing"></figure><figure><figcaption>What arrived</figcaption><img src="${image(reports[0].photo)}" alt="Diner photo"></figure></div>
    <div class="note">“${escape(reports[0].note)}”${reports[0].missing?.length?'<br><strong>Check these differences</strong> · '+reports[0].missing.map(escape).join(', '):''}</div>`:''}
    <label class="consent"><input type="radio" name="method" value="kitchen" checked>Use a new kitchen photo</label>
    <div id="kitchen-upload">${upload('Photograph the real serving',true)}
      ${practice&&!row.exampleRate?'<button type="button" class="practice-photo" data-example="replacement.png"><img src="/demo/replacement.png" alt="">Try another burger ad →</button>':''}
      <p class="note" role="status" id="photo-verdict" hidden></p></div>
    ${allowed.map(r=>`<label class="reuse-choice"><input type="radio" name="method" value="${r.id}"><img src="${image(r.photo)}" alt="Diner’s serving"><span>Use this diner photo<small>Menu use allowed by diner</small></span></label>`).join('')||'<small>No diner has granted menu use. Upload your own serving photo.</small>'}
    <label class="consent"><input type="checkbox" required name="approve">I approve this photo for the restaurant menu. It shows what we serve.</label>
    <button class="primary">Update menu photo →</button>
    <small>Closing this window leaves the photo request open.</small></form>`);
  updateApproval(content.querySelector('form'));
}
function updateApproval(form){
  const ready=form.elements.method.value!=='kitchen'||form.checkedFile===form.selected&&Boolean(form.selected);
  form.elements.approve.checked=false;
  form.elements.approve.disabled=!ready;
  form.querySelector('.primary').disabled=!ready;
}
async function previewCorrection(form,file){
  form.checkedFile=null;
  updateApproval(form);
  const verdict=form.querySelector('#photo-verdict');
  verdict.hidden=!file;
  if(!file)return;
  verdict.textContent='Checking the proposed photo against the delivery…';
  try{
    const photo=await readPhoto(file);
    try{
      await api({action:'preview-correction',method:'kitchen',dish:form.dataset.dish,listing:form.dataset.listing,
        photo:{data:await dataUrl(await menuPhoto(photo))}});
    }finally{URL.revokeObjectURL(photo.url)}
    if(form.selected!==file)return;
    form.checkedFile=file;
    verdict.textContent='Photo check complete. Confirm that this is what you serve.';
  }catch(error){
    if(form.selected!==file)return;
    verdict.textContent=error.message;
  }
  if(form.elements.method.value==='kitchen'){
    updateApproval(form);
    if(form.isConnected)verdict.scrollIntoView({block:'nearest'});
  }
}
async function correctPhoto(form){
  const choice=form.elements.method.value;
  const payload={action:'correct',dish:form.dataset.dish,listing:form.dataset.listing,
    method:choice==='kitchen'?'kitchen':'diner',approve:form.elements.approve.checked};
  if(choice==='kitchen'){
    const file=form.selected||form.elements.photo.files[0]||form.elements.capture?.files[0];
    if(!file)throw Error('Choose a new photo of the real serving.');
    const pic=await readPhoto(file);
    try{payload.photo={data:await dataUrl(await menuPhoto(pic))}}finally{URL.revokeObjectURL(pic.url)}
  }else payload.report=choice;
  message('Checking the replacement photo…');
  await api(payload);
  dialog.close();await refresh(payload.dish);notices?.postMessage('saved');
  message('Menu updated. Earlier orders keep their original photos and ratings.');
}
function promptForServing(){
  if(diner||!dish||dialog.open)return;
  const row=[dish,...dishes].find(d=>d.recheck.due&&!sessionStorage.getItem('prompt:'+d.current.id));
  if(!row)return;
  sessionStorage.setItem('prompt:'+row.current.id,'shown');
  photoRequest(row);
}
function overview() {
  const { current } = dish;
  const excluded=diner?dish.excluded:dish.declarations.filter(i=>i.answer==='excluded').map(i=>i.label);
  const canReplace = !diner && dish.orders.some(row => row.listing === current.id && row.evidence.some(e => e.kind === 'order'));
  return `${!diner&&dish.recheck.due?`<section class="note review-notice"><div><b>New serving photo required</b>
    <p>${concernText(dish)}</p></div><button class="primary" data-action="correct">Replace menu photo →</button></section>`:''}
  ${diner&&dish.photoPending?'<p class="note">Photo under review · The restaurant has been asked for a new serving photo.</p>':''}
  <section class="panel overview">
    ${diner&&dish.photoPending?`<div class="listing hold"><b>Awaiting a new photo</b><a href="${image(current.photo)}" target="_blank" rel="noopener">View previous listing for an order ↗</a></div>`:
      `<a href="${image(current.photo)}" target="_blank" rel="noopener" class="listing" aria-label="Enlarge menu photo"><img src="${image(current.photo)}" alt="Current menu photo"></a>`}
    <div class="dish-info"><small>${escape(dish.restaurant)}</small><h2>${escape(dish.name)}</h2>
      <p>${escape([dish.size,dish.description].filter(Boolean).join(' · '))}</p>
      ${excluded.length?`<p class="note"><b>Pictured, not included</b> · ${excluded.map(escape).join(', ')}</p>`:''}
      ${diner&&!dish.servingChecked&&!dish.exampleRate&&current.version===1?'<small>Merchant listing · Serving not yet checked</small>':''}
      ${diner&&dish.included?.length?`<p class="includes"><b>Merchant includes</b> · ${dish.included.map(escape).join(', ')}</p>`:''}
      ${diner&&dish.unseen?.length?`<small>Unclear in the serving photos · ${dish.unseen.map(escape).join(', ')}</small>`:''}
      ${diner&&dish.weightSource?`<small>${dish.weightSource==='photos'?'Scale photos checked for one serving. Your order may vary.':'Merchant-stated weight · no scale photos'}</small>`:''}
      ${diner?'':`<div class="check-info"><span class="chip">${dish.inspection?status(dish.inspection):'Menu only'}</span>
      ${dish.inspection?'<button class="text-link" data-action="inspection">View 3 angles</button>':''}
      <a class="text-link" href="/check?dish=${dish.id}">${dish.inspection?'Recheck':'Optional three-view check'} →</a></div>`}
      ${metric(dish)}
      <div class="actions">
      ${diner ? `${dish.score.state !== 'offline' ? '<button data-action="receipt" class="primary">Rate with receipt</button>' : ''}
        <button data-action="report" class="${dish.score.state === 'offline' ? 'primary' : 'secondary'}">Report a mismatch</button>` :
        `<button data-action="order" class="secondary">Compare an order photo</button>
        ${canReplace ? '<button data-action="select-photo" class="secondary">Replace photo</button>' : ''}
        <a class="text-link" href="${image(current.photo)}" download="${current.version > 1 ? 'menu-photo.jpg' : 'menu-photo'}">Download</a>`}
      </div>
    </div>
  </section>
  ${methodology(dish.score)}`;
}

function scanState(row) {
  const { result } = row.evidence.find(item => item.kind === 'order') ?? row.evidence[0];
  if (result.alerts.length) return 'flagged';
  if (result.status !== 'quiet' || !result.detectorAvailable || result.alignment.status === 'unclear') return 'uncertain';
  return 'quiet';
}

function packingLabel(row){
  const r=row.result;
  if(row.state==='pending')return 'Due by '+new Date(row.due).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  if(row.state==='missed')return 'Missed check';
  if(row.state==='skip')return 'No photo requested';
  if(r.gap<0)return (-r.gap)+' g short';
  if(r.missing.length)return 'Review items';
  return r.grams!==null?r.grams+' g displayed':'Photo recorded';
}
function packingPanel(){
  const p=dish.packing;
  const local=p.source==='local';
  return `<section class="panel pack-panel"><header><div><h2>Spot checks</h2>
    <small>${local?'Local pilot · order IDs entered here':'Connected · platform orders'}</small></div>
    ${local?'<button class="primary" data-action="pack">Pack an order →</button>':'<button class="secondary" data-action="reload">Refresh orders</button>'}</header>
    <p>We check the first order, then ask for a packing photo on about ${p.policy.percent} in every 100 orders.</p>
    <small>If three verified buyers flag this dish within 30 days, we check about 40 in 100 orders.</small>
    ${dish.recheck.recent?`<p><b>Last 30 days · ${dish.recheck.recent} ${dish.recheck.recent===1?'report':'reports'}</b> · ${dish.recheck.flagged} with visual differences · ${dish.recheck.verified} verified receipts</p>`:''}
    ${dish.recheck.recent>=3?`<a class="text-link" href="/check?dish=${dish.id}">Repeated complaints · Check three views →</a>`:''}
    ${p.policy.recheck?`<a class="text-link" href="/check?dish=${dish.id}">Repeated concerns · recheck this dish →</a>`:''}
    ${p.total?`<small>${p.sampled} selected out of ${p.total} orders · ${p.flagged} flagged or missed</small>`:''}
    ${[...p.pending,...p.history].map(row=>`<button class="pack-line ${row.state}" data-pack-id="${row.id}"><b>Order ${escape(row.code)}</b>
      <span>${packingLabel(row)} · ${row.state==='pending'?'Add photo':'Details'} →</span></button>`).join('')}
    </section>`;
}
function packDialog(row){
  if(row.state==='skip'){
    open('No photo needed',`<p>Order ${escape(row.code)} wasn’t selected. Pack as usual.</p><button class="primary" data-action="close">Done</button>`);
    return;
  }
  if(row.state==='pending'){
    open('One packing photo',`<form data-task="proof" data-id="${row.id}"><p>Order ${escape(row.code)} · ${packingLabel(row)}</p>
      <b>${row.grams?'Zero the empty box on the scale. Fill it, then show the meal and the whole display in grams in one shot.':'Show the whole serving and all sides together before sealing.'}</b>
      ${upload('Packed serving',true)}
      <small>The first readable check is saved. It cannot raise the diner match rate.</small>
      <button class="primary">Check this order →</button></form>`);
    return;
  }
  const r=row.result;
  open(packingLabel(row),`<p>Order ${escape(row.code)} · ${escape(row.reason)}</p>
    ${!r?'<p>No packing photo arrived within 15 minutes.</p>':`
    <div class="pair"><figure><figcaption>Ordered</figcaption><img src="${image(dish.versions.find(v=>v.id===row.listing).photo)}" alt="Menu"></figure>
    <figure><figcaption>Packed</figcaption><img src="${image(row.photo)}" alt="Packing evidence"></figure></div>
    ${r.grams!==null?`<p>${r.grams} g displayed · ${r.expected} g listed</p><small>A single photo cannot confirm the empty box was zeroed.</small>`:''}
    ${r.missing.length?`<p class="note">Not spotted · ${r.missing.map(escape).join(', ')}. Check for hidden or missing items.</p>`:''}
    ${r.gap<0?'<p class="note">Top up the serving and weigh it again before dispatch. The first reading stays on record.</p>':''}`}
    <button class="primary" data-action="close">Done</button>`);
}
async function pack(form){
  const row=await api({action:'pack',code:form.elements.code.value,dish:dish.id,listing:dish.current.id});
  dialog.close();await refresh();
  packDialog(row);
}
async function proof(form){
  const file=form.selected||form.elements.photo.files[0]||form.elements.capture?.files[0];
  if(!file)throw Error('Choose a photo first.');
  const pic=await readPhoto(file);
  const id=form.dataset.id;
  try{
    message('Checking the packing photo locally…');
    const result=await api({action:'packing-photo',id,photo:{data:await dataUrl(await resize(pic))}});
    dialog.close();await refresh();
    const row=dish.packing.history.find(r=>r.id===id);
    if(row)packDialog(row);else message('Check saved · '+packingLabel({state:result.state,result}));
  }finally{URL.revokeObjectURL(pic.url)}
}

function scanPanel() {
  const scans = dish.orders.filter(row => row.listing === dish.current.id && row.evidence.some(e => e.kind === 'order'));
  if (!scans.length) return '';
  const categories = { flagged: 'Flagged', uncertain: 'Inconclusive', quiet: 'No flags' };
  const frequency = new Map();
  for (const row of scans) {
    const alerts = row.evidence.find(item => item.kind === 'order').result.alerts;
    const labels = new Set(alerts.filter(item => ['bowl','ingredient','count'].includes(item.kind)).map(item => item.label));
    for (const label of labels) frequency.set(label, 1 + (frequency.get(label) ?? 0));
  }
  const recurring = [...frequency].filter(([,count]) => count >= 2).sort((a,b) => b[1]-a[1])[0];
  return `<section class="panel scans"><header><h2>Photo checks</h2><small>Current photo · Private</small></header>
    <div>${Object.entries(categories).map(([state, label]) =>
      `<button class="${state}" data-scan="${state}" aria-pressed="${filter === state}"><strong>${scans.filter(row => scanState(row) === state).length}</strong>${label}</button>`).join('')}</div>
    ${recurring ? `<p class="note">${escape(recurring[0])} flagged in ${recurring[1]} of ${scans.length} kitchen photos. Check the listing for an extra item. <button class="text-link" data-action="select-photo">Choose a real photo</button></p>` : ''}
    </section>`;
}

function orderHistory() {
  const rows = dish.orders.filter(row => filter === 'all' || (filter === 'review' && needsReview(row)) ||
    (filter === 'reports' && row.evidence.some(item => item.kind === 'report')) || row.verdict === filter ||
    (row.listing === dish.current.id && row.evidence.some(e => e.kind === 'order') && scanState(row) === filter));
  return `<section class="panel history"><header><h2>Order history</h2>
    <select aria-label="Filter orders" id="filter">${Object.entries({ all: 'All orders', review: 'Needs review', reports: 'Diner reports', flagged: 'Flagged · current', uncertain: 'Inconclusive · current', quiet: 'No flags · current', mismatch: 'Kitchen · Mismatch', match: 'Kitchen · Match', unclear: 'Kitchen · Unclear' })
      .map(([key,title]) => `<option value="${key}" ${key === filter ? 'selected' : ''}>${title}</option>`).join('')}</select></header>
    ${rows.map(row => {
      const report = row.evidence.find(item => item.kind === 'report');
      const version = dish.versions.find(item => item.id === row.listing);
      const status = { flagged: 'Flagged', uncertain: 'Inconclusive', quiet: 'No flags' }[scanState(row)];
      return `<button class="history-row" data-ticket="${row.id}">
        <img alt="" src="${image(row.evidence[0].photo)}"><span><b>Order ${escape(row.code)}</b>
        <small>${new Date(row.evidence[0].created).toLocaleDateString()} · Photo v${version.version}${report ? ' · Diner report' : ''} · ${status}</small></span>
        <strong class="tag ${row.verdict}">${needsReview(row) ? 'Needs review' : 'Kitchen · ' + verdicts[row.verdict]}</strong><span aria-hidden="true">›</span>
      </button>`;
    }).join('') || '<p class="empty-history">' + (dish.orders.length ? 'No orders in this view.' : 'Add a photo from a real order to compare it with the listing.') + '</p>'}
    </section>`;
}

async function refresh(id = dish?.id) {
  if(landing){app.innerHTML=home();await api();return}
  dishes=await api();
  if(editing) return wizard(app,api,dishes,practice);
  dish=dishes.find(row=>row.id===id)??dishes[0];
  render();
  if(feed)await community(document.querySelector('#feed'),escape,!diner,dishes,open,matchBadge);
  promptForServing();
}

function render(){
  const path=diner?'/diner':'/merchant';
  app.innerHTML=`<header class="heading"><h1>${diner?'Diner':'Merchant'} <em>${diner?'corner':'desk'}</em></h1>
    ${diner?(feed&&dish?'<a class="primary" href="/diner">Report a mismatch →</a>':''):'<a class="primary" href="/check">＋ Add a dish</a>'}</header>
    <div class="subnav"><a href="${path}" class="${feed?'':'active'}">${diner?'Explore':'My menu'}</a>
    <a href="${path}?reports" class="${feed?'active':''}">${diner?'Community feed':'Diner reports'}</a></div>
    ${feed?'<div id="feed"></div>':dish?`<div class="layout">${dishList()}<div class="details">${overview()}${diner?'':packingPanel()+scanPanel()+orderHistory()}</div></div>`:empty()}`;
}

function open(title, html) {
  closePreview();
  document.querySelector('#dialog-title').textContent = title;
  content.innerHTML = html;
  document.querySelector('#dialog-message').hidden = true;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}

function intake(report, code = '') {
  open(report ? 'Report a mismatch' : 'Add order photo', `
    <p class="context">${escape(dish.name)} · ${escape(dish.restaurant)}</p>
    <form data-task="${report ? 'report' : 'order'}">
    ${report ? '<small>Your photo and note go to the merchant. They’ll be asked to replace the listing photo.</small>' : ''}
    ${upload(report ? 'Upload what arrived' : 'Upload the real serving', true)}
    ${practice&&report&&!dish.exampleRate?'<button type="button" class="practice-photo" data-example="meal.png"><img src="/demo/meal.png" alt="">Load delivery photo &amp; report →</button>':''}
    <label>Order ID<input name="code" maxlength="70" required value="${escape(code)}" ${code ? 'readonly' : ''}></label>
    ${report?`<label>Issue<select name="category">${types}</select></label>`:''}
    <label>${report ? 'What was different?' : 'Order options or substitutions <small>Optional</small>'}
      <textarea name="note" rows="2" maxlength="500" ${report ? 'required' : ''}></textarea></label>
    ${report?`<label class="consent"><input type="checkbox" name="share">Share the comparison, note and merchant reply in this device’s diner feed. Leave out personal details.</label>`:''}
    ${report?`<label class="consent"><input type="checkbox" name="reuse">Allow the restaurant to use my food photo on this dish’s menu. My note stays separate.</label>`:''}
    ${report&&dish.score.state!=='offline'?'<label>Receipt code · optional<input type="password" autocomplete="off" name="receipt" minlength="43" maxlength="43"></label><small>Adding a receipt also casts your one mismatch vote for this dish.</small>':''}
    <button class="primary">${report ? 'Submit report' : 'Compare with menu'}</button>
    </form>`);
}

function compareView(row, evidence) {
  const listing = dish.versions.find(item => item.id === row.listing);
  const result = evidence.result;
  const specific = result.alerts.some(item => item.kind === 'bowl' || item.kind === 'ingredient');
  const marks = result.alerts.map((item,index) => item.boxes.slice(0,12).map(box =>
    `<i data-mark="${index}" class="mark ${item.kind}" ${specific && ['region','color','count'].includes(item.kind) ? 'hidden' : ''}
      style="left:${box.x * 100}%;top:${box.y * 100}%;width:${box.width * 100}%;height:${box.height * 100}%"></i>`).join('')).join('');
  return `<div class="pair"><figure><figcaption>Menu · v${listing.version}</figcaption>
    <div class="frame"><img src="${image(listing.photo)}" alt="Menu">${marks}</div></figure>
    <figure><figcaption>${evidence.kind === 'report' ? 'What arrived' : 'Real serving'}</figcaption>
    <div class="frame"><img src="${image(evidence.photo)}" alt="Order"></div></figure></div>
    ${evidence.note ? '<p class="note">' + escape(evidence.note) + '</p>' : ''}
    ${evidence.kind==='report'?`<p><b>${evidence.verified?'Verified purchase':'Order unverified'}</b> · ${evidence.missing?.length?'Not spotted in the serving: '+evidence.missing.map(escape).join(', '):evidence.missing?'No clear missing items':'Photo check unavailable'}</p>`:''}
    <section class="findings"><h3>${result.alerts.length ? 'Possible differences' : result.status === 'quiet' && result.detectorAvailable ? 'No differences flagged' : 'Inconclusive photo check'}</h3>
    ${result.alerts.map((item,index) => `<button data-focus="${index}" aria-pressed="false">${escape(item.label)}</button>`).join('')}
    <p id="detail">Compare the sides, portions and any customisations before deciding.</p>
    ${result.alignment.status === 'unclear' && result.alerts.length ? '<small>Whole-photo alignment was inconclusive.</small>' : ''}
    ${!result.detectorAvailable ? '<small>Object detection unavailable. Check counts manually.</small>' : ''}</section>`;
}

function review(row, evidenceId) {
  ticket = row;
  const merchant = row.evidence.find(item => item.kind === 'order');
  activeEvidence = row.evidence.find(item => item.id === evidenceId) ?? row.evidence[0];
  open('Order ' + row.code, `<p class="context">${escape(dish.name)} · ${verdicts[row.verdict]}</p>
    ${dish.description ? '<p class="note">Included · ' + escape(dish.description) + '</p>' : ''}
    ${row.evidence.length > 1 ? '<div class="tabs">' + row.evidence.map(item =>
      `<button data-evidence="${item.id}" aria-pressed="${item === activeEvidence}">${item.kind === 'report' ? 'Diner report' : 'Merchant photo'}</button>`).join('') + '</div>' : ''}
    ${compareView(row, activeEvidence)}
    ${!merchant ? '<p class="note">Compare the report with your own packing photo.</p><button class="primary" data-action="attach">Add merchant photo</button>' :
      `<form data-task="review">
        <small>Kitchen notes only · Your decision cannot change the diner rate.</small>
        <div class="actions"><button class="primary" value="match">Looks right</button>
        <button class="secondary" value="mismatch">Mismatch</button>
        <button class="text-link" value="unclear">Mark unclear</button></div></form>`}
    ${!merchant ? '<button class="text-link" data-action="unclear">Mark unclear</button>' : ''}
    ${merchant && row.listing === dish.current.id ? '<button class="secondary replace" data-action="replace">Use real serving as menu photo</button>' : ''}`);
}

function selectPhoto() {
  const eligible = dish.orders.filter(order => order.listing === dish.current.id && order.evidence.some(e => e.kind === 'order'));
  open('Choose an order photo', eligible.map(row => {
    const source = row.evidence.find(item => item.kind === 'order');
    return `<button data-source="${row.id}" class="history-row"><img src="${image(source.photo)}" alt="">
      <span><b>Order ${escape(row.code)}</b><small>${escape(source.note || verdicts[row.verdict])}</small></span><span>›</span></button>`;
  }).join(''));
}

function editPhoto(row) {
  location.assign('/check?dish='+dish.id+'&order='+row.id);
}

function closePreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;

}

function selectUpload(form, file) {
  if(form.dataset.task==='correct')form.elements.approve.checked=false;
  closePreview();
  form.selected = file;
  const example=form.querySelector('.practice-photo');
  if(example)example.hidden=Boolean(file);
  if(form.dataset.task==='correct')void previewCorrection(form,file);
  const preview = form.querySelector('.preview');
  preview.hidden = !file;
  if (file) {
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
  } else preview.removeAttribute('src');
  form.querySelector('.upload-copy b').textContent = file ? 'Change photo' : 'Choose a photo';
  form.querySelector('.upload-copy small').textContent = file ? file.name : 'Up to 15 MB';
}

async function compare(form, action) {
  const file = form.selected || form.elements.photo.files[0] || form.elements.capture?.files[0];
  if (!file) throw new Error('Choose a photo to continue.');
  const real = await readPhoto(file);
  let listing;
  try {
    const fields = form.elements;
    const photo = {name:'order.jpg',data:await dataUrl(action==='report'?await menuPhoto(real):await resize(real))};
    const code = fields.code.value;
    const target = await api({ action: 'lookup', code, dish: dish.id });
    if(action==='report'&&target.reported)throw Error('This order already has a report. It can only be counted once.');
    message('Comparing the menu and the real serving…');
    const response = await fetch(image(target.photo));
    if (!response.ok) throw new Error('Could not open the saved menu photo.');
    listing = await readPhoto(await response.blob(), 'Listing');
    const result = await inspectListing(real, listing);
    const saved = await api({ action, dish: dish.id, listing: target.id, code, note: fields.note.value, result, photo, category:fields.category?.value,share:fields.share?.checked,
      reuse:fields.reuse?.checked,receipt:fields.receipt?.value.trim() });
    dialog.close();
    filter = 'all';
    await refresh();
    if (action === 'report') {
      notices?.postMessage('report');
      message(fields.share.checked?'Report shared. Open Community feed to see the comparison.':'Report sent privately to this local merchant workspace.');
      if(saved.flags?.length){
        open('Report sent',`<div class="order-pair"><figure><figcaption>Menu at checkout</figcaption><img src="${image(target.photo)}" alt="Menu photo"></figure><figure><figcaption>What arrived</figcaption><img src="${await dataUrl(real.blob)}" alt="Delivery photo"></figure></div>
          <h3>Possible differences</h3>${saved.flags.map(flag=>`<p class="check-result"><strong>${escape(flag.label)}</strong> · ${escape(flag.detail)}</p>`).join('')}
          <p class="note">The restaurant has been asked for a new photo. Only verified receipts affect the match rate.</p>
          ${practice?`<a class="primary" href="/merchant?dish=${dish.id}">View merchant inbox →</a>`:''}`);
      }
    } else review(dish.orders.find(row => row.id === saved.ticket));
  } finally {
    URL.revokeObjectURL(real.url);
    if (listing) URL.revokeObjectURL(listing.url);
  }
}

async function kitchenNote(verdict) {
  await api({ action: 'review', dish: dish.id, ticket: ticket.id, revision: ticket.revision, verdict });
  dialog.close();
  await refresh();
  message('Kitchen decision saved. Photo flags and diner ratings are unchanged.');
}

function enterReceipt() {
  open('Rate your delivery', `<form data-task="receipt">
    <label>Private receipt code<input name="receipt" autocomplete="off" required maxlength="43" minlength="43" spellcheck="false"></label>
    <small>Use the code from your delivery provider within seven days. Your order ID alone cannot unlock a rating.</small>
    <button class="primary">See the photo I ordered from</button>
  </form>`);
}

let rating;
async function showReceipt(receipt) {
  const target = await api({ action: 'receipt', receipt });
  await refresh(target.dish);
  if (dish?.id !== target.dish) throw new Error('This dish is unavailable.');
  rating = { receipt, dish: target.dish, listing: target.listing };
  open('Did your order match?', `<p class="context">${escape(dish.name)} · ${escape(dish.restaurant)}</p>
    <figure class="receipt-photo"><figcaption>Menu photo when you ordered</figcaption>
    <img src="${image(target.photo)}" alt="Menu photo at checkout"></figure>
    <form data-task="feedback"><small>Optional · allow for your own customisations</small>
    <label class="consent"><input type="checkbox" name="missing">An item was missing</label>
    <label class="consent"><input type="checkbox" name="small">The portion felt smaller than advertised</label>
    <small>Overall, did it look like the menu photo? One response per receipt.</small>
    <div class="actions"><button class="primary" value="match">Yes, it matched</button>
    <button class="secondary" value="mismatch">No, it differed</button>
    <button class="text-link" value="unsure">I’m unsure</button></div></form>`);
}

async function feedback(answer,form) {
  await api({ action: 'feedback', ...rating, answer,missing:form.elements.missing.checked,small:form.elements.small.checked });
  notices?.postMessage('report');
  rating = null;
  dialog.close();
  await refresh();
  message(answer === 'unsure' ? 'Thanks. Unsure answers stay out of the rate.' : 'Thanks. Your response is saved. The merchant cannot edit it.');
}

async function respond(form){
  await api({action:'respond',report:form.dataset.report,reply:form.elements.reply.value,resolved:form.elements.resolved.checked});
  dialog.close();await refresh();message('Response saved.');
}

async function run(task) {
  if (busy) return;
  busy = true;
  message();
  const lock = dialog.open ? dialog : app;
  lock.setAttribute('aria-busy','true');
  const controls = [...lock.querySelectorAll('button,input,textarea,select')].filter(control => !control.disabled);
  controls.forEach(control => { control.disabled = true; });
  try { await task(); }
  catch (error) { message(error.message); }
  finally {
    controls.forEach(control => { control.disabled = false; });
    lock.removeAttribute('aria-busy');
    busy = false;
  }
}

document.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  const action = form.dataset.task;
  if (action === 'review') return void run(() => kitchenNote(event.submitter.value));
  if (action === 'receipt') return void run(() => showReceipt(form.elements.receipt.value.trim()));
  if (action === 'feedback') return void run(() => feedback(event.submitter.value,form));
  if (action === 'pack') return void run(() => pack(form));
  if (action === 'proof') return void run(() => proof(form));
  if (action === 'respond') return void run(()=>respond(form));
  if (action === 'correct') return void run(()=>correctPhoto(form));
  void run(() => compare(form, action));
});

document.addEventListener('change', event => {
  const target = event.target;
  if(target.name==='method'&&target.form?.dataset.task==='correct'){
    target.form.querySelector('#kitchen-upload').hidden=target.value!=='kitchen';
    updateApproval(target.form);
  }
  if(target.type==='file'&&target.form?.dataset.task==='correct')target.form.elements.approve.checked=false;
  if (!editing && target.type === 'file' && target.files.length) selectUpload(target.form, target.files[0]);
  if (target.id === 'filter') { filter = target.value; render(); }
});

for (const name of ['drop','dragover']) document.addEventListener(name, event => {
  const area = event.target.closest('.drop');
  if (!area) return;
  event.preventDefault();
  if (name === 'drop' && !busy && event.dataTransfer.files.length) selectUpload(area.closest('form'), event.dataTransfer.files[0]);
});

document.addEventListener('click', async event => {
  const control = event.target.closest('button');
  if (!control || busy) return;
  const data = control.dataset;
  if(practice&&data.example){
    const form=control.form;
    const delivery=data.example==='meal.png';
    control.disabled=true;
    try{
      const res=await fetch(delivery?'/demo/meal.png':'/demo/replacement.png');
      if(!res.ok)throw Error('Choose a photo from your files.');
      const file=new File([await res.blob()],data.example,{type:'image/png'});
      if(!form.isConnected)return;
      if(delivery){
        form.elements.code.value||='1042';
        form.elements.note.value||='No fries or onion rings. I got a soft drink instead of the milkshake.';
      }
      selectUpload(form,file);
    }catch(error){message(error.message)}
    finally{control.disabled=false}
    return;
  }
  if(data.packId){
    const row=[...dish.packing.pending,...dish.packing.history].find(r=>r.id===data.packId);
    if(row)packDialog(row);
    return;
  }
  if(data.move) return movePostcard(control.closest('.postcards'),Number(data.move));
  if (data.dish) {
    dish = dishes.find(item => item.id === data.dish);
    filter = 'all';
    message();
    render();
  }
  if (data.scan) {
    filter = filter === data.scan ? 'all' : data.scan;
    render();
    app.querySelector('[data-scan="' + data.scan + '"]').focus();
  }
  if (data.ticket) review(dish.orders.find(row => row.id === data.ticket));
  if (data.evidence) review(ticket, data.evidence);
  if (data.source) void run(() => editPhoto(dish.orders.find(row => row.id === data.source)));
  if (data.focus !== undefined) {
    const selected = Number(data.focus);
    const item = activeEvidence.result.alerts[selected];
    const reset = control.getAttribute('aria-pressed') === 'true';
    const specific = activeEvidence.result.alerts.some(alert => ['bowl','ingredient'].includes(alert.kind));
    for (const mark of content.querySelectorAll('[data-mark]')) {
      mark.hidden = reset ? specific && !mark.matches('.bowl,.ingredient') : Number(mark.dataset.mark) !== selected;
    }
    for (const button of content.querySelectorAll('[data-focus]')) button.setAttribute('aria-pressed', String(!reset && button === control));
    document.querySelector('#detail').textContent = reset ? 'Select a finding to inspect it.' :
      item.detail.replace(/reference|original/g, 'order photo').replace(/draft/g, 'menu photo');
  }
  switch (data.action) {
    case 'correct':photoRequest(dish);break;
    case 'pack':open('Pack an order',`<form data-task="pack"><p>${escape(dish.name)} · ${escape(dish.restaurant)}</p>
      <label>Order ID<input name="code" required maxlength="70" autocomplete="off"></label>
      <small>Enter each order once. A selected order needs one photo in 15 minutes.</small><button class="primary">Check order →</button></form>`);break;
    case 'inspection':
      open(dish.name,'<div id="past"></div>');
      connectResult(content.querySelector('#past'),dish.inspection,image(dish.current.photo));break;
    case 'reload': void run(() => refresh()); break;
    case 'close': dialog.close(); break;
    case 'receipt': enterReceipt(); break;
    case 'report': intake(true); break;
    case 'order': intake(false); break;
    case 'attach': intake(false, ticket.code); break;
    case 'unclear': void run(() => kitchenNote('unclear')); break;
    case 'select-photo': selectPhoto(); break;
    case 'replace': void run(() => editPhoto(ticket)); break;
  }
});

dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
dialog.addEventListener('close', () => {
  if (!dialog.open) { rating = null; closePreview(); content.replaceChildren(); }
});
function syncWorkspace(){
  if (!busy && !dialog.open && !editing && !landing) void run(() => refresh());
}
window.addEventListener('focus',syncWorkspace);
if(notices)notices.onmessage=syncWorkspace;
async function start() {
  const receipt = diner && new URLSearchParams(location.hash.slice(1)).get('receipt');
  if (receipt) history.replaceState(null, '', '/diner');
  await refresh(query.get('dish'));
  if(query.has('saved')&&!editing&&!diner&&!landing&&dish){
    notices?.postMessage('saved');
    message(dish.inspection?'Serving check saved. You can view all three angles.':'Dish added. The first mismatch report will request a new serving photo.');
    history.replaceState(null,'','/merchant?dish='+dish.id)
  }
  if (receipt) await showReceipt(receipt);
}
void run(start);
