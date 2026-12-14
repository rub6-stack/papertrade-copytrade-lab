import { useEffect, useMemo, useRef, useState } from "react";
import { createChart, ColorType, type UTCTimestamp } from "lightweight-charts";

type Row = {
  id: string;
  name: string;
  pnl: number;
  todayPnl: number | null;
  start: number;
  refills: number;
  equity: number;
  injected: number;
  maxDrawdown: number;
  n: number;
  winRate: number | null;
  liqs: number;
  netBps: number | null;
  isNet: number | null;
  oosNet: number | null;
  rr: number | null;
  expectancy: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  liqRate: number | null;
  avgCostBps: number | null;
  liveN: number;
  backfillN: number;
  liveNet: number;
  confidence: "live" | "low" | null;
  vsRandom?: number | null;
  quality?: { coverage: number; source: string };
  curve: { t: number; net: number }[];
  refillMarks?: { t: number }[];
  markers: { t: number; side: number; kind: string; pnl: number }[];
  trades?: { t: number; exitT: number; side: number; entry: number; exit: number; pnl: number; cost: number; reason: string; leverage: number }[];
  honest: string;
  leverage: number;
};

type Candle = { t: number; o: number; h: number; l: number; c: number };
type TapeRow = { time: number; kind: string; coin: string; side: number; price: number; wallet: string; leverage: number };
type Finding = { feature: string; target: string; rhoIs: number; label: "echt" | "toeval" };

type State = {
  ready: boolean;
  coin: string;
  price: number | null;
  priceSource: string;
  aggregatePnl: number;
  rows: Row[];
  findings?: Finding[];
  candles?: Candle[];
  tapeRows?: TapeRow[];
  change24h?: number | null;
  latencyMs?: number | null;
  liveMid?: boolean;
  eventCount: number;
  liqCount: number;
  storeMode?: string;
  updatedAt?: number;
  index?: { cursor: number; target: number; head: number; events: number; rpc: string; lastError: string | null; updatedAt: number } | null;
  validation?: { n: number; medianAbsBps: number | null; p90AbsBps: number | null; note: string } | null;
  error: string | null;
  notes: string[];
};

type Tick = { coin: string; price: number; at: number; latencyMs: number | null; change24h: number | null };

function num(value: number | null | undefined, digits = 1): string {
  if (value == null || Number.isNaN(value)) return "—";
  return value.toFixed(digits);
}

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [tick, setTick] = useState<Tick | null>(null);
  const [flash, setFlash] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const prev = useRef<number | null>(null);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer = 0;
    let stopped = false;
    const apply = (msg: { type?: string; state?: State; tick?: Tick }) => {
      if (msg.type === "tick" && msg.tick) {
        setTick(msg.tick);
        setFlash(true);
        window.setTimeout(() => setFlash(false), 180);
        return;
      }
      if (msg.type === "state" && msg.state) setState(msg.state);
      if (msg && (msg as State).rows) setState(msg as unknown as State);
    };
    const connect = () => {
      if (stopped) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${proto}://${location.host}/ws`);
      socket.onopen = () => setConnected(true);
      socket.onmessage = (event) => apply(JSON.parse(event.data));
      socket.onclose = () => {
        setConnected(false);
        timer = window.setTimeout(connect, 1000);
      };
    };
    void fetch("/api/state").then((res) => res.json()).then(setState).catch(() => undefined);
    connect();
    return () => {
      stopped = true;
      socket?.close();
      window.clearTimeout(timer);
    };
  }, []);

  const price = tick?.price ?? state?.price ?? null;
  const change = tick?.change24h ?? state?.change24h ?? null;
  const latency = tick?.latencyMs ?? state?.latencyMs ?? null;
  useEffect(() => {
    prev.current = price;
  }, [price]);

  const maxAbs = Math.max(1, ...(state?.rows ?? []).map((row) => Math.abs(row.pnl)));
  const rows = useMemo(() => {
    const list = [...(state?.rows ?? [])];
    list.sort((a, b) => b.pnl - a.pnl);
    return list;
  }, [state]);

  const markers = useMemo(() => (state?.rows ?? []).flatMap((row) => row.markers.map((mark) => ({ ...mark, name: row.name }))).slice(-80), [state]);
  const selected = rows.find((row) => row.id === picked) ?? null;
  const pick = (id: string) => setPicked((current) => (current === id ? null : id));

  if (!state) return <main className="term"><p className="muted" style={{ padding: 16 }}>Connecting…</p></main>;

  const indexed = state.index;
  const span = indexed && indexed.head > indexed.target ? (indexed.head - indexed.cursor) / (indexed.head - indexed.target) : 0;

  return (
    <main className="term">
      <header className="topbar">
        <span className="word">EENDJES</span>
        <span className={`px ${flash ? "flash" : ""} ${(change ?? 0) >= 0 ? "up" : "down"}`}>{price == null ? "—" : price.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>
        <span className={(change ?? 0) >= 0 ? "up" : "down"}>{change == null ? "24h —" : `${change >= 0 ? "+" : ""}${(change * 100).toFixed(2)}%`}</span>
        <span className="muted">{state.coin}</span>
        <span><i className={`dot ${connected && state.liveMid ? "on" : ""}`} /> {connected ? (state.liveMid ? "HL mid" : "socket") : "offline"}</span>
        <span className="muted">rtt {latency == null ? "—" : `${latency} ms`}</span>
        <span className="sim">SIMULATION ONLY</span>
        <span className="muted" style={{ marginLeft: "auto" }}>{state.priceSource}</span>
      </header>
      <div className="stage">
      <section className="bars" aria-label="Net PnL by eendje">
        <div className="bar-row" style={{ cursor: "default" }}>
          <span className="name muted">name</span>
          <span className="muted">net</span>
          <span />
          <span className="today muted">today</span>
          <span className="pct muted">vs start</span>
          <span className="refill muted">refill</span>
          <span className="spark" />
        </div>
        {rows.map((row) => {
          const width = `${(Math.abs(row.pnl) / maxAbs) * 100}%`;
          const pct = row.start ? (row.pnl / row.start) * 100 : null;
          return (
            <button key={row.id} className={`bar-row ${picked === row.id ? "on" : ""}`} onClick={() => pick(row.id)}>
              <span className="name">{row.name}</span>
              <strong className={row.pnl >= 0 ? "up" : "down"}>{num(row.pnl, 1)}</strong>
              <span className="diverge" aria-hidden="true">
                <span><i className="down" style={{ width: row.pnl < 0 ? width : "0%" }} /></span>
                <span><i className="up" style={{ width: row.pnl > 0 ? width : "0%" }} /></span>
              </span>
              <span className={`today ${(row.todayPnl ?? 0) >= 0 ? "up" : "down"}`}>{row.todayPnl == null ? "—" : num(row.todayPnl, 1)}</span>
              <span className="pct">{pct == null ? "—" : `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`}</span>
              <span className={`refill ${row.refills > 0 ? "down" : ""}`}>{row.refills ? `−${row.refills}` : "0"}</span>
              <span className="spark"><Spark points={row.curve} /></span>
            </button>
          );
        })}
      </section>
      {picked && selected && (
        <section className="panel">
          <h2>{selected.name} <span>{selected.leverage}× · rr {selected.rr ?? "—"} · exp {num(selected.expectancy, 2)} · bust {selected.liqRate == null ? "—" : `${(selected.liqRate * 100).toFixed(0)}%`} · cost {num(selected.avgCostBps, 1)} bps · {selected.confidence ?? "—"} · {selected.liveN} tick / {selected.backfillN} candle</span></h2>
          <div className="detail">
          <LineChart
            points={selected.curve.map((point) => ({ t: point.t, eq: point.net }))}
            marks={[
              ...(selected.refillMarks ?? []).map((mark) => ({ t: mark.t, kind: "refill" })),
              ...(selected.trades ?? []).filter((trade) => trade.reason === "bust").map((trade) => ({ t: trade.exitT, kind: "bust" })),
            ]}
          />
          <div className="scroll">
            <table>
              <thead><tr><th className="name">entry</th><th>exit</th><th>px</th><th>pnl</th><th>cost</th><th>why</th></tr></thead>
              <tbody>
                {(selected.trades ?? []).map((trade, index) => (
                  <tr key={`${trade.t}-${index}`}>
                    <td className="name">{new Date(trade.t).toISOString().slice(11, 19)}</td>
                    <td>{new Date(trade.exitT).toISOString().slice(11, 19)}</td>
                    <td>{trade.entry.toFixed(1)} → {trade.exit.toFixed(1)}</td>
                    <td className={trade.pnl >= 0 ? "up" : "down"}>{num(trade.pnl, 2)}</td>
                    <td>{num(trade.cost, 2)}</td>
                    <td className={trade.reason === "bust" ? "down" : ""}>{trade.reason === "bust" ? "LIQ" : trade.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </div>
        </section>
      )}

      <section className="grid">
        <section className="panel">
          <h2>PRICE <span>Hyperliquid {state.liveMid ? "mid + candleSnapshot" : "candle"} · {state.updatedAt ? `${Math.max(0, Math.round((Date.now() - state.updatedAt) / 1000))}s` : "—"}</span></h2>
          <CandleChart candles={state.candles ?? []} markers={markers} />
        </section>
        <section className="panel">
          <h2>TOTAL <span>segment = |net| · click selects</span></h2>
          <PortfolioRing rows={rows} total={state.aggregatePnl} active={picked} onPick={pick} />
        </section>
        <div className="bottom">
          <section className="panel">
            <h2>TAPE <span>Papertrade closes · {state.eventCount} indexed</span></h2>
            <div className="scroll">
              <table>
                <tbody>
                  {(state.tapeRows ?? []).map((row, index) => (
                    <tr key={`${row.time}-${index}`}>
                      <td className="name">{new Date(row.time).toISOString().slice(11, 19)}</td>
                      <td className="name">{row.kind === "liquidation" ? "LIQ" : "CLOSE"}</td>
                      <td>{row.coin}</td>
                      <td className={row.side > 0 ? "up" : "down"}>{row.side > 0 ? "L" : "S"}</td>
                      <td>{row.price.toFixed(1)}</td>
                      <td>{row.leverage}×</td>
                      <td className="name">{row.wallet.slice(0, 8)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="panel">
            <h2>MATRIX <span>BH + OOS · outline = echt</span></h2>
            <Matrix findings={state.findings ?? []} />
          </section>
        </div>
      </section>
      </div>
      <footer className="foot">
        <span>index {indexedLabel(indexed)} {span ? `${(span * 100).toFixed(1)}%` : ""}</span>
        <span>store {state.storeMode} · events {indexed?.events ?? state.eventCount}</span>
        <span>settle median {state.validation?.medianAbsBps == null ? "—" : `${state.validation.medianAbsBps.toFixed(2)} bps`} n={state.validation?.n ?? 0}</span>
        <span>liq events {state.liqCount}</span>
        {indexed?.lastError && <span>rpc {indexed.lastError.slice(0, 80)}</span>}
        {state.error && <span>{state.error}</span>}
      </footer>
    </main>
  );
}

function indexedLabel(index: State["index"]): string {
  if (!index) return "waiting";
  return `${index.cursor} → ${index.target} / head ${index.head}`;
}

function Spark({ points }: { points: { net: number }[] }) {
  const slice = points.slice(-32);
  if (slice.length < 2) return null;
  const min = Math.min(...slice.map((point) => point.net));
  const max = Math.max(...slice.map((point) => point.net));
  const span = max - min || 1;
  const d = slice.map((point, index) => `${index === 0 ? "M" : "L"}${index},${18 - ((point.net - min) / span) * 16}`).join(" ");
  const up = slice[slice.length - 1].net >= slice[0].net;
  return <svg width="64" height="20" aria-hidden="true"><path d={d} fill="none" stroke={up ? "#3dd68c" : "#f0455a"} strokeWidth="1" /></svg>;
}

function LineChart({ points, marks }: { points: { t: number; eq: number }[]; marks: { t: number; kind: string }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = points.length ? points[points.length - 1].eq : 0;
  const stamp = `${points.length}:${marks.length}:${last}`;
  useEffect(() => {
    if (!ref.current || points.length < 2) return;
    const up = points[points.length - 1].eq >= points[0].eq;
    const chart = createChart(ref.current, {
      layout: { background: { type: ColorType.Solid, color: "#0b0d10" }, textColor: "#8b929c", fontFamily: "IBM Plex Mono, monospace" },
      grid: { vertLines: { color: "#161b22" }, horzLines: { color: "#161b22" } },
      rightPriceScale: { borderColor: "#232830" },
      timeScale: { borderColor: "#232830", timeVisible: true },
      crosshair: { vertLine: { color: "#3a414c" }, horzLine: { color: "#3a414c" } },
      width: ref.current.clientWidth,
      height: 160,
    });
    const series = chart.addLineSeries({ color: up ? "#3dd68c" : "#f0455a", lineWidth: 1, priceLineVisible: false });
    const data: { time: UTCTimestamp; value: number }[] = [];
    let prev = -1;
    for (const point of points) {
      const time = Math.floor(point.t / 1000);
      if (time <= prev) continue;
      prev = time;
      data.push({ time: time as UTCTimestamp, value: point.eq });
    }
    if (data.length >= 2) series.setData(data);
    const seen = new Set<number>();
    const pins = marks
      .map((mark) => ({ ...mark, time: Math.floor(mark.t / 1000) }))
      .sort((a, b) => a.time - b.time)
      .filter((mark) => {
        if (seen.has(mark.time) || mark.time < data[0]?.time || mark.time > data[data.length - 1]?.time) return false;
        seen.add(mark.time);
        return true;
      });
    series.setMarkers(pins.map((mark) => ({
      time: mark.time as UTCTimestamp,
      position: "inBar" as const,
      color: mark.kind === "bust" ? "#f0455a" : "#d8a657",
      shape: "circle" as const,
      text: mark.kind === "bust" ? "LIQ" : "REFILL",
    })));
    chart.timeScale().fitContent();
    const observer = new ResizeObserver(() => chart.applyOptions({ width: ref.current?.clientWidth ?? 300 }));
    observer.observe(ref.current);
    return () => { observer.disconnect(); chart.remove(); };
  }, [stamp]);
  return <div ref={ref} style={{ height: 160 }} />;
}

function PortfolioRing({ rows, total, active, onPick }: { rows: Row[]; total: number; active: string | null; onPick: (id: string) => void }) {
  const cx = 110;
  const cy = 88;
  const r = 62;
  const width = 16;
  const sum = rows.reduce((acc, row) => acc + Math.abs(row.pnl), 0);
  const flat = sum === 0;
  let angle = -Math.PI / 2;
  const arcs = rows.map((row) => {
    const frac = flat ? 1 / Math.max(1, rows.length) : Math.abs(row.pnl) / sum;
    const sweep = frac * Math.PI * 2;
    const start = angle;
    angle += sweep;
    const span = sweep > 0.08 ? sweep - 0.03 : Math.max(sweep * 0.85, 0.004);
    return { row, start, span, color: row.pnl > 0 ? "#3dd68c" : row.pnl < 0 ? "#f0455a" : "#3a414c" };
  });
  return (
    <svg className="ring" viewBox="0 0 220 180" role="img" aria-label={`portfolio net ${total.toFixed(0)}`}>
      {arcs.map((arc) => (
        <path key={arc.row.id} d={donut(cx, cy, r, width, arc.start, arc.start + arc.span)} fill={arc.color} stroke={arc.row.id === active ? "#e6e8eb" : "none"} strokeWidth="1" onClick={() => onPick(arc.row.id)}>
          <title>{`${arc.row.name} ${arc.row.pnl.toFixed(0)}`}</title>
        </path>
      ))}
      <text x={cx} y={cy - 4} textAnchor="middle" fill="#e6e8eb" fontSize="18">{total.toFixed(0)}</text>
      <text x={cx} y={cy + 14} textAnchor="middle" fill="#8b929c" fontSize="10">NET</text>
    </svg>
  );
}

function donut(cx: number, cy: number, r: number, width: number, start: number, end: number): string {
  const span = Math.max(0.004, end - start);
  const a0 = start;
  const a1 = start + span;
  const large = span > Math.PI ? 1 : 0;
  const p = (radius: number, angle: number) => [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  const [x0, y0] = p(r, a0);
  const [x1, y1] = p(r, a1);
  const [x2, y2] = p(r - width, a1);
  const [x3, y3] = p(r - width, a0);
  return `M ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1} L ${x2} ${y2} A ${r - width} ${r - width} 0 ${large} 0 ${x3} ${y3} Z`;
}

function Matrix({ findings }: { findings: Finding[] }) {
  const cols = ["ret1", "ret5", "ret15", "ret60", "liq5"];
  const rows = [...new Set(findings.map((find) => find.feature))].slice(0, 8);
  if (!rows.length) return <p className="muted" style={{ padding: 8 }}>No sample yet.</p>;
  return (
    <div className="heat">
      <span />
      {cols.map((col) => <span key={col} className="muted">{col}</span>)}
      {rows.map((feature) => (
        <span key={feature} style={{ display: "contents" }}>
          <span className="muted">{feature}</span>
          {cols.map((col) => {
            const cell = findings.find((find) => find.feature === feature && find.target === col);
            const rho = cell?.rhoIs ?? 0;
            const mag = Math.min(0.7, Math.abs(rho));
            const color = rho >= 0 ? `rgba(61,214,140,${mag})` : `rgba(240,69,90,${mag})`;
            return <span key={col} className={`cell ${cell?.label === "echt" ? "sig" : ""}`} style={{ background: cell ? color : "transparent" }} title={cell ? `${rho.toFixed(3)} ${cell.label}` : ""}>{cell ? rho.toFixed(2) : ""}</span>;
          })}
        </span>
      ))}
    </div>
  );
}

function CandleChart({ candles, markers }: { candles: Candle[]; markers: { t: number; side: number; kind: string; name: string }[] }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || candles.length < 2) return;
    const chart = createChart(node, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#101318" }, textColor: "#8b929c" },
      grid: { vertLines: { color: "#1a1e24" }, horzLines: { color: "#1a1e24" } },
      rightPriceScale: { borderColor: "#232830" },
      timeScale: { borderColor: "#232830" },
    });
    const series = chart.addCandlestickSeries({
      upColor: "#3dd68c",
      downColor: "#f0455a",
      borderVisible: false,
      wickUpColor: "#3dd68c",
      wickDownColor: "#f0455a",
    });
    const data = candles.map((bar) => ({
      time: Math.floor(bar.t / 1000) as UTCTimestamp,
      open: bar.o,
      high: bar.h,
      low: bar.l,
      close: bar.c,
    })).filter((bar, index, all) => index === 0 || bar.time !== all[index - 1].time);
    series.setData(data);
    const times = new Set(data.map((bar) => bar.time));
    series.setMarkers(markers.flatMap((mark) => {
      const time = Math.floor(mark.t / 1000) as UTCTimestamp;
      if (!times.has(time)) return [];
      const liq = mark.kind === "bust";
      return [{
        time,
        position: mark.side > 0 ? "belowBar" as const : "aboveBar" as const,
        color: liq ? "#f0455a" : mark.side > 0 ? "#3dd68c" : "#f0455a",
        shape: liq ? "circle" as const : mark.side > 0 ? "arrowUp" as const : "arrowDown" as const,
        text: liq ? "x" : "",
      }];
    }).slice(-40));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [candles, markers]);
  return <div className="chart" ref={ref} />;
}
