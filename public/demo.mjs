import { blobFromCanvas, canvas, readPhoto } from './images.mjs';

function texture(seed) {
  return () => ((seed = Math.imul(1664525, seed) + 1013904223 | 0) >>> 0) / 4294967296;
}

function ellipse(ctx, x, y, rx, ry, color, angle = 0) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2); ctx.fill();
}

function bowl(ctx, x, y, sauce) {
  ellipse(ctx, x + 5, y + 7, 46, 38, '#33201233');
  ellipse(ctx, x, y, 44, 37, '#322c29');
  ellipse(ctx, x, y - 4, 39, 31, '#e3d5c2');
  ellipse(ctx, x, y - 4, 34, 27, sauce);
  ellipse(ctx, x - 8, y - 12, 19, 8, '#ffffff22', -0.24);
}

function makeMeal(edited) {
  const { surface, context: ctx } = canvas(800, 520);
  const rand = texture(84);
  const shading = ctx.createLinearGradient(0, 0, 800, 520);
  shading.addColorStop(0, edited ? '#827167' : '#a69d8b');
  shading.addColorStop(1, edited ? '#53473f' : '#786f61');
  ctx.fillStyle = shading; ctx.fillRect(0, 0, 800, 520);
  for (let i = 0; i < 3500; i++) ellipse(ctx, rand() * 800, rand() * 520, 1.8, 0.7, rand() > 0.5 ? '#faf2de30' : '#2a211c21', -0.2);

  ctx.shadowColor = '#27180760'; ctx.shadowOffsetY = 10; ctx.shadowBlur = 24;
  ctx.fillStyle = '#e9d1a2'; ctx.beginPath(); ctx.roundRect(166, 50, 468, 420, 36); ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.fillStyle = '#b18259'; ctx.beginPath(); ctx.roundRect(181, 65, 438, 390, 27); ctx.fill();
  ctx.fillStyle = '#e7cfa8'; ctx.beginPath(); ctx.roundRect(190, 74, 420, 372, 25); ctx.fill();
  ellipse(ctx, 333, 302, 129, 127, '#ac8056');
  ellipse(ctx, 333, 299, 122, 120, '#56392a');
  ellipse(ctx, 333, 291, 112, 109, '#b98a55');
  for (let i = 0; i < 1450; i++) {
    const angle = rand() * Math.PI * 2, distance = Math.sqrt(rand());
    const tone = Math.floor(rand() * 4);
    ellipse(ctx, 333 + Math.cos(angle) * distance * 107, 291 + Math.sin(angle) * distance * 104,
      3 + rand() * 4, 0.8 + rand(), ['#fcdf9b', '#e8be71', '#f1ce8a', '#8d502e'][tone], angle * 2);
  }
  for (const [x, y, rotation] of [[492, 225, -0.3], [546, 216, 0.35], [523, 270, -0.23], [561, 311, 0.3], [487, 324, 0.3], [528, 373, -0.45]]) {
    ellipse(ctx, x + 3, y + 5, 30, 23, '#9f5838', rotation);
    ellipse(ctx, x, y, 29, 22, '#bc542d', rotation);
    ellipse(ctx, x - 7, y - 5, 15, 10, '#e88c49', rotation);
    for (let i = 0; i < 19; i++) ellipse(ctx, x + (rand() - 0.5) * 34, y + (rand() - 0.5) * 22, 1.7, 1, '#6c3024', rotation);
  }
  for (const [x, color] of [[258, '#aa482c'], [374, '#4e7744']]) {
    ellipse(ctx, x, 128, 47, 39, '#ac8056');
    ellipse(ctx, x, 131, 38, 28, color);
    ellipse(ctx, x - 5, 121, 23, 8, '#ffffff24');
  }
  if (edited) {
    bowl(ctx, 91, 278, '#507649');
    bowl(ctx, 705, 330, '#ae4729');
  }
  return surface;
}

export async function demoPair() {
  return Promise.all([false, true].map(async edited =>
    readPhoto(await blobFromCanvas(makeMeal(edited)), edited ? 'Illustrated draft.png' : 'Illustrated reference.png', true)));
}
