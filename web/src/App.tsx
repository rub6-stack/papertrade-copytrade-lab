import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createChart, ColorType } from "lightweight-charts";
import { EngineRoom, Scanner } from "./engine";

type Row = {
  id: string;
  name: string;
  blurb: string;
  honest: string;
  equity: number;
  start: number;
  pnl: number;
  refills: number;
  injected: number;
  refillMarks: { t: number }[];
  quality?: { coverage: number; source: string };
  vsRandom?: number | null;
  maxDrawdown: number;
  n: number;
  winRate: number | null;
  liqs: number;
  liqRate: number | null;
  grossBps: number | null;
  netBps: number | null;
  isNet: number | null;
  oosNet: number | null;
  leverage: number;
  notes: string[];
  curve: { t: number; eq: number; net: number }[];
  drawdown: { t: number; dd: number }[];
  markers: { t: number; side: number; kind: string; pnl: number; lev: number }[];
};

type Finding = { feature: string; target: string; rhoIs: number; rhoOos: number | null; label: "echt" | "toeval"; side: 1 | -1; n: number };

type State = {
  ready: boolean;
  coin: string;
  startingEquity: number;
  price: number | null;
  priceSource: string;
  eventCount: number;
  liqCount: number;
  notes: string[];
  aggregatePnl: number;
  bestId: string | null;
  rows: Row[];
  regimes: { id: string; lev: number; netBps: number | null; liqRate: number | null; n: number; pnl: number }[];
  kills: { at: number; name: string; generation: number; weekPnl: number; reason: string }[];
  generation: number;
  error: string | null;
  findings?: Finding[];
  validation?: { n: number; medianAbsBps: number | null; p90AbsBps: number | null; scale: number; note: string } | null;
  liveMid?: boolean;
  storeMode?: string;
};

const modes = ["ENGINE", "SCAN", "DETAIL", "CHECK"] as const;

function euro(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(0)}`;
}

function LineChart({ points, color, marks }: { points: { t: number; eq: number }[]; color: string; marks?: { t: number }[] }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || points.length < 2) return;
    const chart = createChart(node, {
      height: 240,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8fb9b0" },
      grid: { vertLines: { color: "#13221f" }, horzLines: { color: "#13221f" } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false },
    });
    const series = chart.addLineSeries({ color, lineWidth: 2 });
    const data = points.map((point) => ({ time: Math.floor(point.t / 1000) as never, value: point.eq }));
    const unique = data.filter((point, index) => index === 0 || point.time !== data[index - 1].time);
    series.setData(unique);
    const seen = new Set(unique.map((point) => point.time));
    series.setMarkers((marks ?? []).flatMap((mark) => {
      const time = Math.floor(mark.t / 1000) as never;
      if (!seen.has(time)) return [];
      return [{ time, position: "aboveBar" as const, color: "#ff5d73", shape: "circle" as const, text: "†" }];
    }));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points, color, marks]);
  return <div className="chart" ref={ref} />;
}

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [mode, setMode] = useState<(typeof modes)[number]>("ENGINE");
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer = 0;
    const pull = () => fetch("/api/state").then((res) => res.json()).then(setState).catch(() => undefined);
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${proto}://${location.host}/ws`);
      socket.onmessage = (event) => setState(JSON.parse(event.data));
      socket.onclose = () => {
        timer = window.setTimeout(connect, 1500);
      };
    };
    void pull();
    connect();
    return () => {
      socket?.close();
      window.clearTimeout(timer);
    };
  }, []);

  const pick = useCallback((id: string) => {
    setPicked(id);
    setMode("DETAIL");
  }, []);

  const selected = useMemo(() => state?.rows.find((row) => row.id === (picked ?? state.bestId)) ?? state?.rows[0], [state, picked]);
  const log = useMemo(() => {
    if (!state) return [];
    const lines: string[] = [];
    for (const row of state.rows) {
      for (const mark of row.markers.slice(-2)) {
        lines.push(`TRADE ${row.name} ${mark.kind.toUpperCase()} ${mark.side > 0 ? "LONG" : "SHORT"} ${mark.pnl.toFixed(1)}`);
      }
      if (row.liqs > 0) lines.push(`BURST ${row.name} LIQ ${row.liqs} REIGNITE −${row.refills}`);
    }
    for (const kill of state.kills) lines.push(`EJECT ${kill.name} NET ${kill.weekPnl.toFixed(0)} GEN ${kill.generation}`);
    for (const find of (state.findings ?? []).filter((item) => item.label === "echt").slice(0, 3)) {
      lines.push(`ANOMALY ${find.feature} → ${find.target}`);
    }
    return lines.slice(-16);
  }, [state]);

  if (!state) return <main className="ship"><p className="hud">SPINNING UP REACTOR…</p></main>;

  const minutes = Math.max(1, state.rows[0]?.curve.length ?? 1);
  const trades = state.rows.reduce((sum, row) => sum + row.n, 0);
  const rpm = trades / minutes;
  const temp = Math.max(0, ...state.rows.map((row) => row.maxDrawdown));
  const fuel = state.rows.reduce((sum, row) => sum + row.equity, 0);
  const injected = state.rows.reduce((sum, row) => sum + row.injected, 0);

  return (
    <main className="ship">
      <header className="hud-top">
        <div>
          <p className="kicker">SIMULATION ONLY · NO WALLET · NO ORDERS</p>
          <h1>EENDJES <span>ENGINE</span></h1>
        </div>
        <div className="row">
          {modes.map((name) => (
            <button key={name} className={mode === name ? "on" : "ghost"} onClick={() => setMode(name)}>{name}</button>
          ))}
          <button className="ghost" onClick={() => fetch(`/api/coin/${state.coin === "BTC" ? "ETH" : "BTC"}`).then((res) => res.json()).then(setState)}>{state.coin}</button>
          <span className="badge">{state.liveMid ? "HL TICK" : "CANDLE"} {state.price ? state.price.toFixed(1) : "—"}</span>
        </div>
      </header>

      {mode === "ENGINE" && (
        <EngineRoom
          rows={state.rows}
          pnl={state.aggregatePnl}
          price={state.price}
          feeds={{ mid: Boolean(state.liveMid), events: state.eventCount, apes: state.liqCount }}
          kills={state.kills}
          onPick={pick}
        />
      )}
      {mode === "SCAN" && (
        <Scanner
          findings={state.findings ?? []}
          onSpawn={(feature, target, side) => {
            void fetch("/api/spawn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ feature, target, side }) })
              .then(() => fetch("/api/state"))
              .then((res) => res.json())
              .then(setState);
          }}
        />
      )}
      {mode === "DETAIL" && selected && (
        <section className="grid2 detail">
          <article className="card">
            <div className="kicker">{selected.name} · {selected.leverage}× · NET = EQUITY − FUEL IN</div>
            <div className={`big ${selected.pnl >= 0 ? "pos" : "neg"}`}>{euro(selected.pnl)}</div>
            <p className={selected.refills > 0 ? "neg" : "meta"}>−{selected.refills} LIVES · {selected.liqs} BURSTS · IN {selected.injected.toFixed(0)} · EQ {selected.equity.toFixed(0)}</p>
            <LineChart points={selected.curve.map((point) => ({ t: point.t, eq: point.net }))} marks={selected.refillMarks} color={selected.pnl >= 0 ? "#5dffe0" : "#ff5d73"} />
            <p className="note">{selected.honest}</p>
          </article>
          <article className="card">
            <div className="kicker">IS / OOS · VS COINFLIP</div>
            <p className="meta">{selected.n} trades · win {selected.winRate == null ? "—" : `${(selected.winRate * 100).toFixed(0)}%`} · IS {selected.isNet?.toFixed(1) ?? "—"} bps · OOS {selected.oosNet?.toFixed(1) ?? "—"} bps</p>
            <p className="meta">vs munt {selected.vsRandom == null ? "—" : euro(selected.vsRandom)} · tape {selected.quality ? `${Math.round(selected.quality.coverage * 100)}%` : "—"}</p>
            <LineChart points={selected.drawdown.map((point) => ({ t: point.t, eq: point.dd }))} color="#d6ff4a" />
            {state.regimes.filter((item) => item.id === selected.id).map((item) => (
              <p key={item.lev} className="meta">{item.lev}× {item.lev >= 250 ? "RESEARCH" : ""} · {euro(item.pnl)} · liq {item.liqRate == null ? "—" : `${(item.liqRate * 100).toFixed(0)}%`}</p>
            ))}
          </article>
        </section>
      )}
      {mode === "CHECK" && (
        <article className="card detail">
          <div className="kicker">SETTLE CALIBRATION</div>
          <p className="big">{state.validation?.medianAbsBps == null ? "—" : `${state.validation.medianAbsBps.toFixed(2)} bps`}</p>
          <p className="note">{state.validation?.note} p90 {state.validation?.p90AbsBps?.toFixed(2) ?? "—"} · n {state.validation?.n ?? 0} · scale {state.validation?.scale ?? 1}</p>
        </article>
      )}

      <footer className="hud-bottom">
        <div className="gauges">
          <Gauge label="RPM" value={rpm.toFixed(2)} hint="trades / min" />
          <Gauge label="TEMP" value={temp.toFixed(0)} hint="drawdown" hot={temp > 200} />
          <Gauge label="FUEL" value={`${fuel.toFixed(0)}/${injected.toFixed(0)}`} hint="equity / injected" />
          <Gauge label="CORE" value={euro(state.aggregatePnl)} hint="net pnl" hot={state.aggregatePnl < 0} />
        </div>
        <pre className="terminal" aria-label="engine log">
          {log.length === 0 ? "AWAITING SIMULATION TRAFFIC…" : log.join("\n")}
          <span className="caret"> ▋</span>
        </pre>
      </footer>
      {state.error && <p className="note">{state.error}</p>}
    </main>
  );
}

function Gauge({ label, value, hint, hot }: { label: string; value: string; hint: string; hot?: boolean }) {
  return (
    <div className={`gauge ${hot ? "hot" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <em>{hint}</em>
    </div>
  );
}
