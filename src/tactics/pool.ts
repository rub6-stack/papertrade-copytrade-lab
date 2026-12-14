import type { Tactic, TacticContext } from "../sim/engine.js";
import { featureValue } from "../sim/correlate.js";
import { tactics } from "./registry.js";

const spawned: Tactic[] = [];

export function allTactics(): Tactic[] {
  return [...tactics, ...spawned];
}

export function spawnFromFinding(feature: string, target: string, side: 1 | -1): Tactic {
  const id = `spawn-${feature}-${target}`;
  const existing = spawned.find((tactic) => tactic.id === id);
  if (existing) return existing;
  const horizon = Number(target.replace(/\D/g, "")) || 5;
  const tactic: Tactic = {
    id,
    name: `Verband ${feature}`,
    family: "eendje",
    blurb: `Geboren uit een correlatie: ${feature} → ${target}.`,
    honest: "Automatisch gespawnd uit de verbanden-scan. Alleen zinvol als het label 'echt' was. Zelfde kosten en dezelfde weektoets.",
    defaultLeverage: 20,
    params: { hold: horizon, sl: 40, dailyLossCapPct: 3, z: 0 },
    paramSpace: [{ key: "hold", min: 1, max: 60, step: 1 }, { key: "sl", min: 15, max: 60, step: 5 }],
    decide(ctx: TacticContext) {
      const value = featureValue(feature, ctx.bars, ctx.flow, ctx.i);
      if (value == null || value === 0) return null;
      const aligned = (value > 0 ? 1 : -1) * side;
      if (aligned <= 0) return null;
      return { side, leverage: 20, notionalFrac: 1, tpBps: null, slBps: 40, timeBars: horizon, tag: id };
    },
  };
  spawned.push(tactic);
  return tactic;
}
