import { readFile } from "node:fs/promises";
import type { AppConfig } from "../config.js";
import { PRICE_SCALE } from "../settle/ptsettle.js";
import type { Bar, Coin, PtEvent, Side } from "./types.js";

const OPEN = "0x88451ea1189f73b554f0bf39c09868560ed149b3d788fcc933ff66ba926827f3";
const CLOSE = "0x87902ed2451849f465fc4d36a01d7f5c67b53af12f63ee85d2814a2d582f89bf";
const LIQ = "0x0c859bc5db091ba3b9dc10c00f8dfc78b1f0b7e2566d107253ae67c069ae5de8";

export interface Tape {
  bars: Bar[];
  events: PtEvent[];
  priceSource: string;
  priceError: string | null;
  coverage: "chain" | "file" | "sample" | "none";
  rawLogs: number;
  unmatchedLiqs: number;
  notes: string[];
  offHoursNow: boolean | null;
}

interface OpenMem {
  coin: Coin;
  wallet: string;
  side: Side;
  leverage: number;
  margin: number;
  price: number;
  time: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function getJson(url: string, timeoutMs = 20000): Promise<unknown> {
  const response = await fetch(url, { headers: { accept: "application/json", "user-agent": "eendjeslab-readonly" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

function coinOf(id: number): Coin | null {
  if (id === 0) return "BTC";
  if (id === 1) return "ETH";
  return null;
}

function wordsOf(data: string): bigint[] {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  const out: bigint[] = [];
  for (let i = 0; i + 64 <= hex.length; i += 64) out.push(BigInt(`0x${hex.slice(i, i + 64)}`));
  return out;
}

function signed(value: bigint): number {
  const neg = value > (1n << 255n);
  const n = neg ? value - (1n << 256n) : value;
  return Number(n) / 1e18;
}

export async function loadBars(config: AppConfig, coin: Coin): Promise<{ bars: Bar[]; source: string }> {
  try {
    const hl = await loadHlBars(config, coin);
    if (hl.length >= 30) return { bars: hl.slice(-config.candleLimit), source: "Hyperliquid candleSnapshot" };
  } catch {
    /* Binance backfill below */
  }
  const symbol = coin === "BTC" ? "BTCUSDT" : "ETHUSDT";
  const bars: Bar[] = [];
  let end = Date.now();
  try {
    while (bars.length < config.candleLimit) {
      const limit = Math.min(1000, config.candleLimit - bars.length);
      const url = `${config.binanceDataUrl}/api/v3/klines?symbol=${symbol}&interval=1m&limit=${limit}&endTime=${end}`;
      const rows = (await getJson(url)) as [number, string, string, string, string, string][];
      if (!rows.length) break;
      const batch: Bar[] = rows.map((row) => ({
        t: row[0],
        o: Number(row[1]),
        h: Number(row[2]),
        l: Number(row[3]),
        c: Number(row[4]),
        v: Number(row[5]),
      }));
      bars.unshift(...batch.filter((bar) => bar.t < (bars[0]?.t ?? Infinity)));
      end = batch[0].t - 1;
      if (rows.length < limit) break;
      await sleep(120);
    }
    const unique = new Map<number, Bar>();
    for (const bar of bars) unique.set(bar.t, bar);
    return { bars: [...unique.values()].sort((a, b) => a.t - b.t).slice(-config.candleLimit), source: "Binance 1m alleen als backfill" };
  } catch (error) {
    const hl = await loadHlBars(config, coin);
    return { bars: hl, source: `Hyperliquid candleSnapshot (Binance niet bereikbaar: ${error instanceof Error ? error.message : "fout"})` };
  }
}

async function loadHlBars(config: AppConfig, coin: Coin): Promise<Bar[]> {
  const end = Date.now();
  const start = end - config.candleLimit * 60_000;
  const response = await fetch(config.hyperliquidInfoUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "candleSnapshot", req: { coin, interval: "1m", startTime: start, endTime: end } }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`HL candles ${response.status}`);
  const rows = (await response.json()) as { t: number; o: string; h: string; l: string; c: string; v: string }[];
  return rows.map((row) => ({ t: row.t, o: Number(row.o), h: Number(row.h), l: Number(row.l), c: Number(row.c), v: Number(row.v) }));
}

async function rpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(20000),
  });
  const body = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error) throw new Error(body.error.message || method);
  return body.result;
}

export async function loadChainEvents(config: AppConfig, range?: { fromBlock: number; toBlock: number }, rpcUrl?: string): Promise<{ events: PtEvent[]; rawLogs: number; unmatched: number; note: string; fromBlock: number; toBlock: number }> {
  const endpoint = rpcUrl || config.hyperEvmRpcUrl;
  const latest = Number(await rpc(endpoint, "eth_blockNumber", []));
  const fromBlock = range ? range.fromBlock : Math.max(0, latest - config.chainLookbackBlocks);
  const endBlock = range ? Math.min(latest, range.toBlock) : latest;
  const startBlk = (await rpc(endpoint, "eth_getBlockByNumber", [`0x${fromBlock.toString(16)}`, false])) as { timestamp: string };
  const head = (await rpc(endpoint, "eth_getBlockByNumber", [`0x${endBlock.toString(16)}`, false])) as { timestamp: string };
  const startTs = Number(startBlk.timestamp);
  const endTs = Number(head.timestamp);
  const opens = new Map<string, OpenMem>();
  const events: PtEvent[] = [];
  let rawLogs = 0;
  let unmatched = 0;
  for (let lo = fromBlock; lo <= endBlock; lo += 900) {
    const hi = Math.min(endBlock, lo + 899);
    const logs = (await rpc(endpoint, "eth_getLogs", [{
      address: config.papertradeExchange,
      fromBlock: `0x${lo.toString(16)}`,
      toBlock: `0x${hi.toString(16)}`,
      topics: [[OPEN, CLOSE, LIQ]],
    }])) as { topics: string[]; data: string; blockNumber: string }[];
    rawLogs += logs.length;
    for (const log of logs) {
      const topic = log.topics[0];
      const block = Number(log.blockNumber);
      const time = Math.round((startTs + ((endTs - startTs) * (block - fromBlock)) / Math.max(1, endBlock - fromBlock)) * 1000);
      const id = log.topics[1];
      const wallet = `0x${log.topics[2]?.slice(-40) ?? ""}`;
      const w = wordsOf(log.data);
      if (topic === OPEN && w.length >= 6) {
        const coin = coinOf(Number(w[0]));
        if (!coin || !log.topics[2]) continue;
        const mem: OpenMem = {
          coin,
          wallet,
          side: w[1] === 1n ? 1 : -1,
          leverage: Number(w[5]),
          margin: Number(w[4]) / 1e18,
          price: Number(w[3]) / PRICE_SCALE,
          time,
        };
        if (!(mem.price > 0) || !(mem.leverage > 0)) continue;
        opens.set(id, mem);
        events.push({
          time,
          kind: "open",
          coin,
          wallet,
          side: mem.side,
          leverage: mem.leverage,
          margin: mem.margin,
          notional: mem.margin * mem.leverage,
          price: mem.price,
          positionId: id,
          source: "hyperevm-log",
        });
      } else if ((topic === CLOSE || topic === LIQ) && w.length >= 1) {
        const open = opens.get(id);
        const price = Number(w[0]) / PRICE_SCALE;
        if (topic === LIQ && !open) {
          unmatched += 1;
          continue;
        }
        if (!open || !(price > 0)) continue;
        const pnl = topic === LIQ ? -open.margin : signed(w[2] ?? 0n);
        events.push({
          time,
          kind: topic === LIQ ? "liquidation" : "close",
          coin: open.coin,
          wallet: open.wallet,
          side: open.side,
          leverage: open.leverage,
          margin: open.margin,
          notional: open.margin * open.leverage,
          price,
          pnl,
          positionId: id,
          source: "hyperevm-log",
        });
      }
    }
    await sleep(70);
  }
  events.sort((a, b) => a.time - b.time);
  return {
    events,
    rawLogs,
    unmatched,
    note: `Layout van PositionOpened/Closed/Liquidated gecontroleerd op positie 2631997 en een PositionClosed-tx tegen exchange.papertrade.xyz. Bloktijd lineair (~1s). Venster ${endBlock - fromBlock} blokken, niet okt–dec.`,
    fromBlock,
    toBlock: endBlock,
  };
}

export async function loadAccountEvents(config: AppConfig): Promise<PtEvent[]> {
  const response = await fetch(`${config.papertradeHttp}/state/leaderboard/accounts`, {
    headers: { "user-agent": "eendjeslab-readonly" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok || !response.body) return [];
  const reader = response.body.getReader();
  let text = "";
  const addresses: string[] = [];
  while (addresses.length < config.leaderboardAccounts) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += Buffer.from(chunk.value).toString("utf8");
    for (const match of text.matchAll(/"address":"(0x[0-9a-fA-F]{40})"/g)) {
      if (!addresses.includes(match[1].toLowerCase())) addresses.push(match[1].toLowerCase());
    }
    if (text.length > 1_500_000) break;
  }
  await reader.cancel().catch(() => undefined);
  const events: PtEvent[] = [];
  for (const address of addresses.slice(0, config.leaderboardAccounts)) {
    let cursor = "";
    for (let page = 0; page < config.tradesPages; page++) {
      const url = `${config.papertradeHttp}/query/accounts/${address}/trades${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`;
      let body: { items?: Record<string, unknown>[]; nextCursor?: string };
      try {
        body = (await getJson(url)) as typeof body;
      } catch {
        break;
      }
      for (const item of body.items ?? []) events.push(...accountItem(address, item));
      if (!body.nextCursor) break;
      cursor = body.nextCursor;
      await sleep(40);
    }
  }
  return events;
}

function accountItem(wallet: string, item: Record<string, unknown>): PtEvent[] {
  const symbol = item.symbol === "ETH" ? "ETH" : item.symbol === "BTC" ? "BTC" : null;
  if (!symbol) return [];
  const scale = Number(item.priceScaleRaw ?? PRICE_SCALE) || PRICE_SCALE;
  const leverage = Number(item.leverage);
  const margin = Number(item.marginRaw) / 1e18;
  const entry = Number(item.entryPriceRaw) / scale;
  const exit = Number(item.exitPriceRaw) / scale;
  const side: Side = item.isLong ? 1 : -1;
  const opened = Number(item.openedAtMs);
  const closed = Number(item.timestampMs);
  const kind = item.kind === "Liquidated" ? "liquidation" : item.kind === "PositionClosed" ? "close" : null;
  if (!kind || !(entry > 0) || !(leverage > 0)) return [];
  const id = String(item.positionId ?? "");
  const pnl = Number(item.adjustedPnlRaw) / 1e18;
  const base = { coin: symbol as Coin, wallet, side, leverage, margin, notional: margin * leverage, positionId: id, source: "account-api" };
  return [
    { ...base, time: opened, kind: "open", price: entry },
    { ...base, time: closed, kind, price: exit, pnl: kind === "liquidation" ? -margin : pnl },
  ];
}

export function mergeEvents(primary: PtEvent[], extra: PtEvent[]): PtEvent[] {
  const seen = new Set(primary.map((event) => `${event.kind}:${event.positionId ?? ""}:${event.time}`));
  const out = [...primary];
  for (const event of extra) {
    const key = `${event.kind}:${event.positionId ?? ""}:${event.time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(event);
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

export async function loadTape(config: AppConfig, coin: Coin, opts?: { skipChain?: boolean }): Promise<Tape> {
  const notes: string[] = [
    "Alleen simulatie. Dit proces leest publieke data en rekent niets door naar een order.",
  ];
  let offHoursNow: boolean | null = null;
  try {
    const trading = (await getJson(`${config.papertradeHttp}/state/trading`)) as { offHours?: boolean };
    offHoursNow = Boolean(trading.offHours);
    notes.push(offHoursNow
      ? "Papertrade meldt nu off-hours. De backtest gebruikt de weekendcurve alleen op za/zo UTC; het keeperschema door de week is niet historisch beschikbaar."
      : "Papertrade meldt nu de standaardcurve. Weekend in de backtest gebruikt de off-hours-curve.");
  } catch {
    notes.push("Kon /state/trading niet lezen. Weekendcurve blijft de benadering.");
  }
  let bars: Bar[] = [];
  let priceSource = "";
  let priceError: string | null = null;
  try {
    const loaded = await loadBars(config, coin);
    bars = loaded.bars;
    priceSource = loaded.source;
  } catch (error) {
    priceError = error instanceof Error ? error.message : "geen koers";
  }
  let events: PtEvent[] = [];
  let coverage: Tape["coverage"] = "none";
  let rawLogs = 0;
  let unmatchedLiqs = 0;
  if (config.eventsFile) {
    try {
      const parsed = JSON.parse(await readFile(config.eventsFile, "utf8")) as { events?: PtEvent[] };
      events = parsed.events ?? [];
      coverage = "file";
      notes.push(`Events uit bestand ${config.eventsFile}.`);
    } catch (error) {
      notes.push(`Bestand niet leesbaar: ${error instanceof Error ? error.message : "fout"}`);
    }
  }
  if (coverage !== "file" && !opts?.skipChain) {
    try {
      const chain = await loadChainEvents(config);
      events = chain.events;
      rawLogs = chain.rawLogs;
      unmatchedLiqs = chain.unmatched;
      coverage = events.length ? "chain" : "none";
      notes.push(chain.note);
      if (unmatchedLiqs) notes.push(`${unmatchedLiqs} liquidaties zonder open in dit venster: meegeteld in de ruwe logs, niet in de long/short-notional.`);
    } catch (error) {
      notes.push(`HyperEVM-logs niet leesbaar: ${error instanceof Error ? error.message : "fout"}`);
    }
    try {
      const accounts = await loadAccountEvents(config);
      if (accounts.length) {
        events = mergeEvents(events, accounts);
        if (coverage === "none") coverage = "sample";
        notes.push(`Leaderboard-steekproef: ${config.leaderboardAccounts} rekeningen, ${accounts.length} regels. Dat is niet de volle tape van 800k trades.`);
      }
    } catch (error) {
      notes.push(`Account-trades niet leesbaar: ${error instanceof Error ? error.message : "fout"}`);
    }
  }
  if (!events.length) notes.push("Geen gedecodeerde events. Eendjes die orderflow nodig hebben blijven vlak. Er worden geen apes verzonnen.");
  return { bars, events, priceSource, priceError, coverage, rawLogs, unmatchedLiqs, notes, offHoursNow };
}
