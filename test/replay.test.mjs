import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { signs } from '../public/gallery.mjs';
import { compareBurger } from '../public/burger-state.mjs';

const demo = file => readFile(new URL('../samples/demo/' + file, import.meta.url));

test('the offline walkthrough has the exact photos its saved observations refer to', async () => {
  for (const file of ['burger.json', 'results.json']) {
    const observations = JSON.parse(await demo(file));
    for (const [name, observation] of Object.entries(observations)) {
      const digest = createHash('sha256').update(await demo(name)).digest('hex');
      assert.equal(observation.hash, digest, name);
    }
    if (file === 'burger.json') {
      const differences = name => compareBurger(observations[name], observations['meal.png']).map(f => f.label);
      assert.deepEqual(differences('ad.jpg'), ['Fries', 'Onion rings', 'Milkshake']);
      assert.deepEqual(differences('replacement.png'), ['Fries', 'Patty looks different']);
    }
  }
});

test('the public carousel needs no private gallery assets', async () => {
  assert.equal(signs.length, 5);
  for (const [, , alt, src] of signs) {
    assert.ok(alt);
    const base = src.startsWith('/demo/') ? '../samples' : '../public';
    assert.ok((await readFile(new URL(base + src, import.meta.url))).length);
  }
});
