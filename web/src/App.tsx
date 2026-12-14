import { useEffect, useMemo, useRef, useState } from "react";
import { createChart, ColorType } from "lightweight-charts";
import { Avatar } from "./avatars";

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

type State = {
  ready: boolean;
  coin: string;
  startingEquity: number;
  price: number | null;
  priceSource: string;
  coverage: string;
  eventCount: number;
  liqCount: number;
  notes: string[];
  aggregatePnl: number;
  bestId: string | null;
  rows: Row[];
  regimes: { id: string; lev: number; netBps: number | null; liqRate: number | null; n: number; pnl: number }[];
  correlations: { id: string; levVsLiq: number | null; levVsNet: number | null }[];
  buckets: { label: string; n: number; pUp: number | null; avgRetBps: number | null; avgAbsBps: number | null }[];
  scatter: { x: number; y: number }[];
  ratio: { x: number; y: number }[];
  kills: { at: number; name: string; generation: number; weekPnl: number; reason: string }[];
  generation: number;
  error: string | null;
  findings?: { feature: string; target: string; rhoIs: number; rhoOos: number | null; label: "echt" | "toeval"; side: 1 | -1; n: number }[];
  validation?: { n: number; medianAbsBps: number | null; p90AbsBps: number | null; scale: number; note: string } | null;
  liveMid?: boolean;
  storeMode?: string;
};

const tabs = ["Overzicht", "Eendje", "Regime", "Flow", "Evolutie", "Enge dingen", "Check"] as const;

function euro(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)} euro`;
}

function LineChart({ points, color, marks }: { points: { t: number; eq: number }[]; color: string; marks?: { t: number }[] }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || points.length < 2) return;
    const chart = createChart(node, {
      height: 280,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#6d655c" },
      grid: { vertLines: { color: "#f0ebe3" }, horzLines: { color: "#f0ebe3" } },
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
      return [{ time, position: "aboveBar" as const, color: "#a33b32", shape: "circle" as const, text: "†" }];
    }));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points, color, marks]);
  return <div className="chart" ref={ref} />;
}

export function App() {
  const [state, setState] = useState<State | null>(null);
  const [tab, setTab] = useState<(typeof tabs)[number]>("Overzicht");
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

  const selected = useMemo(() => state?.rows.find((row) => row.id === (picked ?? state.bestId)) ?? state?.rows[0], [state, picked]);
  const maxAbs = Math.max(1, ...(state?.rows.map((row) => Math.abs(row.pnl)) ?? [1]));

  if (!state) return <main className="app"><p>Laden…</p></main>;

  return (
    <main className="app">
      <header className="top">
        <div>
          <h1>Eendjes<span>lab</span></h1>
          <p className="sub">Papieren simulator op Papertrade-afrekening. Geen wallet, geen orders, geen echt geld. Elk eendje begint op {state.startingEquity.toFixed(0)} euro.</p>
        </div>
        <div className="row">
          <span className="badge">{state.liveMid ? "HL mid" : "candle"} · {state.storeMode ?? "tape"}</span>
          <span className="badge">{state.coin} {state.price ? state.price.toFixed(1) : "—"}</span>
          <button className="ghost" onClick={() => fetch(`/api/coin/${state.coin === "BTC" ? "ETH" : "BTC"}`).then((res) => res.json()).then(setState)}>BTC / ETH</button>
        </div>
      </header>

      <section className="hero">
        <article className="card">
          <div className="kicker">Som van alle eendjes</div>
          <div className={`big ${state.aggregatePnl >= 0 ? "pos" : "neg"}`}>{euro(state.aggregatePnl)}</div>
          <p className="meta">{state.priceSource || "koers laden"} · events {state.eventCount} · liquidaties {state.liqCount} · dekking {state.coverage}</p>
        </article>
        <article className={`card ${selected && selected.pnl > 0 ? "confetti" : ""}`}>
          <div className="kicker">Beste op dit venster</div>
          <div className="big">{selected?.name ?? "—"}</div>
          <p className={selected && selected.pnl >= 0 ? "pos" : "neg"}>{selected ? euro(selected.pnl) : ""}</p>
        </article>
      </section>

      <nav className="tabs">
        {tabs.map((name) => (
          <button key={name} className={tab === name ? "on" : ""} onClick={() => setTab(name)}>{name}</button>
        ))}
      </nav>

      {tab === "Overzicht" && (
        <div className="list">
          {state.rows.map((row) => (
            <button key={row.id} className={`eend ${row.id === selected?.id ? "on" : ""} ${row.liqs > 0 ? "boom" : ""} ${row.pnl > 0 && row.liqs === 0 && row.n >= 3 ? "flame" : ""}`} onClick={() => { setPicked(row.id); setTab("Eendje"); }} title={row.honest}>
              <Avatar id={row.id} />
              <span>
                <strong>{row.name}</strong>
                <span className="meta"> · {row.blurb}</span>
                <div className="meta">{row.quality ? `${Math.round(row.quality.coverage * 100)}% tape` : ""} {row.vsRandom != null ? `· vs munt ${euro(row.vsRandom)}` : ""}</div>
                <div className="track"><span style={{ width: `${(Math.abs(row.pnl) / maxAbs) * 100}%`, background: row.pnl >= 0 ? "#76ff7a" : "#ff5d73" }} /></div>
              </span>
              <span className={row.pnl >= 0 ? "pos" : "neg"}>
                {euro(row.pnl)}
                <div className="meta">saldo {row.equity.toFixed(0)}</div>
                <div className={row.refills > 0 ? "neg" : "meta"}>−{row.refills} levens · liq {row.liqs}</div>
              </span>
            </button>
          ))}
        </div>
      )}

      {tab === "Eendje" && selected && (
        <section className="grid2">
          <article className="card">
            <div className="kicker">{selected.name} · {selected.leverage}× · netto = saldo − ingelegd</div>
            <div className={`big ${selected.pnl >= 0 ? "pos" : "neg"}`}>{euro(selected.pnl)}</div>
            <p className={selected.refills > 0 ? "neg" : "meta"}>−{selected.refills} levens · {selected.liqs} liquidaties · ingelegd {selected.injected.toFixed(0)} · saldo {selected.equity.toFixed(0)}</p>
            <LineChart points={selected.curve.map((point) => ({ t: point.t, eq: point.net }))} marks={selected.refillMarks} color={selected.pnl >= 0 ? "#1f7a4d" : "#a33b32"} />
            <p className="note" title={selected.notes.join(" ")}>{selected.honest}</p>
          </article>
          <article className="card">
            <div className="kicker">Drawdown op de netto-lijn (euro)</div>
            <LineChart points={selected.drawdown.map((point) => ({ t: point.t, eq: point.dd }))} color="#9a6b2f" />
            <p className="meta" title="n, win, liq, bruto, netto, IS, OOS">
              {selected.n} trades · win {selected.winRate == null ? "—" : `${(selected.winRate * 100).toFixed(0)}%`} · liq {selected.liqRate == null ? "—" : `${(selected.liqRate * 100).toFixed(0)}%`} · netto {selected.netBps == null ? "—" : `${selected.netBps.toFixed(1)} bps`} · IS {selected.isNet?.toFixed(1) ?? "—"} · OOS {selected.oosNet?.toFixed(1) ?? "—"}
            </p>
          </article>
        </section>
      )}

      {tab === "Regime" && selected && (
        <article className="card">
          <div className="kicker">Hefboom van {selected.name}. Hover voor bust en bps. 250× en hoger zijn onderzoeksstanden.</div>
          <div className="list" style={{ marginTop: 12 }}>
            {state.regimes.filter((item) => item.id === selected.id).map((item) => (
              <div key={item.lev} title={`n ${item.n}, liq ${item.liqRate == null ? "—" : (item.liqRate * 100).toFixed(0) + "%"}, netto ${item.netBps?.toFixed(2) ?? "—"} bps`} className="eend" style={{ cursor: "default" }}>
                <span>{item.lev}× {item.lev >= 250 ? "· niet aanbevolen" : ""}</span>
                <span className={(item.pnl ?? 0) >= 0 ? "pos" : "neg"}>{euro(item.pnl)}</span>
              </div>
            ))}
          </div>
          <p className="note">{state.correlations.find((item) => item.id === selected.id)?.levVsLiq == null ? "Te weinig trades voor een correlatie." : `Correlatie hefboom ↔ liquidatie ${(state.correlations.find((item) => item.id === selected.id)!.levVsLiq! * 100).toFixed(0)}%.`}</p>
        </article>
      )}

      {tab === "Flow" && (
        <section className="grid2">
          <article className="card">
            <div className="kicker">Ape-bucket → volgende candle</div>
            {state.buckets.every((bucket) => bucket.n === 0) ? <p className="note">Nog geen ape-telling in dit venster. Er wordt niets ingevuld.</p> : state.buckets.map((bucket) => (
              <p key={bucket.label} className="meta" title="kans omhoog en gemiddelde return">{bucket.label}: n {bucket.n}, P(up) {bucket.pUp == null ? "—" : `${(bucket.pUp * 100).toFixed(0)}%`}, gem {bucket.avgRetBps?.toFixed(2) ?? "—"} bps, |move| {bucket.avgAbsBps?.toFixed(2) ?? "—"}</p>
            ))}
          </article>
          <article className="card">
            <div className="kicker">Long-aandeel tegen de volgende move</div>
            <Scatter points={state.ratio} />
            <p className="note">Punten alleen als er minstens vijf openers in de candle zaten.</p>
          </article>
        </section>
      )}

      {tab === "Evolutie" && (
        <article className="card">
          <div className="kicker">Kerkhof · generatie {state.generation}</div>
          <div className="grave">
            {state.kills.length === 0 ? <p className="note">Nog geen dode eendjes. De weektoets gebruikt netto inclusief bijvullingen.</p> : state.kills.map((kill, index) => (
              <div key={index} className="tomb"><Avatar id="skull" /><strong>{kill.name}</strong><div className="neg">{euro(kill.weekPnl)}</div><div className="meta">gen {kill.generation}</div></div>
            ))}
          </div>
        </article>
      )}

      {tab === "Enge dingen" && (
        <article className="card">
          <div className="kicker">Verbanden, gecorrigeerd voor veel testen</div>
          <div className="heat">
            {(state.findings ?? []).slice(0, 10).map((find) => (
              <i key={`${find.feature}-${find.target}`} style={{ background: find.label === "echt" ? "rgba(118,255,122,0.2)" : "rgba(255,93,115,0.12)" }}>
                {find.feature} → {find.target}<br />{find.label} · ρ {find.rhoIs.toFixed(2)}
                {find.label === "echt" && <button className="ghost" onClick={() => fetch("/api/spawn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(find) }).then(() => fetch("/api/state")).then((res) => res.json()).then(setState)}>spawn</button>}
              </i>
            ))}
          </div>
          <svg viewBox="0 0 320 140" className="scatter" aria-hidden="true">
            {(state.findings ?? []).filter((find) => find.label === "echt").slice(0, 6).map((find, index) => (
              <g key={`${find.feature}-net`}>
                <line x1={40} y1={20 + index * 18} x2={220} y2={70} stroke="#76ff7a" strokeWidth="1" />
                <text x="8" y={24 + index * 18} fill="#8ea394" fontSize="10">{find.feature}</text>
              </g>
            ))}
            <circle cx="220" cy="70" r="16" fill="none" stroke="#76ff7a" />
            <text x="248" y="74" fill="#e7f6e4" fontSize="11">volgende move</text>
          </svg>
          {(state.findings ?? []).length === 0 && <p className="note">Nog te weinig candles om een verband te meten. Er wordt niets verzonnen.</p>}
        </article>
      )}

      {tab === "Check" && (
        <article className="card">
          <div className="kicker">ptsettle tegen echte closes</div>
          <p className="big">{state.validation?.medianAbsBps == null ? "—" : `${state.validation.medianAbsBps.toFixed(2)} bps`}</p>
          <p className="meta">mediaan |fout| · p90 {state.validation?.p90AbsBps?.toFixed(2) ?? "—"} · n {state.validation?.n ?? 0} · holdback-schaal {state.validation?.scale ?? 1}</p>
          <p className="note">{state.validation?.note}</p>
        </article>
      )}
      {state.error && <p className="note">{state.error}</p>}
    </main>
  );
}

function Scatter({ points }: { points: { x: number; y: number }[] }) {
  if (!points.length) return <p className="note">Geen ratio-punten.</p>;
  const w = 320;
  const h = 200;
  const maxX = Math.max(...points.map((point) => point.x), 1);
  const maxY = Math.max(1, ...points.map((point) => Math.abs(point.y)));
  return (
    <svg className="scatter" viewBox={`0 0 ${w} ${h}`}>
      <line x1="0" y1={h / 2} x2={w} y2={h / 2} stroke="#243028" />
      {points.map((point, index) => (
        <circle key={index} cx={(point.x / maxX) * (w - 16) + 8} cy={h / 2 - (point.y / maxY) * (h / 2 - 8)} r="3" fill={point.y >= 0 ? "#76ff7a" : "#ff5d73"}>
          <title>{`${(point.x * 100).toFixed(0)}% long → ${point.y.toFixed(1)} bps`}</title>
        </circle>
      ))}
    </svg>
  );
}
