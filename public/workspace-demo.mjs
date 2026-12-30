import { demoPair } from './demo.mjs';
import { blobFromCanvas, canvas, readPhoto } from './images.mjs';

function round(context, x, y, w, h, r, fill) {
  context.beginPath(); context.roundRect(x, y, w, h, r); context.fillStyle = fill; context.fill();
}

function condiment(ctx, x, y, colors) {
  ctx.save();
  ctx.shadowColor = '#332b2580'; ctx.shadowBlur = 27; ctx.shadowOffsetY = 11;
  const rim = ctx.createLinearGradient(x - 46, y - 46, x + 46, y + 50);
  rim.addColorStop(0, '#f7f2e3'); rim.addColorStop(.42, '#e3d5bb'); rim.addColorStop(1, '#a89071');
  ctx.fillStyle = rim; ctx.beginPath(); ctx.arc(x, y, 48, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  const fill = ctx.createRadialGradient(x - 11, y - 10, 3, x, y, 39);
  fill.addColorStop(0, colors[0]); fill.addColorStop(1, colors[1]);
  ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, 39, 0, Math.PI * 2); ctx.fill();
  for (let i = 0; i < 120; i++) {
    const angle = i * 2.39996, radius = Math.sqrt(i / 120) * 36;
    ctx.fillStyle = i % 5 ? '#23110825' : '#f2db9e85';
    ctx.beginPath(); ctx.ellipse(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, .8 + i % 3 * .7, .8, angle, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

async function fixture(surface, name) { return readPhoto(await blobFromCanvas(surface), name, true); }

export async function makeMenuSample() {
  try {
    const response = await fetch('/sample-meal.png');
    if (!response.ok) throw new Error('Photo fixture unavailable');
    const reference = await readPhoto(await response.blob(), 'Sample reference.png', true);
    const { surface, context } = canvas(reference.width, reference.height, reference.image);
    const scale = reference.width / 900;
    context.scale(scale, scale);
    const center = reference.height / scale / 2;
    condiment(context, 112, center + 16, ['#718b37', '#3c4a20']);
    condiment(context, 789, center + 45, ['#c45b2e', '#782a17']);
    return [reference, await fixture(surface, 'Sample edited draft.png')];
  } catch { return demoPair(); }
}

export async function makePrintedPoster(draft) {
  const { surface, context } = canvas(960, 610);
  context.fillStyle = '#173a30'; context.fillRect(0, 0, 960, 610);
  round(context, 28, 28, 904, 554, 21, '#285449');
  const w = 554, h = 353;
  const x = 352, y = 127;
  context.save(); context.beginPath(); context.roundRect(x, y, w, h, 17); context.clip();
  context.drawImage(draft.image, x, y, w, h); context.restore();
  context.fillStyle = '#a6e6ba'; context.font = 'bold 27px Segoe UI'; context.fillText('SAMPLE KITCHEN', 57, 119);
  context.fillStyle = '#ffefd1'; context.font = 'bold 63px Georgia';
  context.fillText('Grilled', 57, 220); context.fillText('rice', 57, 291); context.fillText('platter', 57, 362);
  context.fillStyle = '#d5e7d7'; context.font = '26px Segoe UI'; context.fillText('PANAJI', 57, 488);
  return fixture(surface, 'Sample printed menu.png');
}

export async function makeEventPoster() {
  const { surface, context: ctx } = canvas(960, 660);
  const sky = ctx.createLinearGradient(0, 0, 0, 660);
  sky.addColorStop(0, '#14262f'); sky.addColorStop(.61, '#87565f'); sky.addColorStop(1, '#f89261');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, 960, 660);
  ctx.fillStyle = '#f2ac73'; ctx.beginPath(); ctx.arc(772, 398, 128, 0, 2 * Math.PI); ctx.fill();
  ctx.fillStyle = '#1c3735'; ctx.fillRect(0, 519, 960, 141);
  ctx.beginPath(); ctx.moveTo(38, 501); ctx.lineTo(260, 370); ctx.lineTo(492, 501); ctx.closePath(); ctx.fill();
  ctx.fillRect(81, 500, 11, 85); ctx.fillRect(426, 499, 11, 85);
  for (let x = 121; x <= 370; x += 66) { round(ctx, x, 532, 46, 10, 2, '#eed0a2'); round(ctx, x + 12, 542, 7, 18, 0, '#eed0a2'); }
  ctx.fillStyle = '#ffd79e'; ctx.font = 'bold 29px Segoe UI'; ctx.fillText('A SATURDAY EVENING MARKET', 55, 74);
  ctx.fillStyle = '#fff2d7'; ctx.font = 'bold 100px Georgia'; ctx.fillText('Courtyard', 48, 189); ctx.fillText('Sessions', 48, 296);
  ctx.fillStyle = '#ffce93'; ctx.font = 'bold 30px Segoe UI'; ctx.fillText('FOOD  /  MUSIC  /  COVERED SEATING', 48, 618);
  return fixture(surface, 'Example event poster.png');
}
