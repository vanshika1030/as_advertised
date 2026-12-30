import { METHOD_VERSION, TRACKED_CLASSES, compareCounts, compareDetections, scoreCases } from './audit.mjs';
import { canvas, dataUrl, download, objectAudit, pixelAudit, readPhoto, replacement, toVisionJpeg } from './images.mjs';
import { resize } from './intake.mjs';

const $ = id => document.getElementById(id);
const emptyCount = () => ({ label: '', reference: '', draft: '' });
const state = { reference: null, draft: null, rows: [emptyCount()], result: null, vision: null, busy: false,
  id: crypto.randomUUID(), cases: readCases(), previousDraft: null, corrected: false, polygon: [], background: null, cursor: [0.5, 0.5] };
const lockIds = ['reference-file', 'draft-file', 'import-evidence', 'seller-note', 'editor-model',
  'editor-prompt', 'run-audit', 'run-vision', 'open-fix', 'restore-draft', 'save-fix', 'download-evidence', 'log-case'];

function create(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function readCases() {
  try { const data = JSON.parse(localStorage.getItem('as-advertised-cases-v1') || '[]'); return Array.isArray(data) ? data : []; }
  catch { return []; }
}

function say(message = '', error = false) {
  $('message').textContent = message;
  $('message').dataset.error = error;
}

function pairReady() { return Boolean(state.reference && state.draft); }

function setBusy(busy) {
  state.busy = busy;
  lockIds.forEach(id => { $(id).disabled = busy; });
  if (busy) return;
  $('run-audit').disabled = !pairReady();
  $('run-vision').disabled = !pairReady() || !state.vision?.available;
  $('open-fix').disabled = !state.reference;
  $('download-evidence').disabled = !pairReady();
  $('log-case').disabled = !state.result || !$('human-verdict').value;
  $('restore-draft').hidden = !state.previousDraft;
  $('save-fix').hidden = !state.corrected;
}

function release(photo) { if (photo) URL.revokeObjectURL(photo.url); }

function clearReview() {
  state.id = crypto.randomUUID();
  state.result = null;
  state.rows = [emptyCount()];
  $('human-verdict').value = '';
  $('human-note').value = '';
  renderCounts();
}

function setProvenance(model = '', prompt = '') {
  $('editor-model').value = model;
  $('editor-prompt').value = prompt;
}

async function installFile(input, side) {
  const file = input.files[0];
  if (!file || state.busy) return;
  input.value = '';
  setBusy(true);
  try {
    const picture = await readPhoto(file);
    if (state[side]?.demo) {
      for (const other of ['reference', 'draft']) {
        if (state[other]?.demo) { release(state[other]); state[other] = null; }
      }
      $('seller-note').value = '';
    }
    release(state[side]);
    release(state.previousDraft?.photo);
    state.previousDraft = null;
    state.corrected = false;
    state[side] = picture;
    setProvenance();
    clearReview();
    say(pairReady() ? 'Both images are ready. Run the comparison to check them.' : 'Choose the other image to begin.');
  } catch (error) { say(error.message, true); }
  finally { render(); setBusy(false); }
}

async function catalogItems(picture) {
  const photo={data:await dataUrl(await resize(picture))};
  const response=await fetch('/api/menu',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'ingredients',photo})});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'Cannot read ingredients.');
  return data.items;
}

async function compare() {
  if (!pairReady()) return;
  const result = { at: new Date().toISOString(), pixels: pixelAudit(state.reference, state.draft), detector: null,
    detectorError: '', visionRuns: [], visionError: '' };
  state.result = result;
  say('Checking ingredients, sides and image regions locally…');
  render();
  const items=Promise.all([state.reference,state.draft].map(catalogItems)).then(([original,ad])=>{
    result.items=ad.filter(i=>!original.some(o=>o.label===i.label&&(!i.count||o.count>=i.count)));
  }).catch(error=>{result.itemError=error.message});
  try { result.detector = await objectAudit(state.reference, state.draft); }
  catch (error) { result.detectorError = error.message; }
  await items;
  say(result.detector ? 'Comparison complete. Review the evidence and record your judgment.' : 'Image comparison complete. Object detection was unavailable.');
  render();
}

async function runComparison() {
  if (state.busy || !pairReady()) return;
  setBusy(true);
  try { await compare(); }
  catch (error) { state.result = null; say(error.message, true); render(); }
  finally { setBusy(false); }
}

async function enableLocalVision() {
  try { state.vision = await (await fetch('/api/vision/status')).json(); }
  catch { state.vision = { available: false, message: 'Local vision is unavailable.' }; }
  $('vision-caption').textContent = state.vision.available ? `${state.vision.name} · data stays local` : state.vision.message;
  setBusy(state.busy);
}

async function repeatVision() {
  if (!pairReady() || state.busy || !state.vision?.available) return;
  setBusy(true);
  try {
    if (!state.result) await compare();
    state.result.visionRuns = [];
    state.result.visionError = '';
    const payload = { reference: toVisionJpeg(state.reference), draft: toVisionJpeg(state.draft), note: $('seller-note').value };
    for (const seed of [1, 2, 3]) {
      say(`Running local vision pass ${seed} of 3…`);
      const res = await fetch('/api/vision/review', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, seed }) });
      const value = await res.json();
      if (!res.ok) throw new Error(value.error);
      state.result.visionRuns.push({ ...value, seed });
      render();
    }
    say('Three local vision passes completed. Check the individual observations for disagreements.');
  } catch (error) {
    if (state.result) state.result.visionError = error.message;
    say(error.message || 'Local vision failed.', true);
  } finally { render(); setBusy(false); }
}

function visionVerdict() {
  const runs = state.result?.visionRuns ?? [];
  if (!runs.length) return 'unavailable';
  if (runs.some(run => run.observations.some(item => item.status === 'changed'))) return 'flagged';
  if (runs.length < 3 || runs.some(run => run.observations.some(item => item.status === 'unclear'))) return 'unclear';
  return 'quiet';
}

function combinedVerdict() {
  const result = state.result;
  if (!result) return 'unavailable';
  const objects = result.detector && compareDetections(result.detector.reference, result.detector.draft);
  if (result.items?.length || result.pixels.status === 'flagged' || objects?.length || visionVerdict() === 'flagged') return 'flagged';
  if (result.itemError) return 'unclear';
  if (result.pixels.status === 'unclear' || !objects || visionVerdict() === 'unclear') return 'unclear';
  return 'quiet';
}

function boxStyle(element, box) {
  const x = Math.min(1, Math.max(0, box.x));
  const y = Math.min(1, Math.max(0, box.y));
  element.style.left = `${100 * x}%`; element.style.top = `${100 * y}%`;
  element.style.width = `${100 * Math.min(box.width, 1 - x)}%`;
  element.style.height = `${100 * Math.min(box.height, 1 - y)}%`;
}

function renderPhoto(side) {
  const photo = state[side];
  const holder = $(`${side}-photo`);
  if (!photo) {
    holder.replaceChildren(create('p', '', side === 'reference' ? 'Choose an original photo.' : 'Choose the edited image.'));
    $(`${side}-meta`).textContent = '';
    return;
  }
  const markup = create('div', 'image-wrap');
  markup.style.width = `${Math.min(100, 100 * photo.width / photo.height / 1.5)}%`;
  markup.style.aspectRatio = `${photo.width} / ${photo.height}`;
  const img = create('img');
  img.src = photo.url;
  img.alt = side === 'reference' ? 'Reference meal photograph' : 'Draft promotional image';
  markup.append(img);
  if ($('show-overlays').checked) {
    if(side==='draft')state.result?.items?.forEach(item=>item.boxes.forEach(box=>{
      const marker=create('span','overlay object');
      marker.setAttribute('aria-hidden','true');
      marker.style.borderColor=item.spots?'#a0ff98':'#ffcf52';
      boxStyle(marker,box);markup.append(marker);
    }));
    state.result?.pixels.regions.forEach((region, i) => {
      const marker = create('span', 'overlay');
      marker.setAttribute('aria-hidden', 'true');
      marker.append(create('b', '', String(i + 1)));
      boxStyle(marker, region[side]); markup.append(marker);
    });
    const detector = state.result?.detector;
    if (detector) {
      const differences = new Set(compareDetections(detector.reference, detector.draft).map(item => item.label));
      detector[side].filter(item => differences.has(item.class)).forEach(item => {
        const marker = create('span', 'overlay object');
        marker.setAttribute('aria-hidden', 'true');
        marker.append(create('b', '', item.class));
        boxStyle(marker, item.box); markup.append(marker);
      });
    }
  }
  holder.replaceChildren(markup);
  $(`${side}-meta`).textContent = `${photo.name} · ${photo.width} × ${photo.height}`;
}

function renderFindings() {
  const list = $('finding-list'), methods = $('method-list');
  list.replaceChildren(); methods.replaceChildren();
  function finding(source, title, description) {
    const el = create('div', 'finding');
    el.append(create('span', 'finding-meta', source), create('h3', '', title), create('p', '', description));
    list.append(el);
  }
  function method(title, detail) {
    const row = create('div', 'method-row');
    row.append(create('strong', '', title), create('p', '', detail)); methods.append(row);
  }
  const verdict = combinedVerdict();
  const manual = compareCounts(state.rows).filter(item => item.status === 'changed');
  const title = manual.length ? 'Count discrepancy' : verdict === 'flagged' || verdict === 'unclear' ? 'Review needed' :
    verdict === 'quiet' ? 'No automated flags' : pairReady() ? 'Ready to compare' : 'Waiting for photos';
  const description = manual.length ? 'Your recorded counts differ. Check which depiction matches the offer.' :
    verdict === 'flagged' ? 'An automated check found evidence to inspect.' : verdict === 'unclear' ? 'One or more checks could not verify this image pair.' :
      verdict === 'quiet' ? 'Confirm the offer yourself before using the draft.' : 'Compare a reference photo with its draft.';
  $('verdict-title').textContent = title;
  $('verdict-detail').textContent = description;
  $('verdict').dataset.tone = (manual.length || verdict === 'flagged' || verdict === 'unclear') ? 'warning' : 'neutral';
  $('verdict').querySelector('.verdict-icon').textContent = (manual.length || verdict === 'flagged' || verdict === 'unclear') ? '!' : '○';
  manual.forEach(item => finding('Reviewer count', item.label, `Reference ${item.reference} · Draft ${item.draft}`));
  if (!state.result) return;

  const { pixels, detector, detectorError, visionRuns, visionError } = state.result;
  if(state.result.itemError)finding('Food check','Unavailable',state.result.itemError);
  state.result.items?.forEach(item=>finding('Food check',item.label,'Suggested in the ad but not matched in the original. Check the images before labelling.'));
  if (pixels.status === 'flagged') {
    finding('Image comparison', `${pixels.regionCount} highlighted ${pixels.regionCount === 1 ? 'region' : 'regions'}`, 'Inspect the orange boxes. Lighting, styling, and background changes can also trigger this check.');
  }
  if (pixels.status === 'unclear') finding('Image comparison', 'Alignment uncertain', pixels.reason);
  if (detector) compareDetections(detector.reference, detector.draft).forEach(item =>
    finding('Object detector', `${item.label} detections differ`, `Reference ${item.reference} · Draft ${item.draft}. Confirm the visible objects in the photos.`));

  const visionItems = new Map();
  visionRuns.forEach(run => run.observations.forEach(item => {
    const key = `${item.status}|${item.label.toLowerCase()}|${item.detail.toLowerCase()}`;
    const record = visionItems.get(key) ?? { ...item, passes: new Set() };
    record.passes.add(run.seed); visionItems.set(key, record);
  }));
  [...visionItems.values()].slice(0, 12).forEach(item =>
    finding(`Local vision · ${item.passes.size}/${visionRuns.length} passes`, item.label, item.detail));
  method('Food suggestions',state.result.items?'Local OpenCLIP crops and bowl and pea checks · '+state.result.items.length+' unmatched suggestions.':'No completed food check.');
  method('Image alignment', pixels.reason || `Edge agreement ${Math.round(pixels.score * 100)}% · ${Math.round(pixels.overlap * 100)}% overlapping area. This check uses normalized pixels and small translations.`);
  method('Object counts', detector ? `${detector.model} · ${detector.reference.length} reference and ${detector.draft.length} draft detections. Classes checked: ${TRACKED_CLASSES.join(', ')}.` : detectorError || 'Loading the detector.');
  const votes = visionRuns.map(run => run.observations.some(item => item.status === 'changed') ? 'flagged' :
    run.observations.some(item => item.status === 'unclear') ? 'unclear' : 'quiet');
  method('Local vision', visionRuns.length ? `${visionRuns.length}/3 passes · ${votes.join(', ')}.${visionError ? ` ${visionError}` : ''}` : visionError || 'Optional three-pass analysis.');
}

function render() {
  renderPhoto('reference'); renderPhoto('draft'); renderFindings();
  $('pair-context').textContent = state.reference?.demo && state.draft?.demo ? 'Illustrated demo · simulated edit' : 'Use photos of the same order.';
  setBusy(state.busy);
}

function renderCounts() {
  const wrapper = $('counts'); wrapper.replaceChildren();
  state.rows.forEach((item, index) => {
    const row = create('div', 'count-row');
    for (const [key, label] of [['label', 'Item name'], ['reference', 'Reference count'], ['draft', 'Draft count']]) {
      const input = create('input');
      input.value = item[key]; input.maxLength = key === 'label' ? 70 : 3;
      input.setAttribute('aria-label', `${label} for row ${index + 1}`);
      if (key === 'label') input.placeholder = 'e.g. Sauce bowls';
      else { input.inputMode = 'numeric'; input.placeholder = '?'; }
      input.addEventListener('input', () => {
        if (key !== 'label') input.value = input.value.replace(/[^0-9]/g, '');
        item[key] = input.value; renderFindings();
      });
      row.append(input);
    }
    const remove = create('button', 'remove', '×');
    remove.type = 'button'; remove.setAttribute('aria-label', `Remove count row ${index + 1}`);
    remove.addEventListener('click', () => { state.rows.splice(index, 1); renderCounts(); renderFindings(); });
    row.append(remove); wrapper.append(row);
  });
}

function frame() {
  const surface = $('mask-canvas');
  const ratio = state.reference.width / state.reference.height;
  const width = Math.min(surface.width, surface.height * ratio), height = width / ratio;
  return { x: (surface.width - width) / 2, y: (surface.height - height) / 2, width, height };
}

function paintOutline() {
  const surface = $('mask-canvas'), ctx = surface.getContext('2d'), box = frame();
  ctx.clearRect(0, 0, surface.width, surface.height);
  ctx.drawImage(state.reference.image, box.x, box.y, box.width, box.height);
  const points = state.polygon.map(([x, y]) => [box.x + x * box.width, box.y + y * box.height]);
  if (points.length) {
    ctx.beginPath(); points.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
    if (points.length >= 3) { ctx.closePath(); ctx.fillStyle = '#ffc45b45'; ctx.fill(); }
    ctx.strokeStyle = '#ffd275'; ctx.lineWidth = 2.5; ctx.stroke();
    points.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fillStyle = '#ffd275'; ctx.fill(); });
  }
  if (document.activeElement === surface) {
    const [x, y] = state.cursor;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath();
    ctx.arc(box.x + x * box.width, box.y + y * box.height, 7, 0, Math.PI * 2); ctx.stroke();
  }
  $('point-count').textContent = `${points.length} ${points.length === 1 ? 'point' : 'points'}`;
  $('render-fix').disabled = points.length < 3;
}

async function applyFix() {
  if (state.polygon.length < 3 || state.busy) return;
  setBusy(true);
  $('render-fix').disabled = true;
  try {
    const photo = await replacement(state.reference, state.background, state.polygon);
    if (state.previousDraft) release(state.draft);
    else if (state.draft) state.previousDraft = { photo: state.draft, rows: state.rows, result: state.result, id: state.id,
      verdict: $('human-verdict').value, note: $('human-note').value, model: $('editor-model').value, prompt: $('editor-prompt').value };
    state.draft = photo;
    state.corrected = true;
    clearReview();
    setProvenance('Original foreground composite', state.background ? `Supplied background: ${state.background.name}` : 'Built-in studio background');
    $('fix-dialog').close();
    render();
    await compare();
  } catch (error) { $('fix-message').textContent = error.message; say(error.message, true); }
  finally { $('render-fix').disabled = state.polygon.length < 3; setBusy(false); }
}

function restoreDraft() {
  const previous = state.previousDraft;
  if (!previous) return;
  release(state.draft); state.draft = previous.photo; state.previousDraft = null; state.corrected = false;
  state.rows = previous.rows; state.result = previous.result; state.id = previous.id;
  $('human-verdict').value = previous.verdict; $('human-note').value = previous.note;
  setProvenance(previous.model, previous.prompt); renderCounts(); render(); say('Restored the draft and its review.');
}

function photoInfo(photo) {
  return { name: photo.name, sha256: photo.sha256, width: photo.width, height: photo.height, mime: photo.blob.type, demo: photo.demo };
}

async function exportEvidence() {
  if (!pairReady() || state.busy) return;
  setBusy(true);
  try {
    const [first, second] = await Promise.all([dataUrl(state.reference.blob), dataUrl(state.draft.blob)]);
    const evidence = { format: 'as-advertised-evidence-v1', version: METHOD_VERSION, id: state.id,
      createdAt: new Date().toISOString(), reference: { ...photoInfo(state.reference), image: first }, draft: { ...photoInfo(state.draft), image: second },
      editor: { model: $('editor-model').value, prompt: $('editor-prompt').value }, sellerNote: $('seller-note').value,
      review: { counts: compareCounts(state.rows), verdict: $('human-verdict').value, note: $('human-note').value }, automated: state.result };
    download(new Blob([JSON.stringify(evidence, null, 2)], { type: 'application/json' }), `as-advertised-${state.id.slice(0, 8)}.json`);
    say('Evidence file downloaded with both images, source hashes, and review results.');
  } catch (error) { say(error.message, true); }
  finally { setBusy(false); }
}

async function unpackPhoto(record) {
  if (typeof record?.image !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(record.image) || typeof record.sha256 !== 'string') {
    throw new Error('The evidence file is missing a supported image or its integrity field.');
  }
  const index = record.image.indexOf(',');
  const bytes = Uint8Array.from(atob(record.image.slice(index + 1)), character => character.charCodeAt(0));
  const picture = await readPhoto(new Blob([bytes]), String(record.name ?? 'Evidence image').slice(0, 150), record.demo === true);
  if (picture.sha256 !== record.sha256) { release(picture); throw new Error('An imported image failed its integrity check.'); }
  return picture;
}

async function importEvidence(input) {
  const file = input.files[0]; input.value = '';
  if (!file || state.busy) return;
  setBusy(true);
  try {
    if (file.size > 43_000_000) throw new Error('Choose an evidence file under 43 MB.');
    const value = JSON.parse(await file.text());
    if (value?.format !== 'as-advertised-evidence-v1') throw new Error('Choose an As Advertised? evidence file.');
    const photos = await Promise.allSettled([unpackPhoto(value.reference), unpackPhoto(value.draft)]);
    const failure = photos.find(item => item.status === 'rejected');
    if (failure) {
      for (const item of photos) if (item.status === 'fulfilled') release(item.value);
      throw failure.reason;
    }
    release(state.reference); release(state.draft); release(state.previousDraft?.photo);
    state.reference = photos[0].value; state.draft = photos[1].value; state.previousDraft = null; state.corrected = false;
    clearReview();
    $('seller-note').value = String(value.sellerNote ?? '').slice(0, 600);
    setProvenance(String(value.editor?.model ?? '').slice(0, 100), String(value.editor?.prompt ?? '').slice(0, 600));
    if (Array.isArray(value.review?.counts)) state.rows = value.review.counts.slice(0, 40).map(item => Object.fromEntries(
      Object.keys(emptyCount()).map(key => [key, String(item?.[key] ?? '').slice(0, key === 'label' ? 70 : 3)])));
    if (['changed', 'clean', 'unclear'].includes(value.review?.verdict)) $('human-verdict').value = value.review.verdict;
    $('human-note').value = String(value.review?.note ?? '').slice(0, 600);
    renderCounts();
    await compare();
    say('Both imported images matched their saved hashes. Local checks were run again.');
  } catch (error) { say(error.message, true); }
  finally { render(); setBusy(false); }
}

function saveCase() {
  if (!state.result || !$('human-verdict').value) return;
  const item = { id: state.id, date: state.result.at, reference: state.reference.name, draft: state.draft.name,
    referenceHash: state.reference.sha256, draftHash: state.draft.sha256, demo: state.reference.demo || state.draft.demo,
    truth: $('human-verdict').value, notes: $('human-note').value, editor: $('editor-model').value, prompt: $('editor-prompt').value,
    vision: visionVerdict(), combined: combinedVerdict(),
    food:state.result.items?(state.result.items.length?'flagged':'quiet'):'unavailable',
    suggestions:state.result.items?.map(i=>i.label).join(' | ')??'',version:METHOD_VERSION };
  const next = [...state.cases.filter(previous => previous.id !== item.id), item];
  try { localStorage.setItem('as-advertised-cases-v1', JSON.stringify(next)); state.cases = next; say('Reviewed case saved to the local benchmark.'); }
  catch { say('The browser could not save this case. Export evidence to keep it.', true); }
}

const rate = (numerator, denominator) => denominator ? `${numerator}/${denominator} (${Math.round(100 * numerator / denominator)}%)` : '—';

function renderBenchmark() {
  const real = state.cases.filter(item => !item.demo);
  const matched = real.filter(item => item.vision !== 'unavailable');
  const scores = [['Combined · all cases', scoreCases(real, 'combined')], ['Vision · matched cases', scoreCases(matched, 'vision')], ['Combined · matched cases', scoreCases(matched, 'combined')]];
  scores.unshift(['Food suggestions · paired photos',scoreCases(real.filter(row=>row.food),'food')]);
  $('metrics').replaceChildren(...scores.map(([name, value]) => {
    const panel = create('article', 'card metric');
    panel.append(create('h2', '', name), create('p', '', `${value.total} cases with a definite reviewer judgment`),
      create('p', '', `Changes caught ${rate(value.caught, value.changed)}`), create('p', '', `False alarms ${rate(value.falseAlarms, value.clean)}`),
      create('p', '', `Precision ${rate(value.caught,value.caught+value.falseAlarms)}`),
      create('p', '', `${value.unclear} inconclusive · ${value.unavailable} unavailable`)); return panel;
  }));
  const wrapper = $('case-list'); wrapper.replaceChildren();
  $('download-benchmark').disabled = !state.cases.length;
  if (!state.cases.length) { wrapper.append(create('p', '', 'No reviewed cases yet.')); return; }
  const grid = create('div', 'table-wrap'), table = create('table'), head = create('thead'), body = create('tbody');
  const header = create('tr');
  ['Draft', 'Reviewer', 'Combined', 'Vision'].forEach(label => header.append(create('th', '', label)));
  head.append(header);
  [...state.cases].reverse().forEach(item => {
    const row = create('tr');
    [`${item.draft}${item.demo ? ' (demo)' : ''}`, item.truth, item.combined, item.vision].forEach(value => row.append(create('td', '', value)));
    body.append(row);
  });
  table.append(head, body); grid.append(table); wrapper.append(grid);
}

function selectView(benchmark) {
  $('audit-view').hidden = benchmark; $('benchmark-view').hidden = !benchmark;
  $('nav-audit').toggleAttribute('aria-current', !benchmark); $('nav-benchmark').toggleAttribute('aria-current', benchmark);
  $(benchmark ? 'nav-benchmark' : 'nav-audit').setAttribute('aria-current', 'page');
  if (benchmark) renderBenchmark();
}

function exportBenchmark() {
  const keys = ['id', 'date', 'reference', 'draft', 'referenceHash', 'draftHash', 'demo', 'truth', 'vision', 'combined', 'food','suggestions','version','editor', 'prompt', 'notes'];
  const escape = value => {
    let plain = String(value ?? '');
    if (/^\s*[=+@-]/.test(plain) || /^[\t\r\n]/.test(plain)) plain = `'${plain}`;
    return `"${plain.replaceAll('"', '""')}"`;
  };
  const csv = [keys.join(','), ...state.cases.map(item => keys.map(key => escape(item[key])).join(','))].join('\r\n');
  download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'as-advertised-benchmark.csv');
}

$('reference-file').addEventListener('change', event => installFile(event.target, 'reference'));
$('draft-file').addEventListener('change', event => installFile(event.target, 'draft'));
$('import-evidence').addEventListener('change', event => importEvidence(event.target));
$('run-audit').addEventListener('click', runComparison);
$('run-vision').addEventListener('click', repeatVision);
$('seller-note').addEventListener('input', () => {
  if (!state.result?.visionRuns.length) return;
  state.result.visionRuns = [];
  state.result.visionError = '';
  renderFindings();
});
$('show-overlays').addEventListener('change', render);
$('add-count').addEventListener('click', () => { if (state.rows.length < 40) state.rows.push(emptyCount()); renderCounts(); $('counts').lastElementChild?.firstElementChild?.focus(); });
$('human-verdict').addEventListener('change', () => setBusy(state.busy));
$('download-evidence').addEventListener('click', exportEvidence);
$('log-case').addEventListener('click', saveCase);
$('nav-audit').addEventListener('click', () => selectView(false));
$('nav-benchmark').addEventListener('click', () => selectView(true));
$('download-benchmark').addEventListener('click', exportBenchmark);
$('open-fix').addEventListener('click', () => {
  if (!state.reference) return;
  release(state.background); state.background = null;
  state.polygon = []; state.cursor = [.5, .5]; $('fix-message').textContent = '';
  $('fix-dialog').showModal(); paintOutline();
});
$('close-fix').addEventListener('click', () => $('fix-dialog').close());
$('mask-canvas').addEventListener('click', event => {
  if (state.busy || state.polygon.length >= 150) return;
  const bounds = event.target.getBoundingClientRect(), box = frame();
  const scale = Math.min(bounds.width / event.target.width, bounds.height / event.target.height);
  const offsetX = (bounds.width - event.target.width * scale) / 2;
  const offsetY = (bounds.height - event.target.height * scale) / 2;
  const x = ((event.clientX - bounds.left - offsetX) / scale - box.x) / box.width;
  const y = ((event.clientY - bounds.top - offsetY) / scale - box.y) / box.height;
  if (x < 0 || y < 0 || x > 1 || y > 1) return;
  state.cursor = [x, y]; state.polygon.push([x, y]); paintOutline();
});
$('mask-canvas').addEventListener('keydown', event => {
  if (state.busy) return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = directions[event.key];
  if (direction) state.cursor = state.cursor.map((value, i) => Math.max(0, Math.min(1, value + direction[i] * (event.shiftKey ? .05 : .012))));
  else if (event.key === 'Enter') { if (state.polygon.length < 150) state.polygon.push([...state.cursor]); }
  else return;
  event.preventDefault(); paintOutline();
});
$('mask-canvas').addEventListener('focus', paintOutline);
$('mask-canvas').addEventListener('blur', paintOutline);
$('undo-point').addEventListener('click', () => { state.polygon.pop(); paintOutline(); });
$('reset-points').addEventListener('click', () => { state.polygon = []; paintOutline(); });
$('background-file').addEventListener('change', async event => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file) return;
  try { const photo = await readPhoto(file); release(state.background); state.background = photo; $('fix-message').textContent = `Using ${photo.name}.`; }
  catch (error) { $('fix-message').textContent = error.message; }
});
$('render-fix').addEventListener('click', applyFix);
$('restore-draft').addEventListener('click', restoreDraft);
$('save-fix').addEventListener('click', () => { if (state.corrected) download(state.draft.blob, 'as-advertised-corrected.png'); });

renderCounts();
render();
setBusy(false);
void enableLocalVision();
