import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { ReviewError, updateReview } from './review-state.mjs';

const directory = resolve(process.env.AS_ADVERTISED_DATA_DIR || resolve(tmpdir(), 'as-advertised-reviews'));
const imageLimit = 15 * 1024 * 1024;
const queues = new Map();
const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const reviewId = new RegExp('^' + uuid + '$');
const route = new RegExp('^/api/reviews(?:/(' + uuid + ')(?:/(reference|draft|approved-image|evidence))?)?$');

const path = (id, suffix) => resolve(directory, id + suffix);

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function writeRecord(record) {
  const temporary = path(record.id, '.' + randomUUID() + '.tmp');
  try {
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: 'wx' });
    await rename(temporary, path(record.id, '.json'));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function byId(id) {
  try { return JSON.parse(await readFile(path(id, '.json'), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') throw new ReviewError(404, 'Review unavailable.'); throw error; }
}

export async function readJson(req, limit = imageLimit * 3) {
  const buffers = [];
  let length = 0;
  for await (const buffer of req) {
    length += buffer.length;
    if (length > limit) throw new ReviewError(413, 'Request is too large. Each photo must be under 15 MB.');
    buffers.push(buffer);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(buffers)); }
  catch { throw new ReviewError(400, 'Send a valid JSON object.'); }
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new ReviewError(400, 'Send a valid JSON object.');
  return value;
}

function field(value, label, limit, required = false) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if ((required && !clean) || clean.length > limit) {
    throw new ReviewError(400, `${label} must ${required ? 'contain 1 to' : 'contain up to'} ${limit} characters.`);
  }
  return clean;
}

export function photo(input) {
  const match = typeof input?.data === 'string' && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(input.data);
  if (!match) throw new ReviewError(400, 'Choose a JPEG, PNG, or WebP image.');
  const [, type, base64] = match;
  const bytes = Buffer.from(base64, 'base64');
  const supported = type === 'image/jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])) :
    type === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) :
      bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (!supported || bytes.length < 24 || bytes.length > imageLimit) throw new ReviewError(400, 'Choose a supported, readable image under 15 MB.');
  return { bytes, meta: { type, size: bytes.length, name: field(input.name, 'File name', 240) || 'Photo.' + extension[type] } };
}

export function cleanCheck(check) {
  if (typeof check?.version !== 'string' || !['review', 'quiet', 'needs-reference'].includes(check.status) ||
    !['quiet', 'flagged', 'unclear'].includes(check.alignment?.status) || !Array.isArray(check.alerts) || check.alerts.length > 80) {
    throw new ReviewError(400, 'A completed photo comparison is required.');
  }
  const alerts = check.alerts.map(item => {
    if (!['bowl', 'ingredient', 'region', 'count', 'color'].includes(item?.kind) || !Array.isArray(item.boxes) || item.boxes.length > 100) {
      throw new ReviewError(400, 'Comparison contained invalid findings.');
    }
    const boxes = item.boxes.map(box => {
      const { x, y, width, height } = box ?? {};
      if (![x, y, width, height].every(value => Number.isFinite(value) && value >= -0.1 && value <= 1.2)) {
        throw new ReviewError(400, 'Comparison contained invalid regions.');
      }
      return { x, y, width, height };
    });
    return { kind: item.kind, label: field(item.label, 'Finding', 200, true), detail: field(item.detail, 'Finding detail', 400), boxes };
  });
  if ((check.status === 'review') !== Boolean(alerts.length)) throw new ReviewError(400, 'Finding status did not match the comparison.');
  return { version: field(check.version, 'Version', 80, true), status: check.status, alerts,
    alignment: { status: check.alignment.status, score: Number.isFinite(check.alignment.score) ? check.alignment.score : null },
    detectorAvailable: check.detectorAvailable === true };
}

async function create(input) {
  const id = randomUUID(), now = new Date().toISOString();
  const supersedes = field(input.supersedes, 'Previous review', 36);
  if (supersedes && !reviewId.test(supersedes)) throw new ReviewError(400, 'Previous review ID is invalid.');
  const parent = supersedes ? await byId(supersedes) : null;
  if (parent && parent.status !== 'changes') throw new ReviewError(409, 'Only a change request can be resubmitted.');
  const merchant = field(input.merchant, 'Merchant', 100, true);
  const item = field(input.item, 'Menu item', 100, true);
  const catalogId = field(input.catalogId, 'Catalog ID', 100);
  const included = field(input.included, 'What comes with the order', 500);
  if (parent && (merchant !== parent.merchant || item !== parent.item || catalogId !== parent.catalogId)) {
    throw new ReviewError(400, 'A revision must use the same merchant, item, and catalog ID.');
  }
  const draft = photo(input.draft);
  const reference = input.reference ? photo(input.reference) : parent?.reference ?
    { meta: parent.reference, bytes: await readFile(path(parent.id, '.reference')) } : null;
  const record = { id, revision: 1, merchant, item, catalogId, included, supersedes: parent?.id ?? null, sample: parent?.sample ?? (input.sample === true),
    createdAt: now, updatedAt: now, status: 'open', check: null, decision: null, feedback: {},
    draft: draft.meta, reference: reference?.meta ?? null };
  try {
    await writeFile(path(id, '.draft'), draft.bytes, { mode: 0o600, flag: 'wx' });
    if (reference) await writeFile(path(id, '.reference'), reference.bytes, { mode: 0o600, flag: 'wx' });
    await writeRecord(record);
  } catch (error) {
    await Promise.allSettled(['.draft', '.reference'].map(suffix => unlink(path(id, suffix))));
    throw error;
  }
  return record;
}

function mutate(id, input) {
  const previous = queues.get(id) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    const record = await byId(id);
    if (input.action === 'record-check') input.check = cleanCheck(input.check);
    const reference = input.action === 'attach-reference' ? photo(input.photo) : null;
    if (reference) input.reference = reference.meta;
    const updated = updateReview(record, input);
    if (reference) await writeFile(path(id, '.reference'), reference.bytes, { mode: 0o600 });
    try { await writeRecord(updated); }
    catch (error) { if (reference) await unlink(path(id, '.reference')).catch(() => {}); throw error; }
    return updated;
  });
  queues.set(id, task);
  const release = () => { if (queues.get(id) === task) queues.delete(id); };
  void task.then(release, release);
  return task;
}

export async function handleReviews(req, res, pathname, origins) {
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  try {
    const match = route.exec(pathname);
    if (!match) throw new ReviewError(404, 'Review route unavailable.');
    const [, id, asset] = match;
    const write = req.method === 'POST' || req.method === 'PATCH';
    if (write && ((req.headers.origin && !origins.includes(req.headers.origin)) ||
      !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? ''))) {
      throw new ReviewError(403, 'Open the local review desk or use the local JSON API.');
    }
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (req.method === 'POST' && !id) return json(res, 201, await create(await readJson(req)));
    if (req.method === 'PATCH' && id && !asset) return json(res, 200, await mutate(id, await readJson(req)));
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new ReviewError(405, 'Method unavailable.');
    if (!id) {
      const names = (await readdir(directory)).filter(name => new RegExp('^' + uuid + '\\.json$').test(name));
      const records = await Promise.all(names.map(name => byId(name.slice(0, -5))));
      return json(res, 200, { reviews: records.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
    }
    const record = await byId(id);
    if (!asset) return json(res, 200, record);
    if (asset === 'evidence') {
      res.setHeader('Content-Disposition', 'attachment; filename="photo-review-' + id + '.json"');
      return json(res, 200, { ...record, approvedImage: record.status === 'approved' ? '/api/reviews/' + id + '/approved-image' : null });
    }
    const side = asset === 'approved-image' ? record.decision?.source : asset;
    if (!side || !record[side]) throw new ReviewError(404, 'This photo is unavailable.');
    const image = record[side];
    if (asset === 'approved-image') {
      res.setHeader('Content-Disposition', 'attachment; filename="approved-menu-photo.' + extension[image.type] + '"');
    }
    res.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': image.type, 'Content-Length': image.size });
    if (req.method === 'HEAD') return res.end();
    createReadStream(path(id, '.' + side)).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    if (res.headersSent) return res.destroy();
    return json(res, error.status || 500, { error: error.status ? error.message : 'The local review could not be saved or opened.' });
  }
}
