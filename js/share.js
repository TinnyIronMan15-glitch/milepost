// Sending things out of the app: a train someone else can follow, a calendar entry, a Passport picture.
import { clockAt, dayLabel, fromStop, toStopOf, trainName, trainStatus } from './model.js';

const appUrl = () => `${location.origin}${location.pathname}`;

export function followLink(train) {
  if (!train.tripId) return '';
  const q = new URLSearchParams({ trip: train.tripId, from: fromStop(train).id, to: toStopOf(train).id });
  return `${appUrl()}#/train?${q}`;
}

const isCancel = (err) => err?.name === 'AbortError';

// Returns the words to show the person, or nothing when the phone already showed its own sheet.
export async function shareTrain(train) {
  const from = fromStop(train), to = toStopOf(train);
  const text = `${trainName(train)}, ${from.name} ${clockAt(from.dep, from.tz)} to ${to.name} ${clockAt(to.arr, to.tz)}, ${dayLabel(from.dep, from.tz)}. ${trainStatus(train).label}.`;
  const url = followLink(train);
  if (navigator.share) {
    try { await navigator.share({ title: trainName(train), text, ...(url ? { url } : {}) }); return ''; } catch (err) { if (isCancel(err)) return ''; }
  }
  try { await navigator.clipboard.writeText([text, url].filter(Boolean).join('\n')); return 'Copied. Paste it into a message.'; } catch { return 'Your phone would not share this.'; }
}

export async function shareFile(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return ''; } catch (err) { if (isCancel(err)) return ''; }
  }
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'Saved to your downloads.';
}

/* Passport picture */

const W = 1080, H = 1350, PAD = 84;
const INK = '#F3EEDF', SOFT = '#BEC5DB', BRASS = '#E0BC63', GROUND = '#0B1530', RAISED = '#142250';

function fit(ctx, text, font, size, max) {
  let s = size;
  do { ctx.font = font(s); s -= 4; } while (ctx.measureText(text).width > max && s > 24);
}

// lines: [[lat, lon], ...] per ride. figures: up to four [value, label] pairs.
export async function passportPicture({ title, distance, unit, note, figures, lines }) {
  const display = (s) => `800 ${s}px "Big Shoulders Display"`;
  const body = (s) => `500 ${s}px Barlow`;
  await Promise.all([document.fonts.load(display(100)), document.fonts.load(body(40))]);
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = GROUND; ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = INK; ctx.font = display(64); ctx.fillText(title, PAD, 136);
  ctx.fillStyle = BRASS; fit(ctx, distance, display, 290, W - PAD * 2 - 170);
  ctx.fillText(distance, PAD, 400);
  const wide = ctx.measureText(distance).width;
  ctx.fillStyle = INK; ctx.font = display(76); ctx.fillText(unit, PAD + wide + 22, 400);
  ctx.fillStyle = SOFT; ctx.font = body(40); ctx.fillText(note, PAD, 500);

  // The routes, drawn to scale in their own panel.
  const box = { x: PAD, y: 548, w: W - PAD * 2, h: 410 };
  ctx.fillStyle = RAISED; ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, 36); ctx.fill();
  const all = lines.flat();
  const lats = all.map((p) => p[0]), lons = all.map((p) => p[1]);
  const lo = (a) => a.reduce((m, v) => Math.min(m, v), Infinity), hi = (a) => a.reduce((m, v) => Math.max(m, v), -Infinity);
  const [s, n, w, e] = [lo(lats), hi(lats), lo(lons), hi(lons)];
  const squeeze = Math.cos((((s + n) / 2) * Math.PI) / 180);
  const k = Math.min((box.w - 110) / Math.max((e - w) * squeeze, 0.01), (box.h - 110) / Math.max(n - s, 0.01));
  const at = ([lat, lon]) => [box.x + box.w / 2 + (lon - (w + e) / 2) * squeeze * k, box.y + box.h / 2 - (lat - (s + n) / 2) * k];
  Object.assign(ctx, { strokeStyle: BRASS, lineWidth: 6, lineJoin: 'round', lineCap: 'round' });
  for (const line of lines) { ctx.beginPath(); line.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...at(p))); ctx.stroke(); }
  for (const line of lines) for (const p of [line[0], line[line.length - 1]]) {
    ctx.beginPath(); ctx.arc(...at(p), 10, 0, Math.PI * 2); ctx.fillStyle = RAISED; ctx.fill(); ctx.lineWidth = 5; ctx.stroke();
  }

  const col = (W - PAD * 2) / figures.length;
  figures.forEach(([value, label], i) => {
    ctx.fillStyle = INK; fit(ctx, value, display, 78, col - 20); ctx.fillText(value, PAD + col * i, 1080);
    ctx.fillStyle = SOFT; ctx.font = body(33); ctx.fillText(label, PAD + col * i, 1128);
  });
  ctx.fillStyle = BRASS; ctx.fillRect(PAD, 1204, W - PAD * 2, 4);
  ctx.fillStyle = SOFT; ctx.font = body(34); ctx.fillText('Milepost', PAD, 1268);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
  return new File([blob], 'milepost-passport.png', { type: 'image/png' });
}
