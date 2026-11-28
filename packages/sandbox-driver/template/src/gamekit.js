// Atoms 沙箱游戏脚手架：主循环/输入/HUD/覆盖层/环形赛道/卡丁车绘制现成提供，
// Agent 只需组装玩法逻辑，避免从零写 canvas 样板导致的部分实现与视觉粗糙。

export function createLoop(update, render) {
  let last = performance.now();
  let raf = 0;
  const tick = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

export function createInput() {
  const keys = new Set();
  const down = (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    keys.add(e.code);
  };
  const up = (e) => keys.delete(e.code);
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  return {
    keys,
    pressed: (code) => keys.has(code),
    destroy: () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); }
  };
}

export function fitCanvas(canvas) {
  const resize = () => {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  };
  window.addEventListener('resize', resize);
  return { resize, destroy: () => window.removeEventListener('resize', resize) };
}

export function drawHUD(ctx, { lap = 0, time = 0, speed = 0 }, accent = '#22d3ee') {
  const lines = [`Lap: ${lap}`, `Time: ${time.toFixed(2)}s`, `Speed: ${speed.toFixed(0)} km/h`];
  ctx.save();
  ctx.font = '600 14px ui-monospace, Consolas, monospace';
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 28;
  const h = lines.length * 22 + 18;
  ctx.fillStyle = 'rgba(15,23,42,0.78)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  roundRect(ctx, 16, 16, w, h, 12);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#e2e8f0';
  lines.forEach((l, i) => ctx.fillText(l, 30, 42 + i * 22));
  ctx.restore();
}

export function drawOverlay(ctx, w, h, { title, lines = [], button = 'START' }, accent = '#e879f9') {
  ctx.save();
  ctx.fillStyle = 'rgba(2,6,23,0.72)';
  ctx.fillRect(0, 0, w, h);
  const cw = 420, ch = 220 + lines.length * 24;
  const x = (w - cw) / 2, y = (h - ch) / 2;
  ctx.fillStyle = 'rgba(15,23,42,0.95)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, cw, ch, 16);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(title, w / 2, y + 56);
  ctx.font = '400 15px system-ui, sans-serif';
  ctx.fillStyle = '#94a3b8';
  lines.forEach((l, i) => ctx.fillText(l, w / 2, y + 96 + i * 24));
  const bw = 160, bh = 44, bx = (w - bw) / 2, by = y + ch - 68;
  ctx.fillStyle = accent;
  roundRect(ctx, bx, by, bw, bh, 10);
  ctx.fill();
  ctx.fillStyle = '#0b1020';
  ctx.font = '700 16px system-ui, sans-serif';
  ctx.fillText(button, w / 2, by + 28);
  ctx.restore();
  return { bx, by, bw, bh };
}

export function drawRingTrack(ctx, w, h, accent = '#22d3ee') {
  const m = 40;
  const outer = { x: m, y: m, w: w - m * 2, h: h - m * 2, r: 60 };
  const inner = { x: m + 90, y: m + 90, w: w - (m + 90) * 2, h: h - (m + 90) * 2, r: 40 };
  ctx.save();
  // 背景渐变 + 氛围光斑
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0b1020');
  bg.addColorStop(1, '#101a33');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(34,211,238,0.05)';
  ctx.beginPath(); ctx.arc(w * 0.85, h * 0.15, 180, 0, 7); ctx.fill();
  ctx.fillStyle = 'rgba(232,121,249,0.05)';
  ctx.beginPath(); ctx.arc(w * 0.12, h * 0.85, 200, 0, 7); ctx.fill();
  // 沥青环面
  ctx.fillStyle = '#1e293b';
  roundRect(ctx, outer.x, outer.y, outer.w, outer.h, outer.r);
  ctx.fill();
  // 内岛渐变
  const ig = ctx.createLinearGradient(inner.x, inner.y, inner.x + inner.w, inner.y + inner.h);
  ig.addColorStop(0, '#0d1428');
  ig.addColorStop(1, '#131c36');
  ctx.fillStyle = ig;
  roundRect(ctx, inner.x, inner.y, inner.w, inner.h, inner.r);
  ctx.fill();
  // 四角红白路肩
  const curb = (cx, cy, rot) => {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
    for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 2 ? '#f8fafc' : '#ef4444'; ctx.fillRect(i * 12 - 36, -6, 12, 12); }
    ctx.restore();
  };
  curb(outer.x + 26, outer.y + 26, -Math.PI / 4);
  curb(outer.x + outer.w - 26, outer.y + 26, Math.PI / 4);
  curb(outer.x + 26, outer.y + outer.h - 26, Math.PI / 4);
  curb(outer.x + outer.w - 26, outer.y + outer.h - 26, -Math.PI / 4);
  // 霓虹描边 + 光晕
  ctx.shadowColor = accent; ctx.shadowBlur = 12;
  ctx.strokeStyle = accent; ctx.lineWidth = 3;
  roundRect(ctx, outer.x, outer.y, outer.w, outer.h, outer.r);
  ctx.stroke();
  ctx.shadowColor = '#e879f9';
  ctx.strokeStyle = '#e879f9';
  roundRect(ctx, inner.x, inner.y, inner.w, inner.h, inner.r);
  ctx.stroke();
  ctx.shadowBlur = 0;
  // 中线虚线
  ctx.strokeStyle = 'rgba(226,232,240,0.45)';
  ctx.lineWidth = 2;
  ctx.setLineDash([14, 12]);
  const mid = { x: m + 45, y: m + 45, w: w - (m + 45) * 2, h: h - (m + 45) * 2, r: 50 };
  roundRect(ctx, mid.x, mid.y, mid.w, mid.h, mid.r);
  ctx.stroke();
  ctx.setLineDash([]);
  // 起点格纹线
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 2; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#0b1020' : '#f8fafc';
      ctx.fillRect(w / 2 - 8 + j * 8, m + i * 15, 8, 15);
    }
  }
  ctx.restore();
  return { outer, inner };
}

export function drawKart(ctx, x, y, angle, color = '#f472b6', speed = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  // 尾焰
  if (speed > 60) {
    ctx.fillStyle = 'rgba(34,211,238,0.7)';
    ctx.beginPath();
    ctx.moveTo(-18, -4); ctx.lineTo(-18 - Math.min(26, speed / 12), 0); ctx.lineTo(-18, 4);
    ctx.closePath(); ctx.fill();
  }
  // 车轮
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(-14, -13, 8, 5); ctx.fillRect(-14, 8, 8, 5);
  ctx.fillRect(8, -13, 8, 5); ctx.fillRect(8, 8, 8, 5);
  // 车身 + 光晕
  ctx.shadowColor = color; ctx.shadowBlur = 16;
  ctx.fillStyle = color;
  roundRect(ctx, -16, -10, 32, 20, 6);
  ctx.fill();
  ctx.shadowBlur = 0;
  // 座舱
  ctx.fillStyle = '#0b1020';
  roundRect(ctx, -4, -6, 12, 12, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(226,232,240,0.85)';
  roundRect(ctx, -1, -3, 6, 6, 2);
  ctx.fill();
  // 尾翼 + 头灯
  ctx.fillStyle = color;
  ctx.fillRect(-19, -12, 4, 24);
  ctx.fillStyle = '#fde68a';
  ctx.fillRect(14, -8, 3, 5); ctx.fillRect(14, 3, 3, 5);
  ctx.restore();
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}