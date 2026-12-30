import { inspectListing } from './check.mjs';
import { dataUrl, readPhoto } from './images.mjs';

const get = id => document.getElementById(id);
const state = { reviews: [], active: '', filter: 'all', query: '', selectedFinding: null, initialized: false };
const checking = new Map();
const errors = new Map();
const pending = new Set();
const labels = { open: 'Needs decision', approved: 'Approved', changes: 'Changes requested' };
const base = '/api/reviews';
let decisionForm;
let intakeParent;

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text;
  return node;
}

function button(text, className, onClick) {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function link(text, url, className) {
  const node = element('a', className, text);
  node.href = url;
  return node;
}

function current() { return state.reviews.find(row => row.id === state.active); }
function route(review, asset = '') { return base + '/' + review.id + (asset ? '/' + asset : ''); }

async function request(url, method = 'GET', body) {
  const data = await fetch(url, { method, cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined });
  const result = await data.json();
  if (!data.ok) throw new Error(result.error || 'Could not open the local review.');
  return result;
}

function notice(message = '') {
  get('notice').textContent = message;
  get('notice').hidden = !message;
}

function replace(review) {
  const previous = state.reviews.findIndex(item => item.id === review.id);
  if (previous < 0) state.reviews.unshift(review);
  else if (state.reviews[previous].revision <= review.revision) state.reviews[previous] = review;
}

function choose(id) {
  state.active = id;
  state.selectedFinding = null;
  if (id) history.replaceState(null, '', '#' + id);
  else history.replaceState(null, '', location.pathname);
  renderQueue();
  renderWorkspace();
  const review = current();
  if (review) void checkReview(review);
}

function setFilter(filter) {
  state.filter = filter;
  const review = current();
  if (!review || (filter !== 'all' && review.status !== filter)) {
    choose(visibleRecords()[0]?.id ?? '');
  } else {
    renderQueue();
  }
}

function visibleRecords() {
  const query = state.query.toLowerCase();
  return state.reviews.filter(item => (state.filter === 'all' || item.status === state.filter) &&
    [item.item, item.merchant, item.catalogId].some(value => value.toLowerCase().includes(query)));
}

function pill(review) {
  return element('span', 'pill ' + review.status, review.status === 'open' && !review.reference ? 'Needs original' : labels[review.status]);
}

function renderQueue() {
  for (const item of document.querySelectorAll('[data-filter]')) {
    if (state.filter === item.dataset.filter) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  for (const count of document.querySelectorAll('[data-count]')) {
    count.textContent = count.dataset.count === 'all' ? state.reviews.length :
      state.reviews.filter(item => item.status === count.dataset.count).length;
  }
  const records = visibleRecords();
  const rows = records.map(review => {
    const row = button('', 'queue-entry', () => choose(review.id));
    if (state.active === review.id) row.setAttribute('aria-current', 'true');
    const image = element('img');
    image.alt = '';
    image.loading = 'lazy';
    image.src = route(review, 'draft');
    const text = element('span');
    text.append(element('strong', '', review.item), element('small', '', review.merchant + (review.sample ? ' · Sample' : '')), pill(review));
    row.append(image, text);
    return row;
  });
  get('queue-list').replaceChildren(...(rows.length ? rows : [element('p', 'queue-empty', state.reviews.length ? 'No matching reviews.' : 'Your queue is empty.')]));
}

function marker(box, finding, index, labeled) {
  const tile = element('span', 'marker ' + finding.kind);
  const x = Math.max(0, Math.min(1, box.x)), y = Math.max(0, Math.min(1, box.y));
  Object.assign(tile.style, { left: x * 100 + '%', top: y * 100 + '%',
    width: Math.max(0, Math.min(1 - x, box.width)) * 100 + '%',
    height: Math.max(0, Math.min(1 - y, box.height)) * 100 + '%' });
  tile.dataset.marker = index;
  tile.setAttribute('aria-hidden', 'true');
  if (labeled) tile.append(element('b', '', String(index + 1)));
  return tile;
}

function focusFinding(index) {
  state.selectedFinding = state.selectedFinding === index ? null : index;
  syncFindings();
}

function syncFindings() {
  for (const item of get('workspace').querySelectorAll('[data-marker]')) {
    const selected = Number(item.dataset.marker) === state.selectedFinding;
    item.classList.toggle('is-muted', state.selectedFinding !== null && !selected);
    item.classList.toggle('is-active', selected);
  }
  for (const item of get('workspace').querySelectorAll('[data-finding]')) {
    item.setAttribute('aria-pressed', String(Number(item.dataset.finding) === state.selectedFinding));
  }
}

function photoFigure(review, side, showApproved = false) {
  const isDraft = side === 'draft';
  const figure = element('figure');
  const title = showApproved ? 'Approved photo' : isDraft ? 'Proposed listing photo' : 'Original dish photo';
  figure.append(element('figcaption', '', title));
  const stage = element('div', 'photo-stage');
  if (!review[side]) {
    const empty = element('div', 'photo-empty');
    empty.append(element('p', '', 'Use a camera photo of the same dish and portion.'));
    if (review.status === 'open') {
      const label = element('label', 'btn ghost', 'Add original photo');
      const input = element('input');
      input.type = 'file';
      input.accept = 'image/jpeg,image/png,image/webp';
      input.setAttribute('aria-label', 'Add original photo');
      input.disabled = pending.has(review.id);
      input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return;
        try {
          const photo = await prepare(file);
          const updated = await commit(review, 'attach-reference', { photo });
          if (updated) void checkReview(updated);
        } catch (error) { notice(error.message); }
      });
      label.append(input);
      empty.append(label);
    }
    stage.append(empty);
  } else {
    const frame = element('div', 'photo-frame');
    const image = element('img');
    image.src = showApproved ? route(review, 'approved-image') : route(review, side);
    image.alt = title + ' for ' + review.item;
    frame.append(image);
    if (isDraft && !showApproved && review.check) {
      const alerts = review.check.alerts;
      const specific = alerts.some(finding => ['bowl', 'ingredient', 'count'].includes(finding.kind));
      alerts.forEach((finding, index) => {
        if (specific && ['region', 'color'].includes(finding.kind) && state.selectedFinding !== index) return;
        finding.boxes.slice(0, 12).forEach((box, position) =>
          frame.append(marker(box, finding, index, position === 0 && finding.kind !== 'ingredient')));
      });
    }
    stage.append(frame);
  }
  figure.append(stage);
  return figure;
}

function assessment(review) {
  const box = element('div', 'assessment');
  const stack = element('div');
  let title, detail, icon = '!';
  if (review.status === 'approved') {
    box.classList.add('approved');
    icon = '✓';
    title = 'Listing photo approved';
    detail = review.decision.source === 'reference' ? 'The original dish photo is ready to upload.' : 'The reviewed draft is ready to upload.';
  } else if (review.status === 'changes') {
    box.classList.add('changes');
    title = 'Changes requested';
    detail = 'Send the saved note back through your merchant workflow.';
  } else if (!review.reference) {
    title = 'Original photo needed';
    detail = 'Add the reference to compare what comes with the order.';
  } else if (errors.has(review.id)) {
    title = 'Check couldn’t finish';
    detail = errors.get(review.id);
  } else if (!review.check) {
    title = 'Checking the two photos';
    detail = 'Looking for changes to the dish and its sides.';
    icon = '·';
  } else if (review.check.status === 'review') {
    box.classList.add('findings');
    const bowls = review.check.alerts.filter(alert => alert.kind === 'bowl').length;
    const spots = review.check.alerts.some(alert => alert.kind === 'ingredient');
    title = bowls === 2 && spots ? 'Two extra sauce bowls and possible peas' :
      review.check.alerts.length + (review.check.alerts.length === 1 ? ' finding to review' : ' findings to review');
    detail = 'Check the highlighted areas before choosing a listing photo.';
  } else if (review.check.status === 'needs-reference') {
    title = 'The checker couldn’t align these photos';
    detail = 'Compare the dish manually or ask for a clearer pair.';
  } else {
    icon = '✓';
    title = 'No visible differences flagged';
    detail = 'Confirm the draft shows the correct dish and portion.';
  }
  const glyph = element('span', 'assessment-icon', icon);
  glyph.setAttribute('aria-hidden', 'true');
  stack.append(element('strong', '', title), element('small', '', detail));
  box.append(glyph, stack);
  box.setAttribute('role', 'status');
  return box;
}

function findingPanel(review) {
  const panel = element('section', 'findings-panel');
  panel.append(element('h3', '', review.status === 'approved' ? 'Findings from the submitted draft' : 'What to check'));
  const alerts = review.check?.alerts ?? [];
  if (!alerts.length) {
    panel.append(element('p', 'finding-extra', review.check ? 'There are no highlighted findings.' : 'Findings appear here once both photos have been checked.'));
  }
  if (review.status === 'approved') {
    panel.append(button('Show submitted draft', 'link-button', event => {
      const grid = panel.closest('.review-body').querySelector('.photo-grid');
      const showDraft = event.currentTarget.textContent === 'Show submitted draft';
      event.currentTarget.textContent = showDraft ? 'Show approved photo' : 'Show submitted draft';
      grid.lastElementChild.replaceWith(photoFigure(review, showDraft ? 'draft' : review.decision.source, !showDraft));
      syncFindings();
    }));
  }
  for (const [index, finding] of alerts.entries()) {
    const item = element('div', 'finding');
    const summary = button('', '', () => {
      if (review.status === 'approved') {
        const toggle = panel.querySelector('.link-button');
        if (toggle.textContent === 'Show submitted draft') toggle.click();
      }
      const fallback = ['region', 'color'].includes(finding.kind);
      focusFinding(index);
      if (fallback) {
        const grid = panel.closest('.review-body').querySelector('.photo-grid');
        grid.lastElementChild.replaceWith(photoFigure(review, 'draft'));
        syncFindings();
      }
    });
    summary.dataset.finding = index;
    const key = element('span', 'finding-key ' + finding.kind, finding.kind === 'ingredient' ? '◉' : String(index + 1));
    const copy = element('span');
    copy.append(element('strong', '', finding.label), element('small', '', finding.detail));
    summary.append(key, copy);
    const feedback = element('select');
    feedback.setAttribute('aria-label', 'Feedback for ' + finding.label);
    for (const [value, text] of [['', 'Add feedback'], ['confirmed', 'Confirmed change'], ['dismissed', 'False alarm'], ['uncertain', 'Uncertain']]) {
      const option = element('option', '', text);
      option.value = value;
      option.disabled = !value;
      feedback.append(option);
    }
    feedback.value = review.feedback[index] ?? '';
    feedback.disabled = pending.has(review.id);
    feedback.addEventListener('change', () => { void commit(review, 'label-finding', { index, label: feedback.value }); });
    item.append(summary, feedback);
    panel.append(item);
  }
  if (review.check?.alignment.status === 'unclear' && alerts.length) {
    panel.append(element('p', 'finding-extra', 'Whole-photo alignment was inconclusive. The marked findings were checked separately.'));
  }
  if (review.check && !review.check.detectorAvailable) {
    panel.append(element('p', 'finding-extra', 'General object detection was unavailable. Verify counts manually.'));
  }
  return panel;
}

function decisionPanel(review) {
  const panel = element('section', 'decision-panel');
  panel.append(element('h3', '', review.status === 'approved' ? 'Ready for your catalog' : review.status === 'changes' ? 'Merchant note' : 'Review decision'));
  if (review.status === 'approved') {
    panel.append(link('Download approved photo', route(review, 'approved-image'), 'btn primary'));
    if (review.decision.note) panel.append(element('p', 'decision-note', review.decision.note));
  } else if (review.status === 'changes') {
    const note = element('p', 'decision-note', review.decision.note);
    panel.append(note, button('Copy merchant note', 'btn ghost', async () => {
      try { await navigator.clipboard.writeText(review.decision.note); notice('Merchant note copied.'); }
      catch { notice('Select and copy the note above.'); }
    }), button('Review a revised photo', 'btn primary', () => openIntake(review)));
  } else {
    if (review.reference && review.check) {
      panel.append(button('Use original and approve', 'btn primary', () => { void commit(review, 'approve-original'); }));
      panel.append(button('Approve draft', 'btn ghost', () => {
        if (review.check.status === 'quiet') void commit(review, 'approve-draft');
        else openDecision(review, 'approve-draft');
      }));
    }
    if (errors.has(review.id)) {
      panel.append(button('Retry photo check', 'btn primary', () => { errors.delete(review.id); void checkReview(review); }));
    }
    const sendBack = button('Request changes', review.check ? 'link-button' : 'btn ghost', () => openDecision(review, 'request-changes'));
    sendBack.disabled = checking.has(review.id);
    panel.append(sendBack);
  }
  if (review.check || review.decision) panel.append(link('Export review record', route(review, 'evidence'), 'link-button'));
  if (pending.has(review.id)) for (const control of panel.querySelectorAll('button')) control.disabled = true;
  return panel;
}

function renderWorkspace() {
  const workspace = get('workspace');
  workspace.setAttribute('aria-busy', String(!state.initialized));
  const review = current();
  if (!review) {
    const empty = element('div', 'empty-state');
    empty.append(element('h2', '', state.reviews.length ? 'Select a menu item' : 'Review a listing before publishing'),
      element('p', '', state.reviews.length ? 'Choose a review from the queue or start a new one.' :
        'Add the original dish photo and the proposed listing image. Review the differences, then approve a photo or send back a change request.'),
      button('New review', 'btn primary', openIntake));
    workspace.replaceChildren(empty);
    return;
  }
  const card = element('article', 'review-card');
  const header = element('header', 'review-head');
  const names = element('div');
  names.append(element('h2', '', review.item), element('p', '', [review.merchant, review.catalogId, review.supersedes ? 'Revised draft' : '', review.sample ? 'Sample listing' : ''].filter(Boolean).join(' · ')));
  header.append(names, pill(review));
  const body = element('div', 'review-body');
  if (review.included) {
    const note = element('p', 'order-note');
    note.append(element('b', '', 'Order includes'), element('span', '', review.included));
    body.append(note);
  }
  const grid = element('div', 'photo-grid');
  grid.append(photoFigure(review, 'reference'), review.status === 'approved' ? photoFigure(review, review.decision.source, true) : photoFigure(review, 'draft'));
  const bottom = element('div', 'review-bottom');
  bottom.append(findingPanel(review), decisionPanel(review));
  body.append(grid, assessment(review), bottom);
  card.append(header, body);
  workspace.replaceChildren(card);
  syncFindings();
}

async function prepare(file) {
  if (!file) return null;
  const picture = await readPhoto(file, file.name);
  try { return { name: file.name, data: await dataUrl(picture.blob) }; }
  finally { URL.revokeObjectURL(picture.url); }
}

async function submit(input) {
  const review = await request(base, 'POST', input);
  replace(review);
  state.filter = 'all';
  state.query = '';
  get('queue-search').value = '';
  choose(review.id);
}

async function commit(review, action, input = {}) {
  if (pending.has(review.id)) return null;
  pending.add(review.id);
  if (state.active === review.id) renderWorkspace();
  notice();
  try {
    const updated = await request(route(review), 'PATCH', { revision: review.revision, action, ...input });
    replace(updated);
    return updated;
  } catch (error) {
    notice(error.message);
    try { replace(await request(route(review))); } catch { /* Keep the visible review if the server is down. */ }
    if (action === 'record-check') throw error;
    return null;
  } finally {
    pending.delete(review.id);
    renderQueue();
    if (state.active === review.id) renderWorkspace();
  }
}

async function checkReview(review) {
  if (checking.has(review.id) || errors.has(review.id) || !review.reference || review.check || review.status !== 'open') return;
  checking.set(review.id, true);
  if (state.active === review.id) renderWorkspace();
  const pictures = [];
  try {
    const load = async side => {
      const response = await fetch(route(review, side));
      if (!response.ok) throw new Error('Could not open both photos.');
      const picture = await readPhoto(await response.blob(), review[side].name, review.sample);
      pictures.push(picture);
      return picture;
    };
    const pair = await Promise.allSettled([load('reference'), load('draft')]);
    const failure = pair.find(item => item.status === 'rejected');
    if (failure) throw failure.reason;
    const check = await inspectListing(pair[0].value, pair[1].value);
    const latest = state.reviews.find(item => item.id === review.id);
    if (latest?.status === 'open' && !latest.check && !pending.has(review.id)) await commit(latest, 'record-check', { check });
  } catch (error) {
    if (!state.reviews.find(item => item.id === review.id)?.check) errors.set(review.id, error.message);
  } finally {
    for (const picture of pictures) URL.revokeObjectURL(picture.url);
    checking.delete(review.id);
    if (state.active === review.id) renderWorkspace();
  }
}

function openIntake(parent = null) {
  intakeParent = parent?.id ? parent : null;
  const form = get('intake-form');
  form.reset();
  for (const field of form.querySelectorAll('[data-filename]')) field.textContent = field.dataset.original;
  get('intake-title').textContent = intakeParent ? 'Review a revised photo' : 'Start a menu photo review';
  for (const name of ['item', 'merchant', 'catalogId', 'included']) {
    form.elements[name].value = intakeParent?.[name] ?? '';
    form.elements[name].readOnly = Boolean(intakeParent) && name !== 'included';
  }
  if (intakeParent?.reference) {
    form.elements.reference.closest('[data-drop]').querySelector('[data-filename]').textContent = 'Original carried over. Choose a newer reference if needed.';
  }
  get('intake-error').hidden = true;
  get('intake-dialog').showModal();
}

function dialogError(id, message) {
  get(id).textContent = message;
  get(id).hidden = !message;
}

async function startIntake(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const send = form.querySelector('[type=submit]');
  send.disabled = true;
  dialogError('intake-error', '');
  try {
    const [reference, draft] = await Promise.all([prepare(form.elements.reference.files[0]), prepare(form.elements.draft.files[0])]);
    await submit({ item: form.elements.item.value, merchant: form.elements.merchant.value,
      catalogId: form.elements.catalogId.value, included: form.elements.included.value, reference, draft, supersedes: intakeParent?.id });
    get('intake-dialog').close();
  } catch (error) { dialogError('intake-error', error.message); }
  finally { send.disabled = false; }
}

function openDecision(review, action) {
  decisionForm = { review, action };
  const changes = action === 'request-changes';
  get('decision-title').textContent = changes ? 'Request changes' : 'Approve the flagged draft';
  get('decision-explainer').textContent = changes ? 'Save a note you can send to the merchant.' : 'Record what you verified before clearing this draft.';
  get('decision-label').textContent = changes ? 'Note for the merchant' : 'Approval reason';
  get('decision-submit').textContent = changes ? 'Save change request' : 'Approve with note';
  const findings = review.check?.alerts.filter(alert => ['bowl', 'ingredient', 'count'].includes(alert.kind)) ?? [];
  get('decision-note').value = changes ? (review.reference ?
    findings.length ? 'Please check these details against what is served: ' + findings.map(finding => finding.label.toLowerCase()).join(', ') +
      '. Upload a corrected photo or confirm what comes with this order.' : 'Please check the highlighted areas against the original and upload a photo that shows the same dish, portion, and sides.' :
    'Please provide an unedited camera photo of this exact dish and portion.') : '';
  dialogError('decision-error', '');
  get('decision-dialog').showModal();
}

async function submitDecision(event) {
  event.preventDefault();
  const { review, action } = decisionForm;
  const send = get('decision-submit');
  send.disabled = true;
  try {
    const saved = await commit(review, action, { note: get('decision-note').value });
    if (saved) get('decision-dialog').close();
    else dialogError('decision-error', get('notice').textContent || 'This decision could not be saved.');
  } finally { send.disabled = false; }
}

function showFeedback() {
  const counts = { confirmed: 0, dismissed: 0, uncertain: 0 };
  const real = state.reviews.filter(review => !review.sample);
  for (const review of real) for (const value of Object.values(review.feedback)) counts[value]++;
  const grid = element('div', 'feedback-grid');
  for (const [key, title] of [['confirmed', 'Confirmed changes'], ['dismissed', 'False alarms'], ['uncertain', 'Uncertain']]) {
    const tile = element('div');
    tile.append(element('b', '', counts[key]), element('span', '', title));
    grid.append(tile);
  }
  const report = element('p', 'finding-extra', 'These totals cover labeled findings only. Measure missed changes with independently labeled review pairs in the evaluation lab.');
  const exportLink = button('Export feedback CSV', 'link-button', () => {
    const cell = value => {
      const text = String(value ?? '');
      const safe = /^[=+\-@\t\r\n]/.test(text) ? "'" + text : text;
      return '"' + safe.replace(/"/g, '""') + '"';
    };
    const rows = [['review_id', 'catalog_id', 'finding', 'label', 'decision']];
    for (const review of real) {
      for (const [index, value] of Object.entries(review.feedback)) {
        rows.push([review.id, review.catalogId, review.check?.alerts[index]?.label, value, review.decision?.action]);
      }
    }
    const report = URL.createObjectURL(new Blob([rows.map(row => row.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    const anchor = link('Feedback CSV', report, '');
    anchor.download = 'photo-review-feedback.csv';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(report), 1000);
  });
  get('feedback-content').replaceChildren(grid, report, exportLink);
  get('feedback-dialog').showModal();
}

document.querySelectorAll('[data-filter]').forEach(button => button.addEventListener('click', () => setFilter(button.dataset.filter)));
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => button.closest('dialog').close()));
get('new-review').addEventListener('click', openIntake);
get('refresh-queue').addEventListener('click', async event => {
  const control = event.currentTarget;
  control.disabled = true;
  try {
    const { reviews } = await request(base);
    for (const review of reviews.toReversed()) replace(review);
    notice('Review queue refreshed.');
    choose(current()?.id ?? visibleRecords()[0]?.id ?? '');
  } catch (error) { notice(error.message); }
  finally { control.disabled = false; }
});
get('feedback-open').addEventListener('click', showFeedback);
get('intake-form').addEventListener('submit', startIntake);
get('decision-form').addEventListener('submit', submitDecision);
get('queue-search').addEventListener('input', event => { state.query = event.target.value.trim(); renderQueue(); });
for (const target of get('intake-form').querySelectorAll('[data-drop]')) {
  const input = target.querySelector('input');
  const filename = target.querySelector('[data-filename]');
  filename.dataset.original = filename.textContent;
  const refresh = () => { filename.textContent = input.files[0]?.name ?? filename.dataset.original; };
  input.addEventListener('change', refresh);
  target.addEventListener('dragover', event => { event.preventDefault(); target.classList.add('dragging'); });
  target.addEventListener('dragleave', () => target.classList.remove('dragging'));
  target.addEventListener('drop', event => {
    event.preventDefault();
    target.classList.remove('dragging');
    if (!event.dataTransfer.files[0]) return;
    const files = new DataTransfer();
    files.items.add(event.dataTransfer.files[0]);
    input.files = files.files;
    refresh();
  });
}

try {
  const { reviews } = await request(base);
  state.reviews = reviews;
  state.initialized = true;
  const selected = location.hash.slice(1);
  choose(reviews.some(row => row.id === selected) ? selected : (reviews[0]?.id ?? ''));
} catch (error) {
  state.initialized = true;
  renderQueue();
  renderWorkspace();
  notice(error.message);
}
