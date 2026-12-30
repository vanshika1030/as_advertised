import { cropPhoto, inspectListing, restoreListing } from './check.mjs';
import { download, readPhoto } from './images.mjs';

const el = id => document.getElementById(id);
const noPhoto = 'Add a photo';
const menu = { reference: null, draft: null, corrected: null, comparison: null, task: 0, crop: null, selecting: false, point: null };
const photoRequests = { reference: 0, draft: 0 };
const diner = { mode: 'report', poster: null, received: null, task: 0 };
const event = { poster: null, venue: null };

function node(tag, className = '', text = '') {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text) item.textContent = text;
  return item;
}

function paintBox(parent, box, kind, label = '') {
  if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) return;
  const marker = node('span', `overlay ${kind}`);
  const x = Math.min(1, Math.max(0, box.x)), y = Math.min(1, Math.max(0, box.y));
  Object.assign(marker.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${Math.max(0, Math.min(1 - x, box.width)) * 100}%`, height: `${Math.max(0, Math.min(1 - y, box.height)) * 100}%` });
  if (label) marker.append(node('span', '', label));
  marker.setAttribute('aria-hidden', 'true');
  parent.append(marker);
}

function showPhoto(id, photo, placeholder = noPhoto) {
  const holder = el(id);
  if (!photo) { holder.replaceChildren(node('span', 'photo-placeholder', placeholder)); return null; }
  const wrap = node('div', 'image-wrap');
  const aspect = holder.clientWidth && holder.clientHeight ? holder.clientWidth / holder.clientHeight : 1.58;
  wrap.style.width = `${Math.min(100, 100 * (photo.width / photo.height) / aspect)}%`;
  wrap.style.aspectRatio = `${photo.width} / ${photo.height}`;
  const image = node('img'); image.src = photo.url; image.alt = photo.name;
  wrap.append(image); holder.replaceChildren(wrap);
  return wrap;
}

function renormalize(box, area) {
  if (!area) return box;
  return { x: area.x + box.x * area.width, y: area.y + box.y * area.height,
    width: box.width * area.width, height: box.height * area.height };
}

function displayMenu() {
  showPhoto('source-photo', menu.reference, 'Choose the photo for this dish');
  const wrap = showPhoto('draft-photo', menu.corrected || menu.draft, 'Upload the new menu image');
  const alerts = menu.comparison?.alerts ?? [];
  const bowls = alerts.filter(item => item.kind === 'bowl');
  const ingredients = alerts.find(item => item.kind === 'ingredient');
  const count = alerts.find(item => item.kind === 'count');
  const spatial = alerts.find(item => item.kind === 'region');
  const color = alerts.find(item => item.kind === 'color');
  if (wrap && !menu.corrected) {
    if (bowls.length || ingredients) {
      const bowlBoxes = bowls.flatMap(item => item.boxes).slice(0, 12);
      bowlBoxes.forEach((box, i) => paintBox(wrap, renormalize(box, menu.crop), 'bowl', String(i + 1)));
      ingredients?.boxes.forEach(box => paintBox(wrap, renormalize(box, menu.crop), 'ingredient'));
    } else {
      const main = spatial ?? count ?? color;
      if (main) main.boxes.slice(0, 12).forEach((box, i) => paintBox(wrap, renormalize(box, menu.crop), main.kind, String(i + 1)));
    }
    if (menu.crop) paintBox(wrap, menu.crop, 'selection');
    if (menu.selecting) {
      wrap.dataset.crop = 'true'; wrap.tabIndex = 0;
      if (menu.point) paintBox(wrap, { x: menu.point[0], y: menu.point[1], width: .017, height: .023 }, 'selection');
    }
  }
  el('draft-title').textContent = menu.corrected ? 'Corrected image' : 'Uploaded draft';
  el('draft-dot').className = menu.corrected ? 'green-dot' : 'amber-dot';
  el('select-crop').hidden = !menu.draft || !menu.reference || Boolean(menu.corrected);
  el('select-crop').textContent = menu.selecting ? 'Cancel selection' : menu.crop ? 'Change dish area' : 'Select dish area';
  el('fix-draft').hidden = !menu.comparison || menu.comparison.status === 'quiet' || Boolean(menu.corrected);
  el('download-image').hidden = !menu.corrected;
  el('undo-fix').hidden = !menu.corrected;
  el('show-evidence').hidden = !menu.comparison;
  el('evidence').replaceChildren(...alerts.map(item => node('p', '', `${item.label} · ${item.detail}`)));
  if (menu.comparison?.alignment.status === 'unclear') el('evidence').append(node('p', '', 'Full-photo alignment was inconclusive.'));
  if (menu.comparison && !menu.comparison.detectorAvailable) el('evidence').append(node('p', '', 'Object detection unavailable. Review the image comparison.'));

  if (menu.corrected) return status('success', 'Original food restored', 'Review the corrected image, then download it.');
  if (menu.selecting) return status('', 'Select the food image', 'Click two opposite corners of the dish image in the draft.');
  if (!menu.reference || !menu.draft) return status('', 'Add the two photos', 'Use a current reference of the same dish.');
  if (!menu.comparison) return status('', 'Checking the image…', '');
  if (menu.comparison.status === 'needs-reference') return status('warning', 'Photos are too different to align', 'Select the dish area or choose a matching view to verify the change.');
  if (!alerts.length) return status('', 'No visible differences flagged', 'Review the image before publishing.');
  if (bowls.length || ingredients) {
    const title = [
      bowls.length && (bowls.length === 1 ? bowls[0].label + ' to check' : 'Extra sauce bowls'),
      ingredients && 'Pea-like spots in rice'
    ].filter(Boolean).join(' · ');
    const key = [
      bowls.length && 'Amber boxes mark sauce bowls.',
      ingredients && 'Mint rings mark possible peas.'
    ].filter(Boolean).join(' ');
    return status('warning', title, key);
  }
  const main = count ?? spatial ?? color;
  return status('warning', main.label, main.detail);
}

function status(tone, title, detail) {
  el('menu-result').dataset.tone = tone;
  el('result-icon').textContent = tone === 'success' ? '✓' : tone === 'warning' ? '!' : '○';
  el('result-title').textContent = title;
  el('result-detail').textContent = detail;
  el('result-detail').hidden = !detail;
}

function clearPicture(photo) { if (photo && !photo.demo) URL.revokeObjectURL(photo.url); }

async function runMenu() {
  const request = ++menu.task;
  const { reference, draft, crop } = menu;
  menu.comparison = null;
  displayMenu();
  if (!reference || !draft) return;
  let working = draft;
  try {
    if (crop) working = await cropPhoto(draft, crop);
    const checks = await inspectListing(reference, working);
    if (request !== menu.task) return;
    menu.comparison = checks;
    displayMenu();
    document.dispatchEvent(new CustomEvent('as-advertised:review', { detail: checks }));
  } catch (error) {
    if (request === menu.task) status('warning', 'Comparison needs review', error.message);
  } finally { if (working !== draft) URL.revokeObjectURL(working.url); }
}

async function chosenPhoto(input) {
  const file = input.files?.[0];
  input.value = '';
  return file ? readPhoto(file) : null;
}

async function receiveMenuPhoto(input, side) {
  const request = ++photoRequests[side];
  try {
    const picture = await chosenPhoto(input);
    if (!picture) return;
    if (request !== photoRequests[side]) { clearPicture(picture); return; }
    if (menu.corrected !== menu.reference) clearPicture(menu.corrected);
    clearPicture(menu[side]);
    menu[side] = picture;
    Object.assign(menu, { corrected: null, crop: null, selecting: false, point: null });
    void runMenu();
  } catch (error) { if (request === photoRequests[side]) status('warning', 'Image could not be opened', error.message); }
}

async function fixDraft() {
  if (!menu.reference || !menu.draft || menu.corrected) return;
  const request = ++menu.task;
  const button = el('fix-draft');
  button.disabled = true;
  try {
    const corrected = await restoreListing(menu.reference, menu.draft, menu.crop);
    if (request !== menu.task) { if (corrected !== menu.reference) clearPicture(corrected); return; }
    menu.corrected = corrected;
    displayMenu();
    document.dispatchEvent(new CustomEvent('as-advertised:corrected', { detail: { image: corrected.blob } }));
  } catch (error) { if (request === menu.task) status('warning', 'Could not restore the photo', error.message); }
  finally { button.disabled = false; }
}

function cropClick(e) {
  if (!menu.selecting) return;
  const wrap = e.target.closest('.image-wrap');
  if (!wrap) return;
  const bounds = wrap.getBoundingClientRect();
  const point = [(e.clientX - bounds.left) / bounds.width, (e.clientY - bounds.top) / bounds.height];
  if (!menu.point) { menu.point = point; displayMenu(); return; }
  const region = { x: Math.min(point[0], menu.point[0]), y: Math.min(point[1], menu.point[1]),
    width: Math.abs(point[0] - menu.point[0]), height: Math.abs(point[1] - menu.point[1]) };
  if (region.width * menu.draft.width < 48 || region.height * menu.draft.height < 48) {
    menu.point = null;
    displayMenu(); status('warning', 'Select a larger area', 'Click two opposite corners around the whole dish.'); return;
  }
  Object.assign(menu, { crop: region, selecting: false, point: null });
  void runMenu();
}

function renderDiner() {
  const report = diner.mode === 'report';
  el('diner-first-title').textContent = report ? 'Poster or listing' : 'Menu image';
  el('save-report').textContent = report ? 'Save report' : 'Check photo';
  showPhoto('poster-photo', diner.poster, 'Upload the image you saw');
  showPhoto('received-photo', diner.received, 'Upload what arrived');
}

function setDinerMode(mode) {
  diner.mode = mode; diner.task++;
  el('mode-report').setAttribute('aria-pressed', String(mode === 'report'));
  el('mode-check').setAttribute('aria-pressed', String(mode === 'check'));
  el('diner-result').hidden = true;
  el('diner-message').textContent = '';
  renderDiner();
}

function dinerResult(tone, title, description) {
  const holder = el('diner-result');
  holder.dataset.tone = tone; holder.hidden = false;
  const copy = node('div', 'result-copy');
  copy.append(node('b', '', title), node('p', '', description));
  holder.replaceChildren(node('span', 'result-icon', tone === 'success' ? '✓' : '!'), copy);
}

async function storeReport(record) {
  const open = indexedDB.open('as-advertised-diner', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('reports', { keyPath: 'id' });
  const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
  try {
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('reports', 'readwrite');
      transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error);
      transaction.objectStore('reports').put(record);
    });
  } finally { db.close(); }
}

async function dinerAction() {
  const request = ++diner.task;
  const restaurant = el('restaurant').value.trim(), location = el('location').value.trim();
  if (!diner.poster || !diner.received || (diner.mode === 'report' && (!restaurant || !location))) {
    dinerResult('warning', 'Add the details', diner.mode === 'report' ? 'Enter the restaurant and location, and add both images.' : 'Add the menu photo and a photo of what arrived.'); return;
  }
  const action = el('save-report'); action.disabled = true;
  try {
    if (diner.mode === 'check') {
      const result = await inspectListing(diner.received, diner.poster);
      if (request !== diner.task) return;
      const alert = result.alerts[0];
      if (result.status === 'needs-reference') {
        dinerResult('warning', 'Dish match needs review', 'Check that this is the same dish and camera view as the reference.'); return;
      }
      dinerResult(alert ? 'warning' : '', alert ? 'Check against the order photo' : 'No visible differences flagged', alert ? result.alerts.map(finding => finding.label).join(' · ') : 'Confirm the dish and sides against what you ordered.'); return;
    }
    const token = crypto.randomUUID();
    await storeReport({ id: token, date: new Date().toISOString(), restaurant, location, poster: diner.poster.blob, received: diner.received.blob });
    if (request === diner.task) dinerResult('success', 'Report saved for review', `${restaurant} · ${location} · both photos saved on this device`);
  } catch { if (request === diner.task) dinerResult('warning', 'Could not complete the check', 'Try again with the same images.'); }
  finally { action.disabled = false; }
}

async function updateDiner(e, side) {
  try {
    const photo = await chosenPhoto(e.target);
    if (!photo) return;
    diner.task++;
    clearPicture(diner[side]); diner[side] = photo;
    el('diner-result').hidden = true; renderDiner();
  } catch (error) { dinerResult('warning', 'Image could not be opened', error.message); }
}

function renderEvent() {
  showPhoto('event-poster', event.poster, 'Upload an event image');
  showPhoto('event-venue', event.venue, 'Add a matching venue photo');
  el('event-message').textContent = event.venue ? 'A venue reference was added. Compare it with the advertised feature.' :
    'Add a photo of the exact venue and setup to review what the poster depicts.';
}

async function showEventFile(e, side) {
  try {
    const photo = await chosenPhoto(e.target);
    if (!photo) return;
    clearPicture(event[side]); event[side] = photo;
    renderEvent();
  } catch (error) { el('event-message').textContent = error.message; }
}

function switchView(view) {
  for (const button of document.querySelectorAll('[data-view]')) {
    const active = button.dataset.view === view;
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
    el(`${button.dataset.view}-view`).hidden = !active;
  }
  if (view === 'menu') displayMenu();
  else if (view === 'diner') renderDiner();
  else renderEvent();
}

document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
el('upload-draft').addEventListener('change', event => receiveMenuPhoto(event.target, 'draft'));
el('upload-reference').addEventListener('change', event => receiveMenuPhoto(event.target, 'reference'));
el('fix-draft').addEventListener('click', fixDraft);
el('undo-fix').addEventListener('click', () => { if (menu.corrected !== menu.reference) clearPicture(menu.corrected); menu.corrected = null; displayMenu(); });
el('download-image').addEventListener('click', () => { if (menu.corrected) download(menu.corrected.blob, `menu-photo.${menu.corrected.blob.type.split('/')[1]}`); });
el('show-evidence').addEventListener('click', () => {
  el('evidence').hidden = !el('evidence').hidden;
  el('show-evidence').textContent = el('evidence').hidden ? 'View checks' : 'Hide checks';
});
el('select-crop').addEventListener('click', () => { menu.selecting = !menu.selecting; menu.point = null; displayMenu(); });
el('draft-photo').addEventListener('click', cropClick);
el('draft-photo').addEventListener('keydown', e => { if (e.key === 'Escape' && menu.selecting) { menu.selecting = false; menu.point = null; displayMenu(); } });
el('mode-report').addEventListener('click', () => { if (diner.mode !== 'report') void setDinerMode('report'); });
el('mode-check').addEventListener('click', () => { if (diner.mode !== 'check') void setDinerMode('check'); });
el('report-poster').addEventListener('change', e => updateDiner(e, 'poster'));
el('report-received').addEventListener('change', e => updateDiner(e, 'received'));
el('save-report').addEventListener('click', dinerAction);
el('event-poster-file').addEventListener('change', e => showEventFile(e, 'poster'));
el('event-venue-file').addEventListener('change', e => showEventFile(e, 'venue'));

displayMenu();
renderDiner();
renderEvent();
