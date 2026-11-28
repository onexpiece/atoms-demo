import React, { useEffect, useRef } from 'react';
import { createLoop, createInput, fitCanvas, drawHUD, drawOverlay, drawRingTrack, drawKart } from './gamekit';

// 参考实现：俯视角霓虹卡丁车绕圈竞速（检查点计圈 / 撞墙减速 / 漂移粒子 / 覆盖层交互）
export default function App() {
  const ref = useRef(null);

  useEffect(() => {
    const canvas = ref.current;
    const { resize } = fitCanvas(canvas);
    let { w, h } = resize();
    const onResize = () => { ({ w, h } = resize()); };
    window.addEventListener('resize', onResize);
    const ctx = canvas.getContext('2d');
    const input = createInput();

    const car = { x: 0, y: 0, angle: -Math.PI / 2, speed: 0 };
    const particles = [];
    let phase = 'start';
    let lap = 0;
    let checkpoint = 0;
    let startAt = 0;
    let endAt = 0;
    let overlayRect = null;

    const reset = () => {
      const t = drawRingTrack(ctx, w, h);
      car.x = w / 2;
      car.y = t.outer.y + 45;
      car.angle = 0;
      car.speed = 0;
      lap = 0;
      checkpoint = 0;
      particles.length = 0;
    };
    reset();

    const click = (e) => {
      if (phase === 'playing' || !overlayRect) return;
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const { bx, by, bw, bh } = overlayRect;
      if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) {
        if (phase === 'end') reset();
        phase = 'playing';
        startAt = performance.now();
      }
    };
    const key = (e) => {
      if (e.code === 'Space' && phase !== 'playing') {
        if (phase === 'end') reset();
        phase = 'playing';
        startAt = performance.now();
      }
    };
    canvas.addEventListener('click', click);
    window.addEventListener('keydown', key);

    const update = (dt) => {
      if (phase !== 'playing') return;
      const t = drawRingTrack(ctx, w, h);
      const accel = input.pressed('ArrowUp') ? 260 : input.pressed('ArrowDown') ? -180 : 0;
      car.speed += accel * dt;
      car.speed *= 1 - 0.6 * dt;
      car.speed = Math.max(-120, Math.min(420, car.speed));
      const steer = (input.pressed('ArrowRight') ? 1 : 0) - (input.pressed('ArrowLeft') ? 1 : 0);
      car.angle += steer * 2.6 * dt * Math.min(1, Math.abs(car.speed) / 140);
      car.x += Math.cos(car.angle) * car.speed * dt;
      car.y += Math.sin(car.angle) * car.speed * dt;

      // 撞外墙/内岛减速
      const m = 14;
      const out = car.x < t.outer.x + m || car.x > t.outer.x + t.outer.w - m || car.y < t.outer.y + m || car.y > t.outer.y + t.outer.h - m;
      const inn = car.x > t.inner.x - m && car.x < t.inner.x + t.inner.w + m && car.y > t.inner.y - m && car.y < t.inner.y + t.inner.h + m;
      if (out || inn) {
        car.speed *= 0.35;
        car.x -= Math.cos(car.angle) * 4;
        car.y -= Math.sin(car.angle) * 4;
      }

      // 漂移粒子
      if (steer !== 0 && Math.abs(car.speed) > 180) {
        particles.push({ x: car.x - Math.cos(car.angle) * 16, y: car.y - Math.sin(car.angle) * 16, life: 0.5 });
      }
      for (let i = particles.length - 1; i >= 0; i--) {
        particles[i].life -= dt;
        if (particles[i].life <= 0) particles.splice(i, 1);
      }

      // 检查点计圈：上→右→下→左→起点线
      const cps = [
        { x: w / 2, y: t.outer.y + 45 },
        { x: t.outer.x + t.outer.w - 45, y: h / 2 },
        { x: w / 2, y: t.outer.y + t.outer.h - 45 },
        { x: t.outer.x + 45, y: h / 2 }
      ];
      const cp = cps[checkpoint];
      if (Math.hypot(car.x - cp.x, car.y - cp.y) < 60) checkpoint = (checkpoint + 1) % 4;
      if (checkpoint === 0 && Math.abs(car.x - w / 2) < 20 && car.y < t.outer.y + 90 && car.speed > 0) {
        lap++;
        checkpoint = 1;
        if (lap >= 3) { phase = 'end'; endAt = performance.now(); }
      }
    };

    const render = () => {
      drawRingTrack(ctx, w, h);
      for (const p of particles) {
        ctx.fillStyle = `rgba(34,211,238,${p.life})`;
        ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
      }
      drawKart(ctx, car.x, car.y, car.angle, '#f472b6', Math.abs(car.speed));
      const time = phase === 'playing' ? (performance.now() - startAt) / 1000 : phase === 'end' ? (endAt - startAt) / 1000 : 0;
      drawHUD(ctx, { lap, time, speed: Math.abs(car.speed) * 0.36 });
      if (phase === 'start') {
        overlayRect = drawOverlay(ctx, w, h, {
          title: 'NEON KART',
          lines: ['↑ 加速 · ↓ 刹车 · ← → 转向', '绕圈 3 圈完赛 · 撞墙减速', '点击按钮或按空格开始'],
          button: 'START RACE'
        });
      } else if (phase === 'end') {
        overlayRect = drawOverlay(ctx, w, h, {
          title: 'FINISH!',
          lines: [`总用时 ${time.toFixed(2)}s`, '点击按钮或按空格再来一局'],
          button: 'RESTART'
        }, '#22d3ee');
      } else overlayRect = null;
    };

    const stop = createLoop(update, render);
    return () => {
      stop();
      input.destroy();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', key);
      canvas.removeEventListener('click', click);
    };
  }, []);

  return <canvas ref={ref} style={{ width: '100vw', height: '100vh', display: 'block', background: '#0b1020' }} />;
}