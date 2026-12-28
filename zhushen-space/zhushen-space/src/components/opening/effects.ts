import type { Shot } from './shots';

type Pen = CanvasRenderingContext2D;

// 以镜头内的时间取样，暂停、恢复和低帧率都不会改变运动速度。
const unit = (n: number) => n - Math.floor(n);
const noise = (n: number) => unit(Math.sin(n * 32.181 + .11) * 7829.41);
const motes = Array.from({ length: 115 }, (_, i) => ({
  x: noise(i + 31), y: noise(i + 319), depth: .23 + .77 * noise(i + 23) ** 2,
  seed: noise(i + 13) * Math.PI * 2,
}));

export const CUT_MS = 310;

export function camera(index: number, progress: number, impact: number) {
  // 烙印保持在画内，入水时加速下潜，格挡时镜头被撞回去。
  const push = index === 0 ? .018 * progress : index === 2 ? .092 * progress ** 2
    : index === 3 ? .043 * (1 - progress) : .048 * progress;
  return 1 + push + impact ** 3 * (index === 1 || index === 3 ? .132 : .07);
}

function weather(ctx: Pen, shot: Shot, seconds: number, impact: number) {
  const { width: w, height: h } = ctx.canvas;
  const rain = shot.weather === 'rain', fire = shot.weather === 'ember';
  const count = rain ? motes.length : fire ? 64 : 76;
  const base = Math.max(.65, Math.min(w, h) / 680);
  const now = seconds + (fire ? .62 * (1 - impact ** 2) : 0);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#d1edff';
  for (let i = 0; i < count; i++) {
    const { x, y, depth: z, seed } = motes[i];
    const phase = now * (1.25 + z) + seed;
    const wobble = rain ? 0 : Math.sin(phase) * z * .015;
    const px = w * (unit(x - now * (rain ? .226 : fire ? .056 : .023) * z + wobble) * 1.1 - .05);
    const py = h * (unit(y + now * (rain ? .98 : fire ? -.14 : -.29) * (.38 + z)) * 1.1 - .05);
    const r = base * (.45 + 1.7 * z * z);
    ctx.globalAlpha = z * (.68 + .32 * Math.cos(phase)) * (rain ? .34 : .87);
    if (rain) {
      ctx.lineWidth = r * .6;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + r * 3.7, py - r * 15);
      ctx.stroke();
    } else if (fire) {
      ctx.fillStyle = shot.light;
      ctx.beginPath();
      ctx.ellipse(px, py, r * .72, r * 1.97, -.56, 0, Math.PI * 2);
      ctx.fill();
      if (z > .48) {
        ctx.globalAlpha *= .14;
        ctx.beginPath();
        ctx.arc(px, py, r * 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // 深潜时水泡的厚边和高光朝向海面，上升时膨胀。
      const size = r * (.55 + 3.7 * z ** 3) * (1.28 - py / h * .54);
      ctx.lineWidth = base * (.34 + z * .83);
      ctx.beginPath();
      ctx.ellipse(px, py, size, size * .83, wobble * 20, 3.42, 5.28);
      ctx.stroke();
      ctx.globalAlpha *= .32;
      ctx.beginPath();
      ctx.ellipse(px, py, size, size * .83, wobble * 20, -.96, 3.42);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

function glow(ctx: Pen, x: number, y: number, r: number, tint: string, opacity: number) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, r);
  light.addColorStop(0, tint);
  light.addColorStop(.28, tint + '68');
  light.addColorStop(1, tint + '00');
  ctx.fillStyle = light;
  ctx.globalAlpha = opacity;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

// 沿刃口、烙印和信号焰扫过一束窄光。
function streak(ctx: Pen, trace: Shot['traces'][number], seconds: number, width: number, height: number) {
  const [x, y, endX, endY, tint] = trace;
  const dx = (endX - x) * width, dy = (endY - y) * height;
  const length = Math.hypot(dx, dy), t = unit(seconds * .84);
  ctx.save();
  ctx.translate(width * x, height * y);
  ctx.rotate(Math.atan2(dy, dx));
  const ink = ctx.createLinearGradient(0, 0, length, 0);
  ink.addColorStop(Math.max(0, t - .29), tint + '00');
  ink.addColorStop(t, tint);
  ink.addColorStop(Math.min(1, t + .22), tint + '00');
  ctx.strokeStyle = ink;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(length, 0);
  ctx.globalAlpha = .15 * Math.sin(t * Math.PI);
  ctx.lineWidth = height / 128;
  ctx.stroke();
  ctx.globalAlpha *= 4;
  ctx.lineWidth = Math.max(.7, height / 600);
  ctx.stroke();
  ctx.restore();
}

// 整条闪电只打一次。固定主干和分岔，让电光向下传导后衰减。
function lightning(ctx: Pen, w: number, h: number, t: number, red: boolean) {
  if (t < 0 || t >= .55) return;
  const strength = (1 - t / .55) ** 2;
  const tint = red ? '#ff5e41' : '#9cfff5';
  const x = (red ? .71 : .4) * w, y = h * (red ? .128 : .15);
  glow(ctx, x, 0, h * .51, tint, strength * .87);
  glow(ctx, w * .5, h * .46, h * .84, tint, strength * .23);
  const tip = Math.min(1, .28 + 12 * t);
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x + .044 * w, 0);
  for (let i = 1; i <= 36 * tip; i++) {
    const u = i / 36;
    const ax = x + h * (.08 * (1 - u) + .012 * Math.sin(u * 8) + .019 * (noise(i) - .5));
    const ay = y * u;
    ctx.lineTo(ax, ay);
    if (i % 9 === 5) {
      const dir = i % 2 ? -1 : 1;
      for (let j = 1; j < 9; j++) {
        ctx.lineTo(ax + dir * j * .005 * h, ay + h * (.004 * j + noise(i * 7 + j) * .012));
      }
      ctx.moveTo(ax, ay);
    }
  }
  ctx.strokeStyle = tint;
  ctx.lineWidth = h / 109;
  ctx.globalAlpha = strength * .19;
  ctx.stroke();
  ctx.strokeStyle = '#fffdf7';
  ctx.lineWidth = h / 634;
  ctx.globalAlpha = strength;
  ctx.stroke();
}

function seal(ctx: Pen, x: number, y: number, r: number, time: number, tint: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(.94, 1);
  ctx.strokeStyle = tint;
  ctx.lineWidth = r * .018;
  ctx.globalAlpha = .65 + .19 * Math.sin(time * 6);
  for (const direction of [-1, 1]) {
    const size = r * (direction === 1 ? .86 : 1.04);
    ctx.save();
    ctx.rotate(direction * time * .62);
    for (let i = 0; i < 12; i++) {
      ctx.rotate(Math.PI / 6);
      ctx.beginPath();
      ctx.arc(0, 0, size, 0, .42);
      ctx.moveTo(size * .92, 0);
      ctx.lineTo(size * 1.08, 0);
      if (direction === 1 && i % 2 === 0) ctx.lineTo(-size * .5, size * .866);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}

function sparks(ctx: Pen, x: number, y: number, r: number, seconds: number, tint: string, vortex: boolean) {
  ctx.lineCap = 'round';
  for (let i = 0; i < 84; i++) {
    const { seed, depth, x: offset } = motes[i];
    // 碰撞的第一束整齐爆开，随后是被刀刃擦出的细小火星。
    const burst = !vortex && i < 51;
    const t = burst ? seconds * (1.12 + offset) : unit(seconds * (vortex ? .46 : 1.15) + offset);
    if (t > 1) continue;
    const angle = vortex ? seed - 2.9 * t * t : seed;
    const d = r * depth * (vortex ? 2.8 - t * 2.32 : (burst ? 6 : 3.6) * t);
    const dx = Math.cos(angle) * d;
    const dy = Math.sin(angle) * d * (vortex ? .63 : .78);
    const drop = vortex ? 0 : r * (2.5 * t ** 2 - 1.1 * t);
    ctx.lineWidth = Math.max(.65, r * (burst ? .033 : .023) * depth);
    ctx.strokeStyle = i % 3 === 0 ? '#fff7df' : tint;
    ctx.globalAlpha = depth * (vortex ? Math.sin(t * Math.PI) : (1 - t) ** 1.6);
    ctx.beginPath();
    ctx.moveTo(x + dx, y + dy + drop);
    ctx.lineTo(x + dx * .91 - (vortex ? dy * t * .24 : 0),
      y + dy * .91 + drop + (vortex ? dx * t * .1 : r * (.05 - .16 * t)));
    ctx.stroke();
  }
}

// 光点与背景采用相同的 cover 裁切和镜头支点，竖屏时仍落在剑尖、瞳孔和手掌上。
function lighting(ctx: Pen, shot: Shot, index: number, elapsed: number, impact: number) {
  const { width: w, height: h } = ctx.canvas;
  const zoom = camera(index, Math.min(1, elapsed / shot.duration), impact);
  const height = Math.max(w * 941 / 1672, h) * zoom;
  const width = height * 1672 / 941, seconds = elapsed / 1000;
  ctx.save();
  ctx.translate((w - width) * .5, h * (.26 + .24 * zoom) - height * .5);
  ctx.globalCompositeOperation = 'lighter';
  if (index === 1) lightning(ctx, width, height, seconds - .42, false);
  if (index === 3) lightning(ctx, width, height, seconds - 1.08, true);
  for (const trace of shot.traces) streak(ctx, trace, seconds, width, height);
  for (const [u, v, radius, effect, tint = shot.light] of shot.lights) {
    const x = u * width, y = v * height, r = radius * height;
    const pulse = .5 + .5 * Math.sin(seconds * 3.8 - v * 6);
    glow(ctx, x, y, r, tint, .11 + .31 * pulse + .26 * impact);
    if (!effect || effect === 'glow') continue;
    if (effect === 'seal') seal(ctx, x, y, r, seconds, tint);
    sparks(ctx, x, y, r, seconds, tint, effect === 'seal');
  }
  ctx.restore();
}

// 切入时，上一幕仅以短促的错位切片残留。整个菜单都在特效层外。
function rupture(ctx: Pen, previous: HTMLImageElement, index: number, light: string, impact: number) {
  const { width: w, height: h } = ctx.canvas;
  const zoom = Math.max(w / previous.naturalWidth, h / previous.naturalHeight);
  const x = (previous.naturalWidth - w / zoom) * .5;
  const y = (previous.naturalHeight - h / zoom) * .5;
  const seed = Math.floor(impact * 7) * 19 + index * 32;
  const power = impact ** 1.4;
  const vertical = index === 0 || index === 3;
  ctx.save();
  // 大切片错帧，小切片带红青边缘，随攻击方向衰减。
  for (let i = 0; i < 16; i++) {
    const n = i + seed;
    const top = Math.floor(noise(n) * h);
    const band = Math.min(h - top, Math.ceil((.003 + noise(n + 81) ** 4 * .148) * h * impact));
    const dx = (noise(n + 27) - .5) * power * w * .24;
    ctx.globalAlpha = (.32 + noise(n + 47) * .62) * power;
    ctx.drawImage(previous, x, y + top / zoom, w / zoom, band / zoom, dx, top, w, band);
    ctx.fillStyle = i % 2 === 0 ? '#41f1ff' : '#ff2247';
    ctx.globalAlpha = .65 * power;
    ctx.fillRect(noise(n + 90) * w, top, dx * 5, Math.max(1, band * .1));
  }
  ctx.globalAlpha = impact * .36;
  ctx.fillStyle = '#060711';
  for (let i = 0; i < h; i += 4) ctx.fillRect(0, i, w, 1);
  // 短暂的刀光掠过同一处焦点，交锋和烙印沿中轴回切。
  ctx.translate(w * .5, h * (.52 - impact * .17));
  ctx.rotate(vertical ? Math.PI / 2 : (index % 2 ? -.39 : .29));
  const size = h * .15 * impact;
  const trail = ctx.createLinearGradient(0, -size, 0, size);
  trail.addColorStop(0, light + '00');
  trail.addColorStop(.49, light + '9c');
  trail.addColorStop(.5, '#fff8e9');
  trail.addColorStop(.51, light + 'cc');
  trail.addColorStop(1, light + '00');
  ctx.fillStyle = trail;
  ctx.globalAlpha = power * .89;
  ctx.fillRect(-w - h, -size, 2 * (w + h), size * 2);
  ctx.restore();
}

// 只在海面和格挡时短暂闪回第一幕。固定烙印的中轴，边沿以数码错行逐渐消失。
function flashback(ctx: Pen, image: HTMLImageElement, time: number) {
  if (time < 0 || time >= 240) return;
  const { width: w, height: h } = ctx.canvas;
  const t = time / 240, envelope = Math.sin(Math.PI * t) ** .85;
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight) * (1 + .21 * (1 - t));
  const sw = w / scale, sh = h / scale;
  const sx = (image.naturalWidth - sw) / 2, sy = (image.naturalHeight - sh) * .24;
  ctx.save();
  ctx.globalAlpha = envelope * .91;
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, w, h);
  ctx.globalCompositeOperation = 'lighter';
  const cut = Math.floor(t * 6);
  for (let i = 0; i < 15; i++) {
    const y = noise(47 * cut + i) * h;
    const band = Math.min(h - y, (.002 + .048 * noise(i + 281) ** 3) * h);
    const dx = w * (noise(173 + i + cut) - .5) * (1.1 - envelope) * .38;
    ctx.globalAlpha = envelope * .52;
    ctx.drawImage(image, sx, sy + y / scale, sw, band / scale, dx, y, w, band);
  }
  glow(ctx, w * .5, h * .31, h * .46, '#ef260f', .5 * envelope);
  ctx.restore();
}

export function drawEffects(ctx: Pen, shot: Shot, index: number, elapsed: number,
  impact: number, previous?: HTMLImageElement, memory?: HTMLImageElement) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  lighting(ctx, shot, index, elapsed, impact);
  weather(ctx, shot, elapsed / 1000, impact);
  if (impact > 0 && previous?.naturalWidth) rupture(ctx, previous, index, shot.light, impact);
  if (memory?.naturalWidth && (index === 1 || index === 3)) {
    flashback(ctx, memory, elapsed - (index === 1 ? 1310 : 2180));
  }
}
