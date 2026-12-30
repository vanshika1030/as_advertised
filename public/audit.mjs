export const METHOD_VERSION = '1.1.0';
export const TRACKED_CLASSES = ['bowl', 'cup', 'bottle', 'sandwich', 'pizza', 'donut', 'cake', 'apple', 'banana', 'orange', 'carrot', 'broccoli', 'hot dog'];
export const DETECTION_THRESHOLD = 0.55;
const CELL = 12;

function channels(data, width, height) {
  const luma = new Float32Array(width * height);
  const edge = new Float32Array(width * height);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
  }
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      edge[i] = Math.min(90, Math.abs(luma[i + 1] - luma[i - 1]) + Math.abs(luma[i + width] - luma[i - width]));
    }
  }
  return { luma, edge };
}

function alignmentScore(first, second, width, height, dx, dy) {
  let dot = 0, aa = 0, bb = 0, count = 0;
  for (let y = 4; y < height - 4; y += 3) {
    for (let x = 4; x < width - 4; x += 3) {
      if (x + dx < 1 || x + dx >= width - 1 || y + dy < 1 || y + dy >= height - 1) continue;
      const a = first[y * width + x];
      const b = second[(y + dy) * width + x + dx];
      dot += a * b;
      aa += a ** 2;
      bb += b ** 2;
      count++;
    }
  }
  if (!count || aa / count < 35 || bb / count < 35) return 0;
  return dot / Math.sqrt(aa * bb);
}

function align(first, second, width, height) {
  const limit = Math.min(12, Math.max(2, Math.floor(Math.min(width, height) / 11)));
  let best = { dx: 0, dy: 0, score: alignmentScore(first, second, width, height, 0, 0) };
  const consider = (dx, dy) => {
    const score = alignmentScore(first, second, width, height, dx, dy);
    const penalty = (Math.abs(dx) + Math.abs(dy)) * 0.0006;
    if (score - penalty > best.score - (Math.abs(best.dx) + Math.abs(best.dy)) * 0.0006) best = { dx, dy, score };
  };
  for (let dy = -limit; dy <= limit; dy += 2) {
    for (let dx = -limit; dx <= limit; dx += 2) consider(dx, dy);
  }
  const peak = best;
  for (let dy = peak.dy - 1; dy <= peak.dy + 1; dy++) {
    for (let dx = peak.dx - 1; dx <= peak.dx + 1; dx++) if (Math.abs(dx) <= limit && Math.abs(dy) <= limit) consider(dx, dy);
  }
  return { ...best, boundary: Math.max(Math.abs(best.dx), Math.abs(best.dy)) === limit };
}

function median(values) {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

function changedRegions(grid, columns, rows, width, height, shift) {
  const regions = [];
  const flagged = grid.map(cell => cell.total >= 30 && cell.changed / cell.total >= 0.18);
  for (let index = 0; index < flagged.length; index++) {
    if (!flagged[index]) continue;
    flagged[index] = false;
    const queue = [index];
    let left = columns, top = rows, right = 0, bottom = 0, changed = 0;
    for (let i = 0; i < queue.length; i++) {
      const cell = queue[i];
      const x = cell % columns;
      const y = Math.floor(cell / columns);
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
      changed += grid[cell].changed;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        const next = ny * columns + nx;
        if (nx < 0 || nx >= columns || ny < 0 || ny >= rows || !flagged[next]) continue;
        flagged[next] = false;
        queue.push(next);
      }
    }
    const box = (dx, dy) => {
      const x = Math.max(0, left * CELL + dx);
      const y = Math.max(0, top * CELL + dy);
      return { x: x / width, y: y / height,
        width: (Math.min(width, right * CELL + dx) - x) / width,
        height: (Math.min(height, bottom * CELL + dy) - y) / height };
    };
    regions.push({ reference: box(0, 0), draft: box(shift.dx, shift.dy), changed });
  }
  return regions.sort((a, b) => b.changed - a.changed);
}

export function comparePixels(reference, draft, width, height, aspectGap = 0) {
  if (aspectGap > 0.13) return { status: 'unclear', reason: 'Framing differs too much for reliable alignment.', regions: [] };
  const first = channels(reference, width, height);
  const second = channels(draft, width, height);
  const shift = align(first.edge, second.edge, width, height);
  const overlap = (width - Math.abs(shift.dx)) * (height - Math.abs(shift.dy)) / (width * height);
  const metadata = { width, height, score: Number(shift.score.toFixed(3)), overlap: Number(overlap.toFixed(3)), shift: [shift.dx, shift.dy] };
  if (shift.score < 0.65 || shift.boundary) {
    return { ...metadata, status: 'unclear', reason: 'Could not align comparable detail reliably.', regions: [] };
  }

  const startX = Math.max(1, 1 - shift.dx), endX = Math.min(width - 1, width - 1 - shift.dx);
  const startY = Math.max(1, 1 - shift.dy), endY = Math.min(height - 1, height - 1 - shift.dy);
  const differences = [];
  for (let y = startY; y < endY; y += 3) {
    for (let x = startX; x < endX; x += 3) {
      const i = y * width + x;
      const j = i + shift.dy * width + shift.dx;
      differences.push(second.luma[j] - first.luma[i]);
    }
  }
  const offset = median(differences);
  const columns = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const grid = Array.from({ length: columns * rows }, () => ({ changed: 0, total: 0 }));
  let pixels = 0, changed = 0;
  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      const i = y * width + x;
      const j = i + shift.dy * width + shift.dx;
      const q = reference.subarray(i * 4, i * 4 + 3), r = draft.subarray(j * 4, j * 4 + 3);
      const chroma = Math.max(Math.abs(q[0] - q[1] - r[0] + r[1]), Math.abs(q[2] - q[1] - r[2] + r[1]));
      const light = Math.abs(second.luma[j] - first.luma[i] - offset);
      const edge = Math.abs(first.edge[i] - second.edge[j]);
      const cell = grid[Math.floor(y / CELL) * columns + Math.floor(x / CELL)];
      pixels++; cell.total++;
      if (chroma > 25 || light > 27 || (edge > 39 && light > 14)) { cell.changed++; changed++; }
    }
  }
  const regions = changedRegions(grid, columns, rows, width, height, shift);
  return { ...metadata, status: regions.length ? 'flagged' : 'quiet', regions: regions.slice(0, 20), regionCount: regions.length,
    changedFraction: Number((changed / pixels).toFixed(4)) };
}

export function compareDetections(reference, draft) {
  const counts = predictions => predictions.reduce((result, item) => {
    if (TRACKED_CLASSES.includes(item.class) && item.score >= DETECTION_THRESHOLD) result[item.class] = (result[item.class] ?? 0) + 1;
    return result;
  }, {});
  const first = counts(reference), second = counts(draft);
  return [...new Set([...Object.keys(first), ...Object.keys(second)])].sort().flatMap(label =>
    (first[label] ?? 0) === (second[label] ?? 0) ? [] : [{ label, reference: first[label] ?? 0, draft: second[label] ?? 0 }]);
}

export function compareCounts(rows) {
  return rows.filter(row => row.label.trim()).map(row => {
    const values = [row.reference, row.draft];
    const valid = value => /^\d{1,3}$/.test(value) && Number(value) <= 999;
    const status = values.every(valid) ? Number(row.reference) === Number(row.draft) ? 'same' : 'changed' : 'unclear';
    return { ...row, label: row.label.trim(), status };
  });
}

export function scoreCases(cases, key) {
  const result = { total: 0, changed: 0, clean: 0, caught: 0, falseAlarms: 0, missed: 0, unclear: 0, unavailable: 0 };
  for (const item of cases) {
    const verdict = item[key];
    if (verdict === 'unavailable') { result.unavailable++; continue; }
    if (!['changed', 'clean'].includes(item.truth)) continue;
    result.total++;
    result[item.truth]++;
    if (verdict === 'unclear') result.unclear++;
    if (item.truth === 'changed' && verdict === 'flagged') result.caught++;
    if (item.truth === 'changed' && verdict === 'quiet') result.missed++;
    if (item.truth === 'clean' && verdict === 'flagged') result.falseAlarms++;
  }
  return result;
}
