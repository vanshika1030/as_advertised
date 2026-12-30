import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateReview } from '../review-state.mjs';

const time = '2026-01-01T08:00:00.000Z';
const reference = { name: 'Original.jpg', type: 'image/jpeg', size: 900 };
const open = { status: 'open', revision: 1, reference, check: null, feedback: {} };
const check = { status: 'review', alerts: [{ label: 'Green sauce bowl' }] };

test('approval requires a completed comparison, and retaining a flagged draft requires a reason', () => {
  assert.throws(() => updateReview(open, { revision: 1, action: 'approve-draft' }, time), { status: 409 });
  const ready = updateReview(open, { revision: 1, action: 'record-check', check }, time);
  assert.throws(() => updateReview(ready, { revision: 2, action: 'approve-draft' }, time), { status: 400 });
  const saved = updateReview(ready, { revision: 2, action: 'approve-original' }, time);
  assert.deepEqual(saved.decision, { action: 'approve-original', source: 'reference', note: '', at: time });
  assert.throws(() => updateReview(saved, { revision: 2, action: 'approve-draft', note: 'Confirmed' }, time), { status: 409 });
  assert.throws(() => updateReview(saved, { revision: 3, action: 'request-changes', note: 'Different size' }, time), { status: 409 });
  const labeled = updateReview(saved, { revision: 3, action: 'label-finding', index: 0, label: 'confirmed' }, time);
  assert.deepEqual(labeled.feedback, { 0: 'confirmed' });
  assert.deepEqual(labeled.decision, saved.decision);
});

test('a missing original routes to a written change request or accepts a reference for rechecking', () => {
  const missing = { ...open, reference: null };
  assert.throws(() => updateReview(missing, { revision: 1, action: 'approve-original' }, time), { status: 409 });
  assert.throws(() => updateReview(missing, { revision: 1, action: 'request-changes', note: ' ' }, time), { status: 400 });
  const requested = updateReview(missing, { revision: 1, action: 'request-changes', note: ' Add the original photo. ' }, time);
  assert.equal(requested.status, 'changes');
  assert.equal(requested.decision.note, 'Add the original photo.');
  const attached = updateReview(missing, { revision: 1, action: 'attach-reference', reference }, time);
  assert.equal(attached.reference, reference);
  assert.equal(attached.status, 'open');
  assert.throws(() => updateReview(attached, { revision: 1, action: 'attach-reference', reference }, time), { status: 409 });
});
