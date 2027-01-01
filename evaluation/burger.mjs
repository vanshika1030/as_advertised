import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { stopDishWorker } from '../dish-model.mjs';
import sharp from 'sharp';
import { menuApi, menuStore } from '../menu-api.mjs';

// Send requests directly through the menu handler. No socket or persisted catalog.
async function send(store, input) {
  const req = Readable.from([Buffer.from(JSON.stringify(input))]);
  req.method = 'POST';
  req.headers = { 'content-type': 'application/json', origin: 'local' };
  let output;
  const res = { setHeader() {}, end(body) { output = JSON.parse(body); } };
  await menuApi(req, res, '/api/menu', ['local'], store);
  return output;
}

async function photo(file, width) {
  let data = await readFile(new URL('../samples/demo/' + file, import.meta.url));
  if (width) data = await sharp(data).resize(width).jpeg({ quality: 85 }).toBuffer();
  const type = !width && file.endsWith('.png') ? 'png' : 'jpeg';
  return { data: 'data:image/' + type + ';base64,' + data.toString('base64') };
}

async function rejection(action, expected) {
  try { await action(); } catch (err) {
    if (expected.test(err.message)) return err.message;
    throw err; // An unavailable model is never a successful hold.
  }
  return false;
}

async function run(store, size) {
  const post = input => send(store, input);
  const ad = await photo('ad.jpg', size);
  const delivered = await photo('meal.png');
  const replacement = await photo('replacement.png');
  const { items } = await post({ action: 'ingredients', listingOnly: true, photo: ad });
  const answers = Object.fromEntries(items.map(item => [item.label, 'included']));
  const list = { action: 'list', name: 'Cheeseburger combo', restaurant: 'Harbour Kitchen', photo: ad, answers };
  const blocked = await rejection(() => post({ ...list, answers: { ...answers, Fries: 'excluded' } }),
    /Change the listing photo/);
  assert.ok(blocked, 'Explicitly excluded fries should block this listing');
  const ids = await post(list);

  // Empty client findings isolate the server-side comparison.
  const result = { version: 'test', status: 'quiet', alignment: { status: 'quiet' }, alerts: [] };
  const report = await post({ action: 'report', ...ids, code: '1042', note: 'No fries or rings',
    category: 'Missing item', result, photo: delivered, reuse: true });
  const evidence = store.catalog(false)[0].orders[0].evidence[0];
  const hold = await rejection(() => post({ action: 'preview-correction', ...ids,
    method: 'kitchen', photo: replacement }), /Replacement on hold/);
  const fixed = await post({ action: 'correct', ...ids, method: 'diner', approve: true, report: evidence.id });
  const row = { size, blocked, flags: report.flags?.map(flag => flag.label), missing: evidence.missing,
    hold, corrected: Boolean(fixed.listing), score: store.catalog(true)[0].score.count };
  assert.equal(row.score, 0, 'Unverified reports must never cast votes');
  assert.ok(row.corrected && fixed.listing !== ids.listing, 'Expected a new listing version');
  return row;
}

const rows = [];
try {
  for (const size of [null, 1200, 960, 720, 480]) {
    const store = menuStore(':memory:');
    try {
      const row = await run(store, size);
      rows.push(row);
      console.log(size ?? 'native', row.missing, { held: Boolean(row.hold), corrected: row.corrected, votes: row.score });
    } finally { store.close(); }
  }
  await writeFile(new URL('./burger-run.json', import.meta.url), JSON.stringify(rows, null, 2));
} catch (err) {
  console.error(err.message);
  if (err.status === 503) console.error('Check the Python environment and cached OpenCLIP weights. See evaluation/README.md.');
  process.exitCode = 1;
} finally {
  // Release the long-lived Python child after this one-shot command.
  stopDishWorker();
}
