import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { compareFoodDetails, findFoodDetails } from '../public/food-details.mjs';

async function decode(filename, width, recompress = false) {
  let image = sharp(fileURLToPath(new URL(filename, import.meta.url)));
  if (width) image = image.resize(width);
  if (recompress) image = sharp(await image.jpeg({ quality: 85 }).toBuffer());
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

const rows = [];
for (const width of [null, 1200, 960, 720, 480]) {
  const original = await decode('rice-original.jpg', width);
  const edit = await decode('rice-edit.png', width);
  const copy = await decode('rice-original.jpg', width, true);
  const changes = compareFoodDetails(original, edit);
  const controls = compareFoodDetails(original, copy);
  rows.push([width, findFoodDetails(original).peas.length, findFoodDetails(edit).peas.length, changes, controls]);
  console.log(width ?? 'native', changes.map(item => item.label), 'control alerts', controls.length);
}
await writeFile(new URL('./rice-run.json', import.meta.url), JSON.stringify(rows, null, 2));
