'use client';
import { useEffect, useRef } from 'react';

// One orb. Each point of profile strength adds a layer of colour; voices make it move.
const WARM = ['#7A1E2C', '#A8322D', '#C9502B', '#E0762F', '#F2A541', '#F6C667', '#F4A6A0', '#E77FA1', '#C86BB0', '#FFE9C4'];

function draw(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, layers: number, t: number, lv: number, shift = 0) {
  ctx.globalCompositeOperation = 'lighter';
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 2.3);
  g.addColorStop(0, 'rgba(242,120,60,.30)'); g.addColorStop(1, 'rgba(242,120,60,0)');
  ctx.fillStyle = g; ctx.fillRect(cx - R * 2.3, cy - R * 2.3, R * 4.6, R * 4.6);
  const n = Math.max(1, Math.ceil(layers));
  for (let i = n - 1; i >= 0; i--) {
    const r = R * (0.42 + 0.065 * i);
    const fade = i === n - 1 ? Math.min(1, layers - i + 0.15) : 1;
    ctx.beginPath();
    for (let a = 0; a <= 72; a++) {
      const th = (a / 72) * Math.PI * 2;
      const k = r * (1 + (0.04 + 0.13 * lv) * Math.sin(th * (2 + (i % 3)) + t * (0.6 + i * 0.13) + i)
        + 0.03 * Math.sin(th * 5 - t * 0.9 + i * 2));
      const x = cx + k * Math.cos(th), y = cy + k * Math.sin(th);
      if (a) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.globalAlpha = 0.34 * fade;
    ctx.fillStyle = WARM[(i + shift) % WARM.length];
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const core = ctx.createRadialGradient(cx - R * 0.1, cy - R * 0.12, 0, cx, cy, R * 0.5);
  core.addColorStop(0, `rgba(255,236,200,${0.35 + 0.4 * lv})`); core.addColorStop(1, 'rgba(255,236,200,0)');
  ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, R * 0.5, 0, 7); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

// `pair` is how far apart two orbs sit (0 = merged, 1 = far apart); leave it out for a single orb.
export default function Orb({ level, strength, small, pair }: { level: () => number; strength: number; small: boolean; pair?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ level, strength, small, pair });
  live.current = { level, strength, small, pair };

  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0, last = performance.now(), t = 0, lv = 0, shown = 0, cyN = 0.33, rN = 0.34, two = 0, sep = 1;
    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      t += dt * (reduce ? 0.2 : 1);
      const s = live.current;
      lv += ((reduce ? 0.12 : s.level()) - lv) * 0.2;
      shown += (Math.max(1.5, s.strength) - shown) * 0.05;
      cyN += ((s.small ? 0.2 : 0.34) - cyN) * 0.08;
      rN += ((s.small ? 0.2 : 0.36) - rN) * 0.08;
      const dpr = Math.min(2, window.devicePixelRatio || 1), w = canvas.clientWidth, h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      two += ((s.pair === undefined ? 0 : 1) - two) * 0.06;
      sep += ((s.pair ?? 1) - sep) * 0.03;
      if (w && h) {
        const R = rN * w * (1 + lv * 0.22 + 0.02 * Math.sin(t * 1.3)) * (1 - 0.28 * two);
        const dx = two * (0.05 + 0.2 * sep) * w;
        draw(ctx, w / 2 - dx, cyN * h, R, shown, t, lv);
        if (two > 0.02) {
          ctx.globalAlpha = 1;
          draw(ctx, w / 2 + dx, cyN * h + two * 0.02 * h, R * 0.94 * Math.min(1, two * 1.2), 3, t * 0.9 + 4, lv * 0.3, 6);
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <canvas ref={ref} className="orb" aria-hidden="true" />;
}
