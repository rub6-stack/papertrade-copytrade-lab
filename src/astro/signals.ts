/**
 * Calendar / lunar features for the esoteric eendjes.
 * Lunar longitude is a short Meeus-style approximation (not JPL / skyfield).
 * Good enough to classify zodiac day-type and spring/neap, not a navigational ephemeris.
 */

export type DayType = "root" | "flower" | "fruit" | "leaf";
export type PhaseName = "new" | "waxing" | "full" | "waning";

export interface EsoSnap {
  digit: number;
  lifePath5: boolean;
  master: boolean;
  resonance5: boolean;
  repeatingClock: boolean;
  moonLon: number;
  sunLon: number;
  moonPhase: number;
  phaseName: PhaseName;
  daysSinceNew: number;
  zodiac: number;
  dayType: DayType;
  ascending: boolean;
  nearNode: boolean;
  decl: number;
  tide: number;
  tideRising: boolean;
  spring: number;
  perigee: number;
}

const DAY = 86400000;
const SYNODIC = 29.530588;

function norm(deg: number): number {
  const x = deg % 360;
  return x < 0 ? x + 360 : x;
}

function daysSinceJ2000(timeMs: number): number {
  return (timeMs - Date.UTC(2000, 0, 1, 12, 0, 0)) / DAY;
}

/** Reduce a positive integer, keeping 11 / 22 / 33 when they appear. */
export function reduceNumber(n: number): number {
  let v = Math.abs(Math.floor(n));
  while (v > 9 && v !== 11 && v !== 22 && v !== 33) {
    v = String(v).split("").reduce((s, ch) => s + Number(ch), 0);
  }
  return v;
}

export function dateNumber(timeMs: number): number {
  const d = new Date(timeMs);
  const ymd = d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
  return reduceNumber(ymd);
}

export function repeatingClock(timeMs: number): boolean {
  const d = new Date(timeMs);
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  if (hh === mm) return true;
  const text = `${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}`;
  return new Set(text).size === 1;
}

export function moonSun(timeMs: number): { moonLon: number; sunLon: number; anomaly: number; node: number; decl: number } {
  const d = daysSinceJ2000(timeMs);
  const moonLon = norm(218.316 + 13.176396 * d + 6.289 * Math.sin(((134.963 + 13.064993 * d) * Math.PI) / 180));
  const anomaly = norm(134.963 + 13.064993 * d);
  const g = ((357.529 + 0.98560028 * d) * Math.PI) / 180;
  const sunLon = norm(280.46 + 0.9856474 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const node = norm(125.04 - 0.052953 * d);
  const eps = (23.439 * Math.PI) / 180;
  const decl = (Math.asin(Math.sin(eps) * Math.sin((moonLon * Math.PI) / 180)) * 180) / Math.PI;
  return { moonLon, sunLon, anomaly, node, decl };
}

export function dayTypeOf(zodiac: number): DayType {
  const element = zodiac % 4;
  if (element === 0) return "fruit";
  if (element === 1) return "root";
  if (element === 2) return "flower";
  return "leaf";
}

export function phaseName(phase: number): PhaseName {
  if (phase < 0.06 || phase > 0.94) return "new";
  if (phase < 0.44) return "waxing";
  if (phase < 0.56) return "full";
  return "waning";
}

export function esoSnap(timeMs: number, birthNumber = 5): EsoSnap {
  const digit = dateNumber(timeMs);
  const astro = moonSun(timeMs);
  const prev = moonSun(timeMs - DAY);
  const elongation = norm(astro.moonLon - astro.sunLon);
  const moonPhase = elongation / 360;
  const anomalyRad = (astro.anomaly * Math.PI) / 180;
  const perigee = Math.cos(anomalyRad);
  const spring = (1 + Math.cos((2 * Math.PI * (moonPhase * SYNODIC)) / (SYNODIC / 2))) / 2;
  const tideHours = 12.420601;
  const tideAngle = ((2 * Math.PI * timeMs) / (tideHours * 3600000));
  const tide = Math.cos(tideAngle) * (0.7 + 0.3 * spring) * (1 + 0.1 * perigee);
  const tideRising = Math.sin(tideAngle) < 0;
  const nodeDist = Math.min(norm(astro.moonLon - astro.node), 360 - norm(astro.moonLon - astro.node));
  return {
    digit,
    lifePath5: digit === 5,
    master: digit === 11 || digit === 22 || digit === 33,
    resonance5: digit === birthNumber || digit === 5,
    repeatingClock: repeatingClock(timeMs),
    moonLon: astro.moonLon,
    sunLon: astro.sunLon,
    moonPhase,
    phaseName: phaseName(moonPhase),
    daysSinceNew: moonPhase * SYNODIC,
    zodiac: Math.floor(astro.moonLon / 30) % 12,
    dayType: dayTypeOf(Math.floor(astro.moonLon / 30) % 12),
    ascending: astro.decl > prev.decl,
    nearNode: nodeDist < 8,
    decl: astro.decl,
    tide,
    tideRising,
    spring,
    perigee,
  };
}

export function benfordDeviation(values: number[]): number | null {
  const counts = Array(9).fill(0);
  let n = 0;
  for (const value of values) {
    const abs = Math.abs(value);
    if (abs < 1e-12) continue;
    const exp = Math.floor(Math.log10(abs));
    const digit = Math.floor(abs / 10 ** exp);
    if (digit >= 1 && digit <= 9) {
      counts[digit - 1] += 1;
      n += 1;
    }
  }
  if (n < 20) return null;
  let chi = 0;
  for (let d = 1; d <= 9; d++) {
    const expected = n * Math.log10(1 + 1 / d);
    chi += (counts[d - 1] - expected) ** 2 / expected;
  }
  return chi;
}

export function hurstExponent(values: number[]): number | null {
  if (values.length < 32) return null;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  let cum = 0;
  let min = 0;
  let max = 0;
  for (const value of values) {
    cum += value - mean;
    min = Math.min(min, cum);
    max = Math.max(max, cum);
  }
  const range = max - min;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  const sd = Math.sqrt(variance);
  if (sd === 0 || range === 0) return null;
  return Math.log(range / sd) / Math.log(values.length);
}

export function fractalPivots(bars: { h: number; l: number }[], index: number): { highs: number; lows: number } {
  let highs = 0;
  let lows = 0;
  const from = Math.max(2, index - 40);
  for (let i = from; i <= index - 2; i++) {
    if (bars[i].h > bars[i - 1].h && bars[i].h > bars[i - 2].h && bars[i].h > bars[i + 1].h && bars[i].h > bars[i + 2].h) highs += 1;
    if (bars[i].l < bars[i - 1].l && bars[i].l < bars[i - 2].l && bars[i].l < bars[i + 1].l && bars[i].l < bars[i + 2].l) lows += 1;
  }
  return { highs, lows };
}
