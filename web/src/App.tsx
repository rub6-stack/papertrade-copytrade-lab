import { useEffect, useMemo, useRef, useState } from "react";
import { createChart, ColorType, type UTCTimestamp } from "lightweight-charts";

type Row = {
  id: string;
  name: string;
  pnl: number;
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
  markers: { t: number; side: number; kind: string; pnl: number }[];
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
type SortKey = "pnl" | "n" | "winRate" | "maxDrawdown" | "oosNet";

function num(value: number | null | undefined, digits = 1): string {
  if (value == null || Number.isNaN(value)) return "—";
  return value.toFixed(digits);
}

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [tick, setTick] = useState<Tick | null>(null);
  const [flash, setFlash] = useState(false);
  const [sort, setSort] = useState<SortKey>("pnl");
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

  const rows = useMemo(() => {
    const list = [...(state?.rows ?? [])];
    list.sort((a, b) => {
      const av = a[sort] ?? -Infinity;
      const bv = b[sort] ?? -Infinity;
      return Number(bv) - Number(av);
    });
    return list;
  }, [state, sort]);

  const markers = useMemo(() => (state?.rows ?? []).flatMap((row) => row.markers.map((mark) => ({ ...mark, name: row.name }))).slice(-80), [state]);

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

      <section className="grid">
        <section className="panel">
          <h2>PRICE <span>Hyperliquid {state.liveMid ? "mid + candleSnapshot" : "candle"} · {state.updatedAt ? `${Math.max(0, Math.round((Date.now() - state.updatedAt) / 1000))}s` : "—"}</span></h2>
          <CandleChart candles={state.candles ?? []} markers={markers} />
        </section>
        <section className="panel">
          <h2>BOOK <span>net after refill · click a column</span></h2>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th className="name">name</th>
                  <th onClick={() => setSort("pnl")}>net</th>
                  <th>lives</th>
                  <th onClick={() => setSort("winRate")}>win</th>
                  <th onClick={() => setSort("n")}>n</th>
                  <th onClick={() => setSort("maxDrawdown")}>dd</th>
                  <th onClick={() => setSort("oosNet")}>oos</th>
                  <th>rr</th>
                  <th>exp</th>
                  <th>bust</th>
                  <th>cost</th>
                  <th>live</th>
                  <th>conf</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} title={row.honest}>
                    <td className="name">{row.name}</td>
                    <td className={row.pnl >= 0 ? "up" : "down"}>{num(row.pnl, 0)}</td>
                    <td className={row.refills > 0 ? "down" : ""}>{row.refills ? `−${row.refills}` : "0"}</td>
                    <td>{row.winRate == null ? "—" : `${(row.winRate * 100).toFixed(0)}%`}</td>
                    <td>{row.n}</td>
                    <td>{num(row.maxDrawdown, 0)}</td>
                    <td className={(row.oosNet ?? 0) >= 0 ? "up" : "down"}>{num(row.oosNet, 1)}</td>
                    <td>{row.rr == null ? "—" : row.rr.toFixed(0)}</td>
                    <td>{num(row.expectancy, 2)}</td>
                    <td>{row.liqRate == null ? "—" : `${(row.liqRate * 100).toFixed(0)}%`}</td>
                    <td title={row.avgWin != null && row.avgLoss != null ? `avg win ${row.avgWin.toFixed(2)} / avg loss ${row.avgLoss.toFixed(2)}` : ""}>{num(row.avgCostBps, 1)}</td>
                    <td title={`${row.liveN} tick / ${row.backfillN} candle`}>{row.confidence == null ? "—" : num(row.liveNet, 0)}</td>
                    <td>{row.confidence ?? "—"}</td>
                    <td><Spark points={row.curve} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <div className="bottom">
          <section className="panel">
            <h2>CORE</h2>
            <div className="gauge"><Gauge pnl={state.aggregatePnl} /></div>
          </section>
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

function Gauge({ pnl }: { pnl: number }) {
  const clamped = Math.max(-1, Math.min(1, pnl / 1000));
  const angle = -90 + clamped * 90;
  return (
    <svg width="140" height="90" viewBox="0 0 140 90" role="img" aria-label={`net ${pnl.toFixed(0)}`}>
      <path d="M15 75 A55 55 0 0 1 125 75" fill="none" stroke="#232830" strokeWidth="8" />
      <path d="M15 75 A55 55 0 0 1 125 75" fill="none" stroke={pnl >= 0 ? "#3dd68c" : "#f0455a"} strokeWidth="8" strokeDasharray={`${(clamped + 1) * 86} 200`} />
      <text x="70" y="68" textAnchor="middle" fill="#e6e8eb" fontFamily="IBM Plex Mono, monospace" fontSize="16">{pnl.toFixed(0)}</text>
      <text x="70" y="84" textAnchor="middle" fill="#8b929c" fontSize="10">NET {angle > 0 ? "" : ""}</text>
    </svg>
  );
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
