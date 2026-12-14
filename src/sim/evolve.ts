import type { Bar, FlowBar } from "../data/types.js";
import { allTactics } from "../tactics/pool.js";
import { runTactic, type RunOptions, type TapeAux, type Tactic } from "./engine.js";

export interface KillNote {
  at: number;
  id: string;
  name: string;
  generation: number;
  weekPnl: number;
  reason: string;
}

export interface Member {
  uid: string;
  tacticId: string;
  name: string;
  generation: number;
  params: Record<string, number>;
  equity: number;
}

export interface EvoResult {
  members: Member[];
  kills: KillNote[];
  windowMs: number;
}

function mulberry(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s;
  };
}

export function weekScore(leverage: number, result: { liveN: number; liveNet: number; equity: number; injected: number }): number {
  return leverage >= 1000 && result.liveN >= 30 ? result.liveNet : result.equity - result.injected;
}

export function mutateParams(tactic: Tactic, params: Record<string, number>, rng: () => number): Record<string, number> {
  const next = { ...params };
  if (!tactic.paramSpace.length) return next;
  const slot = tactic.paramSpace[rng() % tactic.paramSpace.length];
  if (slot.values?.length) {
    next[slot.key] = slot.values[rng() % slot.values.length];
    return next;
  }
  const steps = Math.max(1, Math.round((slot.max - slot.min) / slot.step));
  const index = Math.min(steps, Math.max(0, Math.round(((next[slot.key] ?? slot.min) - slot.min) / slot.step) + (rng() % 3) - 1));
  next[slot.key] = Math.round((slot.min + index * slot.step) * 1000) / 1000;
  return next;
}

export function evolve(bars: Bar[], flow: FlowBar[], aux: TapeAux, base: Omit<RunOptions, "startingEquity" | "params"> & { startingEquity: number }, windowMs: number, seed = 7): EvoResult {
  const rng = mulberry(seed);
  const kills: KillNote[] = [];
  const tactics = allTactics();
  let members: Member[] = tactics.map((tactic) => ({
    uid: `${tactic.id}-g0`,
    tacticId: tactic.id,
    name: tactic.name,
    generation: 0,
    params: seedRisk(tactic, bars, flow, base, aux),
    equity: base.startingEquity,
  }));
  if (bars.length < 10) return { members, kills, windowMs };
  const start = bars[0].t;
  const end = bars[bars.length - 1].t;
  for (let from = start; from < end; from += windowMs) {
    const to = Math.min(end, from + windowMs);
    const nextMembers: Member[] = [];
    for (const member of members) {
      const tactic = tactics.find((item) => item.id === member.tacticId) ?? tactics[0];
      const result = runTactic(tactic, bars, flow, {
        ...base,
        startingEquity: member.equity,
        params: member.params,
        aux,
        entryNotBefore: from,
      });
      const useLive = tactic.defaultLeverage >= 1000 && result.liveN >= 30;
      const weekPnl = weekScore(tactic.defaultLeverage, result);
      if (weekPnl < 0) {
        kills.push({
          at: to,
          id: member.uid,
          name: member.name,
          generation: member.generation,
          weekPnl,
          reason: useLive
            ? `live-tick netto ${weekPnl.toFixed(2)} na ${result.liveN} ticks`
            : result.refills > 0
              ? `weekresultaat ${weekPnl.toFixed(2)} na kosten, ${result.refills}× bijgevuld`
              : `weekresultaat ${weekPnl.toFixed(2)} na kosten`,
        });
        const parent = tactics[rng() % tactics.length];
        const born: Member = {
          uid: `${parent.id}-g${member.generation + 1}-${kills.length}`,
          tacticId: parent.id,
          name: parent.name,
          generation: member.generation + 1,
          params: mutateParams(parent, { ...parent.params }, rng),
          equity: base.startingEquity,
        };
        nextMembers.push(born);
      } else {
        nextMembers.push({ ...member, equity: result.equity, params: member.params });
      }
    }
    members = nextMembers;
    if (to === end) break;
  }
  return { members, kills, windowMs };
}

function discreteCombos(tactic: Tactic): Record<string, number>[] {
  const slots = tactic.paramSpace.filter((slot) => slot.values?.length);
  if (!slots.length) return [];
  let combos: Record<string, number>[] = [{}];
  for (const slot of slots) {
    combos = combos.flatMap((combo) => slot.values!.map((value) => ({ ...combo, [slot.key]: value })));
    if (combos.length > 12) return combos.slice(0, 12);
  }
  return combos;
}

function seedRisk(
  tactic: Tactic,
  bars: Bar[],
  flow: FlowBar[],
  base: Omit<RunOptions, "startingEquity" | "params"> & { startingEquity: number },
  aux: TapeAux,
): Record<string, number> {
  const combos = discreteCombos(tactic);
  if (combos.length <= 1 || bars.length < 30 || tactic.defaultLeverage < 1000) return { ...tactic.params };
  const cut = Math.max(10, Math.floor(bars.length * 0.6));
  let best = { ...tactic.params };
  let bestNet = -Infinity;
  for (const extra of combos) {
    const params = { ...tactic.params, ...extra };
    const result = runTactic(tactic, bars.slice(0, cut), flow.slice(0, cut), { ...base, params, aux });
    if (result.pnl > bestNet) {
      bestNet = result.pnl;
      best = params;
    }
  }
  return best;
}

export function variantSample(tactic: Tactic, cap: number, seed = 3): Record<string, number>[] {
  const rng = mulberry(seed + tactic.id.length);
  const out: Record<string, number>[] = [{ ...tactic.params }];
  const space = tactic.paramSpace;
  if (!space.length) return out;
  const target = Math.min(cap, 1 + space.reduce((n, slot) => n * (Math.floor((slot.max - slot.min) / slot.step) + 1), 1));
  const seen = new Set<string>();
  seen.add(JSON.stringify(out[0]));
  let guard = 0;
  while (out.length < Math.min(cap, target) && guard < cap * 20) {
    guard += 1;
    let params = { ...tactic.params };
    for (let k = 0; k < 2; k++) params = mutateParams(tactic, params, rng);
    const key = JSON.stringify(params);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(params);
  }
  return out;
}
