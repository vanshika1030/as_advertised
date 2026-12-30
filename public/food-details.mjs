function components(mask, width, height) {
  const result = [];
  const queue = new Int32Array(mask.length);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    let left = width, right = 0, top = height, bottom = 0, size = 1, perimeter = 0;
    queue[0] = start;
    mask[start] = 0;
    const visit = index => {
      if (mask[index] === 1) {
        mask[index] = 0;
        queue[size++] = index;
      }
    };
    for (let next = 0; next < size; next++) {
      const index = queue[next];
      const x = index % width, y = Math.floor(index / width);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      if (x > 0) visit(index - 1);
      if (x + 1 < width) visit(index + 1);
      if (y > 0) visit(index - width);
      if (y + 1 < height) visit(index + width);
    }
    for (let next = 0; next < size; next++) {
      const index = queue[next];
      const x = index % width, y = Math.floor(index / width);
      mask[index] = 2;
      perimeter += 4;
      if (x > 0 && mask[index - 1] === 2) perimeter -= 2;
      if (x + 1 < width && mask[index + 1] === 2) perimeter -= 2;
      if (y > 0 && mask[index - width] === 2) perimeter -= 2;
      if (y + 1 < height && mask[index + width] === 2) perimeter -= 2;
    }
    for (let next = 0; next < size; next++) mask[queue[next]] = 0;
    const w = right - left + 1, h = bottom - top + 1;
    result.push({ x: left, y: top, w, h, size, fill: size / (w * h),
      roundness: 4 * Math.PI * size / perimeter ** 2 });
  }
  return result;
}

function colors(data, width, height) {
  const green = new Uint8Array(width * height);
  const red = new Uint8Array(green.length);
  const rice = new Uint8Array(green.length);
  for (let i = 0; i < green.length; i++) {
    const p = i * 4;
    const r = data[p], g = data[p + 1], b = data[p + 2];
    green[i] = g > 52 && g > 1.06 * r && b < 0.66 * g;
    red[i] = r > 108 && r > 1.55 * g && b < 0.56 * r;
    rice[i] = r > 108 && r > 1.045 * g && r < 1.53 * g && b < 0.85 * g;
  }
  return { green, red, rice };
}

function ringFraction(region, radii, count, match) {
  const cx = region.x + (region.w - 1) / 2, cy = region.y + (region.h - 1) / 2;
  let matched = 0;
  for (const radius of radii) {
    for (let point = 0; point < count; point++) {
      const angle = point * 2 * Math.PI / count;
      matched += match(Math.round(cx + radius * Math.cos(angle) * region.w / 2),
        Math.round(cy + radius * Math.sin(angle) * region.h / 2));
    }
  }
  return matched / (radii.length * count);
}

function normalized(region, width, height, pad) {
  const x = Math.max(0, region.x - region.w * pad), y = Math.max(0, region.y - region.h * pad);
  const right = Math.min(width, region.x + region.w * (1 + pad));
  const bottom = Math.min(height, region.y + region.h * (1 + pad));
  return { x: x / width, y: y / height, width: (right - x) / width, height: (bottom - y) / height };
}

export function findFoodDetails({ data, width, height }) {
  const shortSide = Math.min(width, height);
  const masks = colors(data, width, height);
  const green = components(masks.green, width, height);
  const red = components(masks.red, width, height);
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height;
  const dark = (x, y) => {
    if (!inside(x, y)) return false;
    const p = 4 * (y * width + x);
    const max = Math.max(data[p], data[p + 1], data[p + 2]);
    const min = Math.min(data[p], data[p + 1], data[p + 2]);
    return max < 108 && max - min < 43;
  };
  const rice = (x, y) => inside(x, y) && masks.rice[y * width + x] === 1;
  const bowls = [['Green', green], ['Red', red]].flatMap(([color, regions]) =>
    regions.filter(region => {
      const span = Math.min(region.w, region.h);
      const aspect = region.w / region.h;
      return span >= shortSide * 0.07 && span <= shortSide * 0.44 && aspect >= 0.68 && aspect <= 1.48 &&
        region.fill >= 0.57 && region.fill <= 0.92 && ringFraction(region, [1.09, 1.21], 32, dark) >= 0.72;
    }).map(region => ({ color, box: normalized(region, width, height, 0.17) })));
  const peas = green.flatMap(region => {
    const size = Math.max(region.w, region.h);
    const aspect = region.w / region.h;
    if (size < shortSide * 0.008 || size > shortSide * 0.039 || aspect < 0.65 || aspect > 1.55 ||
      region.fill < 0.49 || region.roundness < 0.45) return [];
    const riceFraction = ringFraction(region, [1.55, 2.2, 2.85], 16, rice);
    return riceFraction >= 0.64 ? [{ region, riceFraction }] : [];
  }).sort((a, b) => b.riceFraction + b.region.roundness - a.riceFraction - a.region.roundness)
    .map(({ region }) => normalized(region, width, height, 0.32));
  return { bowls, peas };
}

export function compareFoodDetails(reference, draft) {
  const first = findFoodDetails(reference), second = findFoodDetails(draft);
  const alerts = [];
  for (const color of ['Green', 'Red']) {
    const before = first.bowls.filter(bowl => bowl.color === color);
    const after = second.bowls.filter(bowl => bowl.color === color);
    if (after.length <= before.length) continue;
    alerts.push({ kind: 'bowl', label: color + ' sauce bowl', detail: before.length ?
      `${before.length} bowl-shaped regions in the original, ${after.length} in the draft.` :
      'Visible in the draft. No matching bowl-shaped region in the original.',
    boxes: after.map(bowl => bowl.box) });
  }
  if (second.peas.length >= first.peas.length + 3 && second.peas.length >= 2 * first.peas.length) {
    alerts.push({ kind: 'ingredient', label: 'Pea-like spots in the rice',
      detail: `${first.peas.length} round green spots in the original, ${second.peas.length} in the draft. Confirm the ingredient.`,
      boxes: second.peas.slice(0, 6) });
  }
  return alerts;
}
