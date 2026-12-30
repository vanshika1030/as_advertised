import { mkdir, rename, writeFile } from 'node:fs/promises';

const source = 'https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2/';
const target = new URL('../.model/', import.meta.url);
await mkdir(target, { recursive: true });

async function download(name) {
  const response = await fetch(`${source}${name}`, { redirect: 'error', signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error(`Download failed for ${name} (HTTP ${response.status}).`);
  return Buffer.from(await response.arrayBuffer());
}

const manifest = await download('model.json');
const parts = JSON.parse(manifest).weightsManifest.flatMap(group => group.paths);
if (!parts.length || parts.some(name => !/^group\d+-shard\d+of\d+(?:\.bin)?$/.test(name))) {
  throw new Error('The published model manifest contains unexpected filenames.');
}
for (const name of new Set(parts)) {
  const temporary = new URL(`${name}.download`, target);
  await writeFile(temporary, await download(name));
  await rename(temporary, new URL(name, target));
  console.log(`Saved ${name}`);
}
await writeFile(new URL('model.json.download', target), manifest);
await rename(new URL('model.json.download', target), new URL('model.json', target));
console.log('Object detector is ready for offline use.');
