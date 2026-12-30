import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareFoodDetails } from '../public/food-details.mjs';

function meal({ bowls = false, peas = false, background = [32, 30, 28] } = {}) {
  const width = 360, height = 270;
  const data = new Uint8ClampedArray(width * height * 4);
  const pixel = (x, y, [r, g, b]) => data.set([r, g, b, 255], 4 * (y * width + x));
  const ellipse = (cx, cy, rx, ry, color) => {
    for (let y = cy - ry; y <= cy + ry; y++) {
      for (let x = cx - rx; x <= cx + rx; x++) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) pixel(x, y, color);
      }
    }
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) pixel(x, y, background);
  }
  ellipse(180, 130, 81, 52, [226, 190, 117]);
  ellipse(180, 45, 36, 29, [228, 228, 228]);
  ellipse(180, 45, 22, 21, [130, 153, 32]);
  ellipse(196, 143, 14, 3, [68, 114, 34]);
  ellipse(320, 210, 3, 3, [71, 128, 24]);
  if (bowls) {
    ellipse(55, 150, 24, 23, [16, 17, 17]);
    ellipse(55, 150, 19, 18, [130, 153, 32]);
    ellipse(305, 150, 24, 23, [16, 17, 17]);
    ellipse(305, 150, 19, 18, [208, 62, 28]);
  }
  if (peas) {
    for (const [x, y] of [[143, 124], [172, 157], [207, 119], [225, 144]]) {
      ellipse(x, y, 3, 3, [71, 128, 24]);
    }
  }
  return { data, width, height };
}

test('two standalone sauce bowls and pea-like spots are localized even when the table changes', () => {
  const reference = meal({ background: [138, 140, 143] });
  const draft = meal({ bowls: true, peas: true });
  const findings = compareFoodDetails(reference, draft);
  assert.deepEqual(findings.map(item => item.kind), ['bowl', 'bowl', 'ingredient']);
  assert.ok(findings[0].boxes[0].x < 0.2);
  assert.ok(findings[1].boxes[0].x > 0.7);
  assert.equal(findings[2].boxes.length, 4);
  assert.ok(findings[2].boxes.every(box => box.y > 0.4 && box.y < 0.6));
  assert.deepEqual(compareFoodDetails(draft, draft), []);
  assert.deepEqual(compareFoodDetails(reference, meal()), []);
});
