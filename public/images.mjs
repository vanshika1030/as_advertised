import { comparePixels, DETECTION_THRESHOLD, TRACKED_CLASSES } from './audit.mjs';

const LIMIT = 15 * 1024 * 1024;
let detectorWorker;
let detectorQueue = Promise.resolve();

export async function readPhoto(blob, name = blob.name || 'Image', demo = false) {
  if (!blob.size || blob.size > LIMIT) throw new Error('Choose a nonempty image under 15 MB.');
  const prefix = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const jpg = prefix[0] === 255 && prefix[1] === 216 && prefix[2] === 255;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => prefix[i] === byte);
  const webp = String.fromCharCode(...prefix).match(/^RIFF....WEBP/s);
  if (!jpg && !png && !webp) throw new Error('Choose a JPEG, PNG, or WebP photo.');
  const type = jpg ? 'image/jpeg' : png ? 'image/png' : 'image/webp';
  if (blob.type !== type) blob = new Blob([blob], { type });
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    if (image.naturalWidth < 48 || image.naturalHeight < 48) throw new Error('Each image must be at least 48 pixels in both directions.');
    if (image.naturalWidth * image.naturalHeight > 32_000_000) throw new Error('Choose an image under 32 megapixels.');
    const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return { name, demo, image, blob, url, width: image.naturalWidth, height: image.naturalHeight,
      sha256: [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('') };
  } catch (error) {
    URL.revokeObjectURL(url);
    if (error.name === 'EncodingError') throw new Error('This image could not be decoded.');
    throw error;
  }
}

export function canvas(width, height, source) {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  const context = surface.getContext('2d', { willReadFrequently: true });
  if (source) {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(source, 0, 0, width, height);
  }
  return { surface, context };
}

export function pixelAudit(reference, draft) {
  const scaled = Math.min(192 / reference.width, 192 / reference.height, 1);
  const width = Math.round(reference.width * scaled), height = Math.round(reference.height * scaled);
  if (Math.min(width, height) < 30) return { status: 'unclear', reason: 'This framing is too narrow for spatial comparison.', regions: [] };
  const getPixels = photo => canvas(width, height, photo.image).context.getImageData(0, 0, width, height).data;
  const gap = Math.abs(Math.log((reference.width / reference.height) / (draft.width / draft.height)));
  return comparePixels(getPixels(reference), getPixels(draft), width, height, gap);
}

export async function objectAudit(reference, draft) {
  const getInput = photo => {
    const scale = Math.min(640 / Math.max(photo.width, photo.height), 1);
    const width = Math.round(photo.width * scale), height = Math.round(photo.height * scale);
    return canvas(width, height, photo.image).context.getImageData(0, 0, width, height);
  };
  const first = getInput(reference), second = getInput(draft);
  const request = detectorQueue.then(() => runDetector(first, second));
  // Keep one request in flight so adjacent uploads cannot consume each other's result.
  detectorQueue = request.catch(() => {});
  return request;
}

function runDetector(first, second) {
  const worker = detectorWorker ??= new Worker('/detector-worker.js');
  return new Promise((resolve, reject) => {
    const finish = (failure, value) => {
      clearTimeout(timer);
      worker.removeEventListener('message', done);
      worker.removeEventListener('error', failed);
      if (failure) { worker.terminate(); detectorWorker = undefined; reject(failure); }
      else resolve(value);
    };
    const done = ({ data }) => finish(data.error ? new Error(data.error) : null, data);
    const failed = () => finish(new Error('The local detector worker could not start.'));
    const timer = setTimeout(() => finish(new Error('The local detector timed out.')), 90_000);
    worker.addEventListener('message', done);
    worker.addEventListener('error', failed);
    worker.postMessage({ reference: first, draft: second, threshold: DETECTION_THRESHOLD, classes: TRACKED_CLASSES }, [first.data.buffer, second.data.buffer]);
  });
}

export function toVisionJpeg(photo) {
  const ratio = Math.min(864 / Math.max(photo.width, photo.height), 1);
  return canvas(Math.round(photo.width * ratio), Math.round(photo.height * ratio), photo.image).surface.toDataURL('image/jpeg', 0.82).split(',')[1];
}

export function blobFromCanvas(surface) {
  return new Promise((resolve, reject) => surface.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not render an image.')), 'image/png'));
}

export async function replacement(reference, background, polygon) {
  const { surface, context } = canvas(reference.width, reference.height);
  if (background) {
    const scale = Math.max(reference.width / background.width, reference.height / background.height);
    const width = background.width * scale, height = background.height * scale;
    context.drawImage(background.image, (reference.width - width) / 2, (reference.height - height) / 2, width, height);
  } else {
    const gradient = context.createLinearGradient(0, 0, reference.width, reference.height);
    gradient.addColorStop(0, '#f8e6ce');
    gradient.addColorStop(1, '#d2ad82');
    context.fillStyle = gradient;
    context.fillRect(0, 0, reference.width, reference.height);
  }
  context.save();
  context.beginPath();
  polygon.forEach(([x, y], i) => context[i ? 'lineTo' : 'moveTo'](x * reference.width, y * reference.height));
  context.closePath();
  context.clip();
  context.drawImage(reference.image, 0, 0);
  context.restore();
  return readPhoto(await blobFromCanvas(surface), 'Protected foreground.png', reference.demo);
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not include an image in the evidence file.'));
    reader.readAsDataURL(blob);
  });
}
