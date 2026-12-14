import { benfordDeviation, esoSnap, fractalPivots, hurstExponent } from "../astro/signals.js";
import type { PtEvent, Side } from "../data/types.js";
import type { EntryPlan, Tactic, TacticContext } from "../sim/engine.js";

const HONEST_APE = "Ape-telling voorspelt in het rapport volatiliteit, geen richting. Na kosten was geen van E1–E6 stabiel winstgevend.";
const HONEST_COPY = "Walk-forward copytrade (dec 2026) verloor bij elke selectie, vertraging en hefboom. Alleen lange holds blijven hier staan, met kleine inzet, hefboom 25–50 en een schorsing na 2 rode weken. Geen winstbelofte.";
const HONEST_SF = "Enige kandidaat uit de liq-sweep-toets: short na een short-squeeze. Geselecteerd uit 288 varianten, winst zat in dalende weken. Veelbelovend, onbewezen.";
const HONEST_ESO = "Esoterische hypothese. Geen enkele reden om winst te verwachten. De weektoets schrapt hem als het resultaat na kosten negatief is.";

const space = (rows: [string, number, number, number][]) => rows.map(([key, min, max, step]) => ({ key, min, max, step }));

function plan(side: Side, leverage: number, extra: Partial<EntryPlan> = {}): EntryPlan {
  return { side, leverage, notionalFrac: 1, tpBps: null, slBps: 40, timeBars: 30, ...extra };
}

function num(ctx: TacticContext, key: string, fallback: number): number {
  const value = ctx.params[key];
  return Number.isFinite(value) ? value : fallback;
}

function blocked(ctx: TacticContext): boolean {
  return ctx.i < 20 || ctx.flow[ctx.i] == null;
}

export const tactics: Tactic[] = [
  {
    id: "E1_kudde",
    name: "Kudde",
    family: "eendje",
    blurb: "Met de ape-meerderheid mee als de piek scheef is.",
    honest: HONEST_APE + " Controlegroep, in het rapport ongeveer −1,8 bps netto.",
    defaultLeverage: 20,
    params: { zMin: 2, imbMin: 0.6, tp: 15, sl: 10, hold: 5, dailyLossCapPct: 3 },
    paramSpace: space([["zMin", 1, 4, 1], ["imbMin", 0.3, 0.8, 0.1], ["tp", 8, 30, 1], ["sl", 6, 20, 1], ["hold", 3, 20, 1]]),
    decide(ctx) {
      const f = ctx.flow[ctx.i];
      if (!f?.apeZ || f.imb == null) return null;
      if (f.apeZ < num(ctx, "zMin", 2) || Math.abs(f.imb) < num(ctx, "imbMin", 0.6)) return null;
      const side: Side = f.imb > 0 ? 1 : -1;
      return plan(side, num(ctx, "leverage", 20), { tpBps: num(ctx, "tp", 15), slBps: num(ctx, "sl", 10), timeBars: num(ctx, "hold", 5) });
    },
  },
  {
    id: "E2_tegen",
    name: "Tegen",
    family: "eendje",
    blurb: "Fade een ape-piek. Geen take-profit.",
    honest: HONEST_APE + " In het rapport bruto ongeveer +2,6 bps en netto ongeveer −0,2.",
    defaultLeverage: 10,
    params: { zMin: 3, sl: 60, hold: 15, dailyLossCapPct: 3 },
    paramSpace: space([["zMin", 2, 4, 1], ["sl", 30, 80, 5], ["hold", 10, 30, 5]]),
    decide(ctx) {
      const f = ctx.flow[ctx.i];
      if (!f?.apeZ || f.imb == null || f.imb === 0) return null;
      if (f.apeZ < num(ctx, "zMin", 3)) return null;
      const side: Side = f.imb > 0 ? -1 : 1;
      return plan(side, num(ctx, "leverage", 10), { tpBps: null, slBps: num(ctx, "sl", 60), timeBars: num(ctx, "hold", 15) });
    },
  },
  {
    id: "E3_uitputting",
    name: "Uitputting",
    family: "eendje",
    blurb: "Grote candle die de apes najagen, andere kant op.",
    honest: HONEST_APE + " In het rapport niet stabiel (ongeveer −2 bps).",
    defaultLeverage: 20,
    params: { zMin: 2, imbMin: 0.5, retSd: 1.5, tp: 20, sl: 15, hold: 10, dailyLossCapPct: 3 },
    paramSpace: space([["zMin", 1, 3, 1], ["retSd", 1, 2.5, 0.25], ["tp", 10, 30, 2], ["sl", 8, 25, 1], ["hold", 5, 20, 1]]),
    decide(ctx) {
      const f = ctx.flow[ctx.i];
      if (!f?.apeZ || f.imb == null || f.ret == null || f.sd == null || f.sd === 0) return null;
      if (Math.abs(f.ret) < num(ctx, "retSd", 1.5) * f.sd) return null;
      if (f.apeZ < num(ctx, "zMin", 2) || Math.abs(f.imb) < num(ctx, "imbMin", 0.5)) return null;
      if (Math.sign(f.imb) !== Math.sign(f.ret)) return null;
      const side: Side = f.ret > 0 ? -1 : 1;
      return plan(side, num(ctx, "leverage", 20), { tpBps: num(ctx, "tp", 20), slBps: num(ctx, "sl", 15), timeBars: num(ctx, "hold", 10) });
    },
  },
  {
    id: "E4_liqjager",
    name: "Liq-jager",
    family: "eendje",
    blurb: "Tegen een zwerm hoge hefboom in.",
    honest: HONEST_APE + " Geen edge in het rapport.",
    defaultLeverage: 20,
    params: { hi: 0.5, apes: 5, imbMin: 0.6, sl: 12, hold: 10, dailyLossCapPct: 3 },
    paramSpace: space([["hi", 0.3, 0.8, 0.1], ["apes", 3, 12, 1], ["sl", 8, 20, 1], ["hold", 5, 20, 1]]),
    decide(ctx) {
      const f = ctx.flow[ctx.i];
      if (!f || f.imb == null || f.hiLevShare == null) return null;
      if (f.hiLevShare < num(ctx, "hi", 0.5) || f.apes < num(ctx, "apes", 5) || Math.abs(f.imb) < num(ctx, "imbMin", 0.6)) return null;
      const side: Side = f.imb > 0 ? -1 : 1;
      const levMed = f.levMed && f.levMed > 0 ? f.levMed : 250;
      const tp = Math.min(1e4 / levMed + 5, 30);
      return plan(side, num(ctx, "leverage", 20), { tpBps: tp, slBps: num(ctx, "sl", 12), timeBars: num(ctx, "hold", 10) });
    },
  },
  {
    id: "E5_slim",
    name: "Slim",
    family: "eendje",
    blurb: "Volg wallets die de vorige 30 dagen echt verdienden.",
    honest: "Beste kandidaat in het rapport, bruto ongeveer +3 bps, netto rond nul, en de in-sample periode was negatief. Geen garantie.",
    defaultLeverage: 10,
    params: { minNet: 2, sl: 60, hold: 30, dailyLossCapPct: 3 },
    paramSpace: space([["minNet", 2, 5, 1], ["sl", 30, 80, 5], ["hold", 15, 45, 5]]),
    decide(ctx) {
      const net = ctx.aux.smartDir[ctx.i] ?? 0;
      if (Math.abs(net) < num(ctx, "minNet", 2)) return null;
      const side: Side = net > 0 ? 1 : -1;
      return plan(side, num(ctx, "leverage", 10), { tpBps: null, slBps: num(ctx, "sl", 60), timeBars: num(ctx, "hold", 30) });
    },
  },
  {
    id: "E6_stil",
    name: "Stil",
    family: "eendje",
    blurb: "Momentum alleen als de ape-z onder nul is.",
    honest: HONEST_APE + " Het stille filter hielp in het rapport niet.",
    defaultLeverage: 20,
    params: { tp: 30, sl: 20, hold: 20, dailyLossCapPct: 3 },
    paramSpace: space([["tp", 15, 40, 5], ["sl", 10, 30, 2], ["hold", 10, 30, 5]]),
    decide(ctx) {
      if (ctx.i < 20) return null;
      const f = ctx.flow[ctx.i];
      if (!f?.sd || f.apeZ == null || f.apeZ >= 0) return null;
      const past = ctx.bars[ctx.i - 15].c;
      if (!(past > 0)) return null;
      const move = ctx.bars[ctx.i].c / past - 1;
      if (Math.abs(move) < 2 * f.sd * Math.sqrt(15)) return null;
      const side: Side = move > 0 ? 1 : -1;
      return plan(side, num(ctx, "leverage", 20), { tpBps: num(ctx, "tp", 30), slBps: num(ctx, "sl", 20), timeBars: num(ctx, "hold", 20) });
    },
  },
  {
    id: "SF_squeeze",
    name: "Squeeze-fade",
    family: "eendje",
    blurb: "Alleen short nadat shorts zijn geliquideerd en de volgende candle lager sluit.",
    honest: HONEST_SF,
    defaultLeverage: 20,
    params: { zMin: 5, sl: 40, hold: 30, trend: 0, dailyLossCapPct: 3 },
    paramSpace: space([["zMin", 3, 8, 1], ["sl", 25, 60, 5], ["hold", 15, 45, 5], ["trend", 0, 1, 1]]),
    decide(ctx) {
      if (ctx.i < 2) return null;
      const sweep = ctx.flow[ctx.i - 1];
      const confirm = ctx.bars[ctx.i];
      const prev = ctx.bars[ctx.i - 1];
      if (!sweep?.liqZ || sweep.liqZ < num(ctx, "zMin", 5)) return null;
      if (!(sweep.liqShortNot > sweep.liqLongNot)) return null;
      if (!(confirm.c < prev.c)) return null;
      if (ctx.memory.sweep === prev.t) return null;
      if (num(ctx, "trend", 0) === 1 && ctx.i >= 240) {
        const trend = confirm.c / ctx.bars[ctx.i - 240].c - 1;
        if (trend > 0) return null;
      }
      ctx.memory.sweep = prev.t;
      let lev = num(ctx, "leverage", 20);
      if (lev >= 250) lev = 20;
      return plan(-1, lev, { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30), tag: "squeeze" });
    },
  },
  {
    id: "eend-giga",
    name: "Giga-ape",
    family: "eendje",
    blurb: "Veel kleine instappen achter elkaar. Elke clip wordt apart afgerekend.",
    honest: "Op Papertrade hangt de haircut niet aan de ordergrootte. Extra kost zit in elke aparte close (deadband, 1 bps op een tijd-exit) en in aparte busts. Bij €1000 past een 1000× clip alleen als de margin minstens €10 is.",
    defaultLeverage: 1000,
    params: { zMin: 2, clips: 8, clipMargin: 10, hold: 5, sl: 30, dailyLossCapPct: 3 },
    paramSpace: space([["zMin", 1, 4, 1], ["clips", 2, 12, 1], ["clipMargin", 10, 40, 5], ["hold", 2, 15, 1]]),
    decide(ctx) {
      const f = ctx.flow[ctx.i];
      if (!f?.apeZ || f.imb == null || f.imb === 0) return null;
      if (f.apeZ < num(ctx, "zMin", 2)) return null;
      const side: Side = f.imb > 0 ? 1 : -1;
      return plan(side, num(ctx, "leverage", 1000), {
        margin: num(ctx, "clipMargin", 10),
        clips: num(ctx, "clips", 8),
        clipEvery: 1,
        tpBps: null,
        slBps: num(ctx, "sl", 30),
        timeBars: num(ctx, "hold", 5),
        notionalFrac: undefined,
      });
    },
  },
  {
    id: "eend-kopie",
    name: "Kopie",
    family: "eendje",
    blurb: "Kleine vaste inzet, alleen traders met een hold van minstens 15 minuten.",
    honest: HONEST_COPY,
    defaultLeverage: 25,
    params: { stake: 25, hold: 60, sl: 60, delayBars: 1, dailyLossCapPct: 3 },
    paramSpace: space([["stake", 15, 40, 5], ["hold", 20, 120, 10], ["sl", 30, 80, 5], ["leverage", 25, 50, 5]]),
    decide(ctx) {
      const leaders = leadersAt(ctx);
      if (!leaders.length) return null;
      const bar = ctx.bars[ctx.i];
      let score = 0;
      for (const event of ctx.aux.events) {
        if (event.kind !== "open" || event.time < bar.t || event.time >= bar.t + 60_000) continue;
        if (!leaders.includes(event.wallet)) continue;
        score += event.side;
      }
      if (score === 0) return null;
      const lev = Math.min(50, Math.max(25, num(ctx, "leverage", 25)));
      return plan(score > 0 ? 1 : -1, lev, {
        margin: num(ctx, "stake", 25),
        tpBps: null,
        slBps: num(ctx, "sl", 60),
        timeBars: num(ctx, "hold", 60),
      });
    },
  },
  {
    id: "eend-verliezers",
    name: "Verliezers",
    family: "eendje",
    blurb: "Alleen tegen verliezers in als hun richting historisch fout was.",
    honest: "De tegengestelde kant van 500×-degens won vaak en verloor toch geld na de haircut. Zelfde remmen als kopiëren: kleine inzet, hefboom tot 50.",
    defaultLeverage: 25,
    params: { stake: 25, hold: 30, sl: 40, wrongBelow: 0.45, rightAbove: 0.55, dailyLossCapPct: 3 },
    paramSpace: space([["wrongBelow", 0.4, 0.5, 0.05], ["rightAbove", 0.55, 0.7, 0.05], ["stake", 15, 40, 5], ["hold", 10, 60, 5]]),
    decide(ctx) {
      const call = loserCall(ctx);
      if (!call) return null;
      const lev = Math.min(50, Math.max(25, num(ctx, "leverage", 25)));
      return plan(call, lev, { margin: num(ctx, "stake", 25), tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30) });
    },
  },
  {
    id: "eend-verhouding",
    name: "Verhouding",
    family: "eendje",
    blurb: "Regels uit de long/short-verhouding van eerdere candles.",
    honest: "De regel gebruikt alleen afgesloten candles. Dunne data geeft geen signaal.",
    defaultLeverage: 20,
    params: { hold: 15, sl: 40, dailyLossCapPct: 3 },
    paramSpace: space([["hold", 5, 30, 5], ["sl", 20, 60, 5]]),
    decide(ctx) {
      const side = ctx.aux.ratioSide[ctx.i] as Side | 0 | undefined;
      if (side !== 1 && side !== -1) return null;
      return plan(side, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 15) });
    },
  },
  {
    id: "kern-doorbraak",
    name: "Doorbraak",
    family: "kern",
    blurb: "Richting van een sterke candle, alleen als de ape-z meedoet.",
    honest: "Orderflow is de voorwaarde. Zonder events blijft hij vlak.",
    defaultLeverage: 20,
    params: { zMin: 1.5, body: 0.0008, tp: 20, sl: 15, hold: 8, dailyLossCapPct: 3 },
    paramSpace: space([["zMin", 1, 3, 0.5], ["body", 0.0004, 0.002, 0.0002], ["hold", 3, 15, 1]]),
    decide(ctx) {
      const f = ctx.flow[ctx.i];
      const bar = ctx.bars[ctx.i];
      if (!f?.apeZ || f.apeZ < num(ctx, "zMin", 1.5) || !(bar.o > 0)) return null;
      const body = (bar.c - bar.o) / bar.o;
      if (Math.abs(body) < num(ctx, "body", 0.0008)) return null;
      return plan(body > 0 ? 1 : -1, num(ctx, "leverage", 20), { tpBps: num(ctx, "tp", 20), slBps: num(ctx, "sl", 15), timeBars: num(ctx, "hold", 8) });
    },
  },
  {
    id: "kern-funding",
    name: "Funding",
    family: "kern",
    blurb: "Doet niets op Papertrade: daar is geen funding.",
    honest: "Papertrade rekent geen funding. Deze tactiek blijft vlak in het standaardmodel. Een Hyperliquid-model staat achter COST_MODEL=hyperliquid en is hier niet de bron.",
    defaultLeverage: 2,
    params: { dailyLossCapPct: 3 },
    paramSpace: [],
    decide() {
      return null;
    },
  },
  {
    id: "kern-scalp",
    name: "Scalp",
    family: "kern",
    blurb: "Korte flow-impuls, strakke tijd.",
    honest: "Op 1000× ligt de bust vóór bijna elke stop. Standaard 50× zodat een €1000-rekening de minimummargin haalt.",
    defaultLeverage: 50,
    params: { zMin: 2, tp: 12, sl: 12, hold: 3, dailyLossCapPct: 3 },
    paramSpace: space([["zMin", 1, 4, 1], ["hold", 2, 8, 1], ["leverage", 20, 100, 10]]),
    decide(ctx) {
      const f = ctx.flow[ctx.i];
      if (!f?.apeZ || f.imb == null || f.imb === 0 || f.apeZ < num(ctx, "zMin", 2)) return null;
      return plan(f.imb > 0 ? 1 : -1, num(ctx, "leverage", 50), { tpBps: num(ctx, "tp", 12), slBps: num(ctx, "sl", 12), timeBars: num(ctx, "hold", 3) });
    },
  },
  eso("eso-nummer", "Numerologie", "Cijfersom van de datum, levenspad 5, meestergetallen.", (ctx, snap) => {
    const rule = num(ctx, "rule", 1);
    if (rule === 1 && snap.lifePath5) return 1;
    if (rule === 2 && snap.lifePath5) return -1;
    if (rule === 3 && snap.master) return 1;
    if (rule === 4 && snap.master) return -1;
    if (rule === 5 && snap.resonance5) return 1;
    return 0;
  }, space([["rule", 0, 5, 1], ["hold", 15, 60, 5]])),
  eso("eso-maan", "Maan", "Nieuwe maan, volle maan, wassend en afnemend. Benadering, geen JPL.", (ctx, snap) => {
    const rule = num(ctx, "rule", 1);
    if (ctx.memory.phase === snap.phaseName) return 0;
    ctx.memory.phase = snap.phaseName;
    if (rule === 1 && snap.phaseName === "waxing") return 1;
    if (rule === 2 && snap.phaseName === "waning") return -1;
    if (rule === 3 && snap.phaseName === "new") return 1;
    if (rule === 4 && snap.phaseName === "full") return -1;
    return 0;
  }, space([["rule", 0, 4, 1]])),
  eso("eso-thun", "Thun", "Wortel, bloem, vrucht of blad uit de maanlengte. Benadering van Maria Thun.", (ctx, snap) => {
    const day = new Date(ctx.bars[ctx.i].t).toISOString().slice(0, 10);
    if (ctx.memory.day === day) return 0;
    ctx.memory.day = day;
    const rule = num(ctx, "rule", 1);
    if (rule === 1 && snap.dayType === "fruit") return 1;
    if (rule === 2 && snap.dayType === "root") return -1;
    if (rule === 3 && snap.dayType === "leaf") return 1;
    if (rule === 4 && snap.dayType === "flower") return -1;
    if (rule === 5 && snap.ascending) return 1;
    if (rule === 6 && snap.nearNode) return -1;
    return 0;
  }, space([["rule", 0, 6, 1]])),
  {
    id: "eso-poort",
    name: "Poort",
    family: "eendje",
    blurb: "Numerologie alleen als de ape-z meedoet.",
    honest: HONEST_ESO + " De poort is de combinatie met orderflow, niet een apart geloof.",
    defaultLeverage: 20,
    params: { rule: 1, zMin: 1, hold: 20, sl: 40, dailyLossCapPct: 3 },
    paramSpace: space([["rule", 1, 5, 1], ["zMin", 0, 3, 0.5], ["hold", 10, 40, 5]]),
    decide(ctx) {
      if (blocked(ctx)) return null;
      const snap = esoSnap(ctx.bars[ctx.i].t, 5);
      const f = ctx.flow[ctx.i];
      if (!f?.apeZ || f.apeZ < num(ctx, "zMin", 1)) return null;
      let side: Side | 0 = 0;
      const rule = num(ctx, "rule", 1);
      if (rule === 1 && snap.lifePath5) side = 1;
      if (rule === 2 && snap.lifePath5) side = -1;
      if (rule === 3 && snap.master) side = 1;
      if (rule === 4 && snap.resonance5) side = f.imb && f.imb < 0 ? -1 : 1;
      if (rule === 5 && snap.repeatingClock) side = 1;
      if (!side) return null;
      return plan(side, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 20) });
    },
  },
  {
    id: "eso-illuminati",
    name: "Illuminati",
    family: "eendje",
    blurb: "Gewogen stem van kalender, maan, Thun, 11:11 en een 0,618-niveau.",
    honest: HONEST_ESO + " De gewichten muteren mee. Geen voorkeursbehandeling.",
    defaultLeverage: 20,
    params: { wNum: 1, wMaster: 1, wClock: 1, wMoon: 1, wBio: 1, wFib: 1, wNode: 1, threshold: 2, hold: 30, sl: 40, dailyLossCapPct: 3 },
    paramSpace: space([
      ["wNum", 0, 3, 0.5], ["wMaster", 0, 3, 0.5], ["wClock", 0, 3, 0.5], ["wMoon", 0, 3, 0.5],
      ["wBio", 0, 3, 0.5], ["wFib", 0, 3, 0.5], ["wNode", 0, 3, 0.5], ["threshold", 1, 4, 0.5],
    ]),
    decide(ctx) {
      if (ctx.i < 30) return null;
      const snap = esoSnap(ctx.bars[ctx.i].t, 5);
      let vote = 0;
      if (snap.lifePath5 || snap.resonance5) vote += num(ctx, "wNum", 1);
      if (snap.master) vote += num(ctx, "wMaster", 1);
      if (snap.repeatingClock) vote += num(ctx, "wClock", 1) * (snap.digit % 2 === 0 ? -1 : 1);
      if (snap.phaseName === "waxing") vote += num(ctx, "wMoon", 1);
      if (snap.phaseName === "waning" || snap.phaseName === "full") vote -= num(ctx, "wMoon", 1);
      if (snap.dayType === "fruit" || snap.dayType === "leaf") vote += num(ctx, "wBio", 1);
      if (snap.dayType === "root") vote -= num(ctx, "wBio", 1);
      if (snap.nearNode) vote -= num(ctx, "wNode", 1);
      const window = ctx.bars.slice(Math.max(0, ctx.i - 120), ctx.i + 1);
      const hi = Math.max(...window.map((b) => b.h));
      const lo = Math.min(...window.map((b) => b.l));
      const fib = lo + 0.618 * (hi - lo);
      if (ctx.bars[ctx.i].c > fib) vote -= num(ctx, "wFib", 1);
      else vote += num(ctx, "wFib", 1);
      const threshold = num(ctx, "threshold", 2);
      if (Math.abs(vote) < threshold) return null;
      return plan(vote > 0 ? 1 : -1, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30) });
    },
  },
  {
    id: "eso-doombot",
    name: "Doombot 1000×",
    family: "eendje",
    blurb: "1000× Illuminati-Rothschild-Freemason-Ultra-69. All-in als de tekens samenvallen, er snel weer uit.",
    honest: "Maximale agressie, geen complot dat hier geld verdient. Vaste 1000× en de hele equity als margin: ~5 bps de verkeerde kant en de 1000 is weg. Zelfde weektoets als de munt. Wie na kosten niet wint, gaat eruit.",
    defaultLeverage: 1000,
    params: {
      wNum: 1, wClock: 1, wBeast: 1, w69: 1, wMoon: 1, wTide: 1, wBio: 1, wGann: 1, wNode: 1,
      threshold: 3, hold: 3, dailyLossCapPct: 3,
    },
    paramSpace: space([
      ["wNum", 0, 3, 0.5], ["wClock", 0, 3, 0.5], ["wBeast", 0, 3, 0.5], ["w69", 0, 3, 0.5],
      ["wMoon", 0, 3, 0.5], ["wTide", 0, 3, 0.5], ["wBio", 0, 3, 0.5], ["wGann", 0, 3, 0.5],
      ["wNode", 0, 3, 0.5], ["threshold", 2, 6, 0.5], ["hold", 1, 8, 1],
    ]),
    decide(ctx) {
      if (ctx.i < 8 || ctx.equity < 10) return null;
      if (ctx.i - Number(ctx.memory.doom ?? -100) < num(ctx, "hold", 3)) return null;
      const bar = ctx.bars[ctx.i];
      const snap = esoSnap(bar.t, 5);
      const stamp = `${String(new Date(bar.t).getUTCHours()).padStart(2, "0")}${String(new Date(bar.t).getUTCMinutes()).padStart(2, "0")}`;
      const px = String(Math.round(bar.c * 100));
      let vote = 0;
      if (snap.lifePath5 || snap.master || snap.resonance5) vote += num(ctx, "wNum", 1) * (snap.digit === 22 || snap.digit === 33 ? -1 : 1);
      if (snap.repeatingClock) vote += num(ctx, "wClock", 1);
      if (stamp.includes("666") || px.includes("666")) vote -= num(ctx, "wBeast", 1);
      if (stamp.includes("69") || px.includes("69")) vote += num(ctx, "w69", 1);
      if (snap.phaseName === "new") vote += num(ctx, "wMoon", 1);
      if (snap.phaseName === "full") vote -= num(ctx, "wMoon", 1);
      if (snap.spring > 0.65 && snap.tideRising) vote += num(ctx, "wTide", 1);
      if (snap.spring > 0.65 && !snap.tideRising) vote -= num(ctx, "wTide", 1);
      if (snap.dayType === "fruit") vote += num(ctx, "wBio", 1);
      if (snap.dayType === "root") vote -= num(ctx, "wBio", 1);
      if (snap.nearNode) vote -= num(ctx, "wNode", 1);
      const last = bar.c - ctx.bars[ctx.i - 1].c;
      if (ctx.i % 30 === 0 || [8, 13, 21, 34, 55, 89, 144].some((n) => ctx.i % n === 0)) {
        vote += Math.sign(last || 1) * num(ctx, "wGann", 1);
      }
      if (Math.abs(vote) < num(ctx, "threshold", 3)) return null;
      ctx.memory.doom = ctx.i;
      return plan(vote > 0 ? 1 : -1, 1000, {
        margin: ctx.equity,
        tpBps: null,
        slBps: 8,
        timeBars: num(ctx, "hold", 3),
        tag: "doombot",
      });
    },
  },
  {
    id: "eso-gg30",
    name: "GG30",
    family: "eendje",
    blurb: "Gann-30, tijd-Fibonacci, een simpele fractal, Benford, Hurst, octaven.",
    honest: "Speelgoeddetectoren op 1m-candles. Een Kondratiev-golf is hier niet zichtbaar; er zit alleen een lange sinus in als hypothese. Zelfde kosten, zelfde schrapping.",
    defaultLeverage: 20,
    params: { wGann: 1, wFibT: 1, wElliott: 1, wBenford: 1, wHurst: 1, wOctave: 1, wLong: 1, threshold: 2, hold: 30, sl: 40, dailyLossCapPct: 3 },
    paramSpace: space([
      ["wGann", 0, 3, 0.5], ["wFibT", 0, 3, 0.5], ["wElliott", 0, 3, 0.5], ["wBenford", 0, 3, 0.5],
      ["wHurst", 0, 3, 0.5], ["wOctave", 0, 3, 0.5], ["wLong", 0, 3, 0.5], ["threshold", 1, 4, 0.5],
    ]),
    decide(ctx) {
      if (ctx.i < 64) return null;
      const i = ctx.i;
      let vote = 0;
      if (i % 30 === 0) vote += num(ctx, "wGann", 1);
      const root = Math.sqrt(i);
      if (Math.abs(root - Math.round(root)) < 0.05) vote += num(ctx, "wFibT", 1);
      const fibTimes = [8, 13, 21, 34, 55, 89, 144];
      if (fibTimes.some((n) => i % n === 0)) vote += num(ctx, "wFibT", 1) * 0.5;
      const piv = fractalPivots(ctx.bars, i);
      if (piv.highs > piv.lows) vote -= num(ctx, "wElliott", 1);
      if (piv.lows > piv.highs) vote += num(ctx, "wElliott", 1);
      const changes = [];
      for (let k = i - 40; k <= i; k++) changes.push(ctx.bars[k].c - ctx.bars[k - 1].c);
      const bend = benfordDeviation(changes);
      if (bend != null && bend > 20) vote -= num(ctx, "wBenford", 1);
      const rets = changes.map((d, idx) => d / ctx.bars[i - 40 + idx].c);
      const hurst = hurstExponent(rets);
      const last = ctx.bars[i].c - ctx.bars[i - 1].c;
      if (hurst != null && hurst > 0.55) vote += Math.sign(last) * num(ctx, "wHurst", 1);
      if (hurst != null && hurst < 0.45) vote -= Math.sign(last) * num(ctx, "wHurst", 1);
      if (i % 7 === 0 || i % 7 === 3) vote += (i % 2 === 0 ? 1 : -1) * num(ctx, "wOctave", 1);
      vote += Math.sin(i / 256) * num(ctx, "wLong", 1);
      if (Math.abs(vote) < num(ctx, "threshold", 2)) return null;
      return plan(vote > 0 ? 1 : -1, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30) });
    },
  },
  {
    id: "eso-ebvloed",
    name: "Eb en vloed",
    family: "eendje",
    blurb: "Getij (maans + zons, springtij, perigeum) of een band rond een gemiddelde.",
    honest: "Het getij is een benadering van de evenwichts-tide, geen peilschaal. De band is een gewone mean-reversion-hypothese onder dezelfde naam.",
    defaultLeverage: 20,
    params: { mode: 0, map: 1, band: 0.0015, hold: 30, sl: 40, dailyLossCapPct: 3 },
    paramSpace: space([["mode", 0, 1, 1], ["map", 1, 4, 1], ["band", 0.0005, 0.004, 0.0005], ["hold", 10, 60, 5]]),
    decide(ctx) {
      if (ctx.i < 60) return null;
      const snap = esoSnap(ctx.bars[ctx.i].t, 5);
      if (num(ctx, "mode", 0) === 0) {
        const map = num(ctx, "map", 1);
        const rising = snap.tideRising;
        const spring = snap.spring > 0.65;
        let side: Side | 0 = 0;
        if (map === 1 && rising) side = 1;
        if (map === 2 && rising) side = -1;
        if (map === 3 && spring && rising) side = 1;
        if (map === 4 && !spring) side = snap.tide > 0 ? -1 : 1;
        if (!side) return null;
        if (ctx.i - Number(ctx.memory.tideBar ?? -100) < 30) return null;
        ctx.memory.tideBar = ctx.i;
        return plan(side, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30) });
      }
      let sum = 0;
      for (let k = ctx.i - 59; k <= ctx.i; k++) sum += ctx.bars[k].c;
      const ma = sum / 60;
      const band = num(ctx, "band", 0.0015);
      const px = ctx.bars[ctx.i].c;
      if (px > ma * (1 + band)) return plan(-1, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30) });
      if (px < ma * (1 - band)) return plan(1, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30) });
      return null;
    },
  },
  {
    id: "eso-dwerg",
    name: "Dwerg Bijbel",
    family: "eendje",
    blurb: "Sabbat, 40, 49/50, 12 en 144, vlag 666. Kleine contrarian inzet.",
    honest: HONEST_ESO + " De dwerg neemt een kleinere margin dan de andere eendjes en gaat tegen de menigte in.",
    defaultLeverage: 20,
    params: { size: 0.35, hold: 20, sl: 30, dailyLossCapPct: 3 },
    paramSpace: space([["size", 0.15, 0.5, 0.05], ["hold", 7, 40, 1], ["sl", 15, 50, 5]]),
    decide(ctx) {
      if (ctx.i < 20) return null;
      const bar = ctx.bars[ctx.i];
      const saturday = new Date(bar.t).getUTCDay() === 6;
      const cycle = ctx.i % 40 === 0 || ctx.i % 49 === 0 || ctx.i % 50 === 0 || ctx.i % 12 === 0 || ctx.i % 144 === 0;
      const beast = String(Math.round(bar.c * 100)).includes("666");
      if (!saturday && !cycle && !beast) return null;
      const f = ctx.flow[ctx.i];
      let side: Side = bar.c < bar.o ? 1 : -1;
      if (f?.imb) side = f.imb > 0 ? -1 : 1;
      const lev = num(ctx, "leverage", 20);
      const margin = Math.max(10, (ctx.equity * num(ctx, "size", 0.35)) / lev);
      return plan(side, lev, { margin, tpBps: null, slBps: num(ctx, "sl", 30), timeBars: num(ctx, "hold", 20) });
    },
  },
  {
    id: "eso-munt",
    name: "Munt",
    family: "eendje",
    blurb: "Vaste toevalsreeks. De lat waar de rest overheen moet.",
    honest: "Geen signaal. Zelfde kosten en dezelfde weektoets. Wie hier niet boven eindigt, heeft niets getoond.",
    defaultLeverage: 20,
    params: { every: 30, hold: 15, sl: 40, dailyLossCapPct: 3 },
    paramSpace: space([["every", 15, 90, 15], ["hold", 5, 30, 5]]),
    decide(ctx) {
      const every = Math.max(5, num(ctx, "every", 30));
      if (ctx.i % every !== 0) return null;
      const bit = (Math.imul(ctx.i + 17, 1103515245) >>> 16) & 1;
      return plan(bit ? 1 : -1, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 15) });
    },
  },
];

function eso(
  id: string,
  name: string,
  blurb: string,
  rule: (ctx: TacticContext, snap: ReturnType<typeof esoSnap>) => Side | 0,
  paramSpace: Tactic["paramSpace"],
): Tactic {
  return {
    id,
    name,
    family: "eendje",
    blurb,
    honest: HONEST_ESO,
    defaultLeverage: 20,
    params: { rule: 1, hold: 30, sl: 40, dailyLossCapPct: 3 },
    paramSpace,
    decide(ctx) {
      if (blocked(ctx)) return null;
      const snap = esoSnap(ctx.bars[ctx.i].t, 5);
      const side = rule(ctx, snap);
      if (side !== 1 && side !== -1) return null;
      return plan(side, num(ctx, "leverage", 20), { tpBps: null, slBps: num(ctx, "sl", 40), timeBars: num(ctx, "hold", 30) });
    },
  };
}

interface LeaderBag {
  week: number;
  leaders: string[];
}

const leaderBags = new WeakMap<object, LeaderBag>();

function leadersAt(ctx: TacticContext): string[] {
  let bag = leaderBags.get(ctx.memory);
  const week = Math.floor(ctx.bars[ctx.i].t / (7 * 86400000));
  if (bag && bag.week === week) return bag.leaders;
  const until = ctx.bars[ctx.i].t;
  const from = until - 14 * 86400000;
  const bagWeeks = new Map<string, { pnl: number; neg: number }>();
  const rows = new Map<string, { pnl: number; n: number; liq: number; hold: number; holdN: number }>();
  const opens = new Map<string, PtEvent>();
  for (const event of ctx.aux.events) {
    if (event.time >= until) continue;
    if (event.kind === "open" && event.positionId) opens.set(event.positionId, event);
    if (event.kind === "open" || event.time < from) continue;
    const row = rows.get(event.wallet) ?? { pnl: 0, n: 0, liq: 0, hold: 0, holdN: 0 };
    row.pnl += event.pnl ?? 0;
    row.n += 1;
    if (event.kind === "liquidation") row.liq += 1;
    const open = event.positionId ? opens.get(event.positionId) : undefined;
    if (open) {
      row.hold += event.time - open.time;
      row.holdN += 1;
    }
    rows.set(event.wallet, row);
    const wk = Math.floor(event.time / (7 * 86400000));
    const prev = bagWeeks.get(`${event.wallet}:${wk}`) ?? { pnl: 0, neg: 0 };
    prev.pnl += event.pnl ?? 0;
    bagWeeks.set(`${event.wallet}:${wk}`, prev);
  }
  const dropped = new Set<string>();
  for (const [wallet] of rows) {
    let streak = 0;
    for (let w = week - 1; w >= week - 4; w--) {
      const cell = bagWeeks.get(`${wallet}:${w}`);
      if (cell && cell.pnl < 0) streak += 1;
      else break;
    }
    if (streak >= 2) dropped.add(wallet);
  }
  const leaders = [...rows.entries()]
    .filter(([wallet, row]) => {
      const hold = row.holdN ? row.hold / row.holdN : 0;
      return !dropped.has(wallet) && row.n >= 3 && row.pnl > 0 && hold >= 15 * 60_000 && row.liq / row.n < 0.5;
    })
    .sort((a, b) => b[1].pnl - a[1].pnl)
    .slice(0, 5)
    .map(([wallet]) => wallet);
  bag = { week, leaders };
  leaderBags.set(ctx.memory, bag);
  return leaders;
}

function loserCall(ctx: TacticContext): Side | 0 {
  const until = ctx.bars[ctx.i].t;
  const from = until - 14 * 86400000;
  const opens = new Map<string, PtEvent>();
  const rows = new Map<string, { pnl: number; n: number; right: number; judged: number; last: Side; lastT: number }>();
  for (const event of ctx.aux.events) {
    if (event.time >= until) continue;
    if (event.kind === "open" && event.positionId) {
      opens.set(event.positionId, event);
      continue;
    }
    if (event.time < from) continue;
    const open = event.positionId ? opens.get(event.positionId) : undefined;
    const row = rows.get(event.wallet) ?? { pnl: 0, n: 0, right: 0, judged: 0, last: event.side, lastT: 0 };
    row.pnl += event.pnl ?? 0;
    row.n += 1;
    if (open && open.price > 0 && event.price > 0) {
      const raw = ((event.price - open.price) / open.price) * open.side;
      row.judged += 1;
      if (raw > 0) row.right += 1;
      row.last = open.side;
      row.lastT = open.time;
    }
    rows.set(event.wallet, row);
  }
  const losers = [...rows.values()].filter((row) => row.n >= 5).sort((a, b) => a.pnl - b.pnl).slice(0, 5);
  if (losers.length < 3) return 0;
  const judged = losers.reduce((s, row) => s + row.judged, 0);
  if (judged < 8) return 0;
  const accuracy = losers.reduce((s, row) => s + row.right, 0) / judged;
  const lean = losers.reduce((s, row) => s + row.last, 0);
  if (lean === 0) return 0;
  const wrong = num(ctx, "wrongBelow", 0.45);
  const right = num(ctx, "rightAbove", 0.55);
  if (accuracy < wrong) return lean > 0 ? -1 : 1;
  if (accuracy > right) return lean > 0 ? 1 : -1;
  return 0;
}

export function tacticById(id: string): Tactic | undefined {
  return tactics.find((tactic) => tactic.id === id);
}
