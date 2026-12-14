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

export function mutateParams(tactic: Tactic, params: Record<string, number>, rng: () => number): Record<string, number> {
  const next = { ...params };
  if (!tactic.paramSpace.length) return next;
  const slot = tactic.paramSpace[rng() % tactic.paramSpace.length];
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
    params: { ...tactic.params },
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
      const weekPnl = result.equity - result.injected;
      if (weekPnl < 0) {
        kills.push({
          at: to,
          id: member.uid,
          name: member.name,
          generation: member.generation,
          weekPnl,
          reason: result.refills > 0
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
