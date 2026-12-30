import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCounts, compareDetections, comparePixels, scoreCases } from '../public/audit.mjs';

const width = 120, height = 96;

function frame({ offset = 0, bowl = false } = {}) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const base = ((x >> 2) + 2 * (y >> 2)) % 3 * 38 + 90 + offset;
      const i = (y * width + x) * 4;
      const added = bowl && (x - 88) ** 2 + (y - 59) ** 2 < 15 ** 2;
      data.set(added ? [160, 20, 5, 255] : [base, base - 8, base - 15, 255], i);
    }
  }
  return data;
}

test('identical and evenly brightened images do not generate cosmetic flags', () => {
  for (const offset of [0, 24]) {
    const result = comparePixels(frame(), frame({ offset }), width, height);
    assert.equal(result.status, 'quiet');
    assert.deepEqual(result.regions, []);
  }
});

test('a local addition yields inspectable normalized evidence', () => {
  const result = comparePixels(frame(), frame({ bowl: true }), width, height);
  assert.equal(result.status, 'flagged');
  assert.ok(result.regions.some(({ draft }) => draft.x < 88 / width && draft.x + draft.width > 88 / width));
  for (const region of result.regions) for (const box of [region.reference, region.draft]) {
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1.000001 && box.y + box.height <= 1.000001);
  }
});

test('different framing or featureless images require review', () => {
  const flat = new Uint8ClampedArray(width * height * 4).fill(200);
  assert.equal(comparePixels(frame(), frame(), width, height, 0.24).status, 'unclear');
  assert.equal(comparePixels(flat, flat, width, height).status, 'unclear');
});

test('missing counts are unknown and preserve an explicit zero', () => {
  assert.deepEqual(compareCounts([
    { label: ' Bowl ', reference: '0', draft: '2' },
    { label: 'Cup', reference: '', draft: '0' },
    { label: 'Piece', reference: '03', draft: '3' },
    { label: '', reference: '0', draft: '1' }
  ]).map(item => [item.label, item.status]), [['Bowl', 'changed'], ['Cup', 'unclear'], ['Piece', 'same']]);
});

test('detector comparisons keep supported classes above the labeled threshold', () => {
  assert.deepEqual(compareDetections([{ class: 'bowl', score: .2 }], [
    { class: 'bowl', score: .9 }, { class: 'bowl', score: .6 }, { class: 'person', score: .99 }
  ]), [{ label: 'bowl', reference: 0, draft: 2 }]);
});

test('benchmark omits unlabeled cases and reports absent and inconclusive checks separately', () => {
  const cases = [
    { truth: 'changed', combined: 'flagged' }, { truth: 'changed', combined: 'quiet' },
    { truth: 'changed', combined: 'unclear' }, { truth: 'clean', combined: 'flagged' },
    { truth: 'clean', combined: 'quiet' }, { truth: 'unclear', combined: 'flagged' },
    { truth: 'changed', combined: 'unavailable' }
  ];
  assert.deepEqual(scoreCases(cases, 'combined'), {
    total: 5, changed: 3, clean: 2, caught: 1, falseAlarms: 1, missed: 1, unclear: 1, unavailable: 1
  });
});
