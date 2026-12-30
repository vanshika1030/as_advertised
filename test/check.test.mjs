import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localColors } from '../public/check.mjs';

const width = 112, height = 84;
function pixels(colorPatch, cast = 0) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const altered = colorPatch && x >= 28 && x < 42 && y >= 28 && y < 42;
      data.set(altered ? [220 + cast, 48, 30, 255] : [82 + cast, 118, 65, 255], offset);
    }
  }
  return data;
}

test('a local sauce-color change is surfaced despite a global color cast', () => {
  const regions = localColors(pixels(false), pixels(true, 20), width, height);
  assert.deepEqual(regions, [{ x: 0.25, y: 2 / 6, width: 1 / 8, height: 1 / 6 }]);
});

test('a uniform color cast does not look like a local sauce change', () => {
  assert.deepEqual(localColors(pixels(false), pixels(false, 36), width, height), []);
});
