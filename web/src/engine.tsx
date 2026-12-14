import { useEffect, useRef } from "react";

export type EngineRow = {
  id: string;
  name: string;
  pnl: number;
  refills: number;
  liqs: number;
  n: number;
  maxDrawdown: number;
};

type Burst = { x: number; y: number; born: number; life: number };
type Eject = { name: string; angle: number; born: number };

export function EngineRoom({
  rows,
  pnl,
  price,
  feeds,
  kills,
  onPick,
}: {
  rows: EngineRow[];
  pnl: number;
  price: number | null;
  feeds: { mid: boolean; events: number; apes: number };
  kills: { name: string }[];
  onPick: (id: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dataRef = useRef({ rows, pnl, price, feeds, kills });
  dataRef.current = { rows, pnl, price, feeds, kills };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const stars = Array.from({ length: 160 }, () => ({
      x: Math.random(),
      y: Math.random(),
      z: 0.3 + Math.random() * 0.7,
    }));
    const motes: { x: number; y: number; vx: number; vy: number; life: number; hue: string }[] = [];
    const bursts: Burst[] = [];
    const ejections: Eject[] = [];
    const seenLiq = new Map<string, number>();
    const seenKills = { n: 0 };
    const prices: number[] = [];
    let raf = 0;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, canvas.clientWidth * ratio);
      canvas.height = Math.max(1, canvas.clientHeight * ratio);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    const hit: { id: string; x: number; y: number; r: number }[] = [];

    const frame = (now: number) => {
      const { rows: mods, pnl: net, price: px, feeds: flow, kills: dead } = dataRef.current;
      const w = canvas.width;
      const h = canvas.height;
      const cx = w * 0.5;
      const cy = h * 0.48;
      if (px && prices[prices.length - 1] !== px) prices.push(px);
      if (prices.length > 24) prices.shift();
      let vol = 0;
      for (let i = 1; i < prices.length; i++) vol += Math.abs(prices[i] - prices[i - 1]) / prices[i - 1];
      vol = prices.length > 2 ? vol / (prices.length - 1) : 0;

      ctx.fillStyle = "#05070a";
      ctx.fillRect(0, 0, w, h);
      for (const star of stars) {
        if (!reduced) star.y += 0.00035 * star.z;
        if (star.y > 1) star.y = 0;
        ctx.fillStyle = `rgba(180, 230, 255, ${0.25 + star.z * 0.6})`;
        ctx.fillRect(star.x * w, star.y * h, star.z * 2.2, star.z * 2.2);
      }

      const hot = net >= 0;
      const period = Math.max(280, 1100 - Math.min(700, vol * 80000) - Math.min(400, Math.abs(net) / 20));
      const pulse = reduced ? 0.6 : 0.5 + 0.5 * Math.sin(now / period);
      const core = 54 * (w / 900) + pulse * 22;
      const glow = ctx.createRadialGradient(cx, cy, core * 0.2, cx, cy, core * 3.2);
      glow.addColorStop(0, hot ? "rgba(120, 255, 220, 0.95)" : "rgba(255, 80, 90, 0.9)");
      glow.addColorStop(0.35, hot ? "rgba(0, 220, 255, 0.35)" : "rgba(255, 40, 60, 0.28)");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, core * 3.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hot ? "rgba(140, 255, 230, 0.8)" : "rgba(255, 120, 130, 0.8)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, core * (1.35 + pulse * 0.08), 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, core, 0, Math.PI * 2);
      ctx.fillStyle = "#04120f";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.stroke();

      const n = Math.max(1, mods.length);
      const ring = Math.min(w, h) * (n > 12 ? 0.3 : 0.34);
      hit.length = 0;
      mods.forEach((mod, index) => {
        const spin = reduced ? 0 : now / 7000;
        const orbit = index < 10 ? ring : ring * 1.38;
        const slot = index < 10 ? index : index - 10;
        const count = index < 10 ? Math.min(10, n) : n - 10;
        const angle = spin + (slot / Math.max(1, count)) * Math.PI * 2 + (index < 10 ? 0 : 0.4);
        const x = cx + Math.cos(angle) * orbit;
        const y = cy + Math.sin(angle) * orbit * 0.82;
        const prev = seenLiq.get(mod.id) ?? mod.liqs;
        if (mod.liqs > prev) bursts.push({ x, y, born: now, life: 700 });
        seenLiq.set(mod.id, mod.liqs);
        const losing = mod.pnl < 0;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle + Math.PI / 2);
        ctx.fillStyle = losing ? "#3a1016" : "#06281c";
        ctx.strokeStyle = losing ? "#ff4d6a" : "#5dffe0";
        ctx.lineWidth = 2;
        ctx.shadowColor = ctx.strokeStyle;
        ctx.shadowBlur = 16;
        round(ctx, -16, -30, 32, 60, 10);
        ctx.fill();
        ctx.stroke();
        ctx.shadowBlur = 0;
        const flame = 8 + (reduced ? 4 : 10 * Math.abs(Math.sin(now / 180 + index)));
        ctx.fillStyle = losing ? "rgba(255,70,50,0.85)" : "rgba(80,255,210,0.9)";
        ctx.fillRect(-7, 28, 14, flame);
        ctx.restore();
        ctx.fillStyle = "#d7fff4";
        ctx.font = `${Math.max(11, w / 90)}px ui-monospace, monospace`;
        ctx.textAlign = "center";
        ctx.fillText(mod.name.slice(0, 12), x, y + 52);
        if (mod.refills > 0) {
          ctx.fillStyle = "#ff5d73";
          ctx.fillText(`−${mod.refills}`, x, y + 66);
        }
        hit.push({ id: mod.id, x, y, r: 36 });
      });

      if (dead.length > seenKills.n) {
        for (let i = seenKills.n; i < dead.length; i++) {
          ejections.push({ name: dead[i].name, angle: Math.random() * Math.PI * 2, born: now });
        }
        seenKills.n = dead.length;
      }
      for (let i = ejections.length - 1; i >= 0; i--) {
        const eject = ejections[i];
        const t = (now - eject.born) / 1600;
        if (t > 1) {
          ejections.splice(i, 1);
          continue;
        }
        const dist = ring * 1.5 + t * Math.min(w, h) * 0.45;
        ctx.fillStyle = `rgba(255, 90, 110, ${1 - t})`;
        ctx.font = "12px ui-monospace, monospace";
        ctx.fillText(`EJECT ${eject.name}`, cx + Math.cos(eject.angle) * dist, cy + Math.sin(eject.angle) * dist);
      }

      if (!reduced && motes.length < 90) {
        const gate = flow.mid ? 0.45 : 0.2;
        if (Math.random() < gate) {
          const edge = Math.floor(Math.random() * 3);
          motes.push({
            x: edge === 0 ? 0 : edge === 1 ? w : Math.random() * w,
            y: edge === 2 ? 0 : Math.random() * h,
            vx: 0,
            vy: 0,
            life: 1,
            hue: edge === 0 ? "#7dfff0" : edge === 1 ? "#ff5d73" : "#d6ff4a",
          });
        }
      }
      for (let i = motes.length - 1; i >= 0; i--) {
        const mote = motes[i];
        const dx = cx - mote.x;
        const dy = cy - mote.y;
        mote.x += dx * 0.02;
        mote.y += dy * 0.02;
        mote.life -= 0.008;
        ctx.fillStyle = mote.hue;
        ctx.globalAlpha = Math.max(0, mote.life);
        ctx.fillRect(mote.x, mote.y, 2.4, 2.4);
        ctx.globalAlpha = 1;
        if (mote.life <= 0) motes.splice(i, 1);
      }

      for (let i = bursts.length - 1; i >= 0; i--) {
        const burst = bursts[i];
        const t = (now - burst.born) / burst.life;
        if (t > 1) {
          bursts.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = `rgba(255, 80, 60, ${1 - t})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(burst.x, burst.y, 18 + t * 46, 0, Math.PI * 2);
        ctx.stroke();
      }

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const click = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) * (canvas.width / rect.width);
      const y = (event.clientY - rect.top) * (canvas.height / rect.height);
      const found = hit.find((mod) => (mod.x - x) ** 2 + (mod.y - y) ** 2 < (mod.r * 1.8) ** 2);
      if (found) onPick(found.id);
    };
    canvas.addEventListener("click", click);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("click", click);
    };
  }, [onPick]);

  return <canvas ref={canvasRef} className="reactor" aria-label="Eendjes engine" />;
}

function round(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function Scanner({
  findings,
  onSpawn,
}: {
  findings: { feature: string; target: string; rhoIs: number; label: "echt" | "toeval"; side: 1 | -1 }[];
  onSpawn: (feature: string, target: string, side: 1 | -1) => void;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const data = useRef(findings);
  data.current = findings;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = canvas.clientWidth * ratio;
      canvas.height = canvas.clientHeight * ratio;
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    const loop = (now: number) => {
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const radius = Math.min(w, h) * 0.38;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(90, 255, 220, 0.35)";
      ctx.lineWidth = 1;
      for (const scale of [0.35, 0.7, 1]) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * scale, 0, Math.PI * 2);
        ctx.stroke();
      }
      const sweep = (now / 900) % (Math.PI * 2);
      const grad = ctx.createConicalGradient?.(cx, cy, sweep);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, radius, sweep - 0.6, sweep);
      ctx.closePath();
      ctx.fillStyle = "rgba(80, 255, 210, 0.18)";
      ctx.fill();
      void grad;
      data.current.slice(0, 16).forEach((find, index) => {
        const angle = (index / 16) * Math.PI * 2;
        const dist = radius * (0.25 + Math.min(0.7, Math.abs(find.rhoIs)));
        const x = cx + Math.cos(angle) * dist;
        const y = cy + Math.sin(angle) * dist;
        ctx.fillStyle = find.label === "echt" ? "#7dfff0" : "rgba(255,255,255,0.25)";
        ctx.beginPath();
        ctx.arc(x, y, find.label === "echt" ? 6 : 3, 0, Math.PI * 2);
        ctx.fill();
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  return (
    <div className="scanner">
      <canvas ref={ref} className="reactor" aria-label="Deep space scanner" />
      <div className="anomaly-list">
        {findings.filter((find) => find.label === "echt").slice(0, 6).map((find) => (
          <button key={`${find.feature}-${find.target}`} className="ghost" onClick={() => onSpawn(find.feature, find.target, find.side)}>
            ANOMALY {find.feature} → {find.target}
          </button>
        ))}
        {findings.filter((find) => find.label === "echt").length === 0 && <p className="note">Geen anomaly die de out-of-sample check overleeft.</p>}
      </div>
    </div>
  );
}
