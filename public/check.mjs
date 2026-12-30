import { compareDetections } from './audit.mjs';
import { compareFoodDetails } from './food-details.mjs';
import { blobFromCanvas, canvas, objectAudit, pixelAudit, readPhoto } from './images.mjs';

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.floor(ordered.length / 2)] ?? 0;
}

// Calculate local chroma differences after subtracting the overall color cast.
export function localColors(reference, draft, width, height, shift = [0, 0]) {
  const [dx, dy] = shift;
  const measures = [];
  for (let y = 2; y < height - 2; y += 2) {
    for (let x = 2; x < width - 2; x += 2) {
      const tx = x + dx, ty = y + dy;
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const i = 4 * (y * width + x), j = 4 * (ty * width + tx);
      measures.push({ x, y, u: (draft[j] - draft[j + 1]) - (reference[i] - reference[i + 1]),
        v: (draft[j + 2] - draft[j + 1]) - (reference[i + 2] - reference[i + 1]) });
    }
  }
  const u = median(measures.map(value => value.u)), v = median(measures.map(value => value.v));
  const regional = Array.from({ length: 48 }, () => ({ changed: 0, total: 0 }));
  for (const value of measures) {
    const tile = regional[Math.min(5, Math.floor(6 * (value.y + dy) / height)) * 8 + Math.min(7, Math.floor(8 * (value.x + dx) / width))];
    tile.total++;
    if (Math.hypot(value.u - u, value.v - v) > 40) tile.changed++;
  }
  return regional.flatMap((tile, index) => tile.total >= 8 && tile.changed / tile.total >= 0.3 ? [{
    x: (index % 8) / 8, y: Math.floor(index / 8) / 6, width: 1 / 8, height: 1 / 6
  }] : []);
}

function rgbEvidence(reference, draft, spatial) {
  if (spatial.status === 'unclear' || spatial.score < 0.78) return [];
  const { width, height, shift } = spatial;
  const data = photo => canvas(width, height, photo.image).context.getImageData(0, 0, width, height).data;
  return localColors(data(reference), data(draft), width, height, shift);
}

export async function cropPhoto(photo, region) {
  const x = Math.round(region.x * photo.width), y = Math.round(region.y * photo.height);
  const width = Math.round(region.width * photo.width), height = Math.round(region.height * photo.height);
  if (width < 48 || height < 48) throw new Error('Select a larger food photo area.');
  const { surface, context } = canvas(width, height);
  context.drawImage(photo.image, x, y, width, height, 0, 0, width, height);
  return readPhoto(await blobFromCanvas(surface), photo.name, photo.demo);
}

export async function inspectListing(reference, draft) {
  const spatial = pixelAudit(reference, draft);
  const color = rgbEvidence(reference, draft, spatial);
  const foodPixels = photo => {
    const scale = Math.min(960 / Math.max(photo.width, photo.height), 1);
    const width = Math.round(photo.width * scale), height = Math.round(photo.height * scale);
    return canvas(width, height, photo.image).context.getImageData(0, 0, width, height);
  };
  const alerts = compareFoodDetails(foodPixels(reference), foodPixels(draft));
  let objects = [];
  let detections = null;
  try {
    detections = await objectAudit(reference, draft);
    objects = compareDetections(detections.reference, detections.draft);
  } catch { /* Spatial findings are still available when the detector is offline. */ }
  for (const item of objects) {
    // The general detector is reliable enough here to suggest a vessel count for review.
    // Food-class guesses can label an unrelated mixed dish and are kept in the evaluation lab.
    if (!['bowl', 'cup', 'bottle'].includes(item.label)) continue;
    const boxes = detections.draft.filter(box => box.class === item.label).map(box => box.box);
    const label = `${item.label[0].toUpperCase()}${item.label.slice(1)} count changed`;
    alerts.push({ kind: 'count', label, detail: `${item.reference} detected in the reference · ${item.draft} in the draft`, boxes });
  }
  if (spatial.regions.length) alerts.push({ kind: 'region',
    label: `${spatial.regionCount ?? spatial.regions.length} visual ${spatial.regions.length === 1 ? 'change' : 'changes'}`,
    detail: 'Compare the highlighted areas with the original.', boxes: spatial.regions.map(item => item.draft) });
  if (color.length) alerts.push({ kind: 'color', label: 'Local color differences',
    detail: 'Highlights show visible color shifts. Confirm sauces and ingredients against the offer.', boxes: color });
  return { version: 'menu-inspection-v2', status: alerts.length ? 'review' : spatial.status === 'unclear' ? 'needs-reference' : 'quiet',
    alerts, alignment: spatial, detectorAvailable: Boolean(detections) };
}

export async function restoreListing(reference, draft, region) {
  if (!region) return reference;
  const { width, height } = draft;
  const { surface, context } = canvas(width, height, draft.image);
  const x = Math.round(region.x * width), y = Math.round(region.y * height);
  const w = Math.round(region.width * width), h = Math.round(region.height * height);
  const fit = Math.min(w / reference.width, h / reference.height);
  const scaledWidth = Math.round(reference.width * fit), scaledHeight = Math.round(reference.height * fit);
  context.fillStyle = '#f4f0e8';
  context.fillRect(x, y, w, h);
  context.drawImage(reference.image, Math.round(x + (w - scaledWidth) / 2), Math.round(y + (h - scaledHeight) / 2), scaledWidth, scaledHeight);
  return readPhoto(await blobFromCanvas(surface), 'Corrected menu.png', draft.demo);
}
