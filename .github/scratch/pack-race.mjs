// One full autopilot race on Breakwater Run tier 3 for one seed: sim time per tick and how many piloted riders are in 1,600 to 2,100 m.
// usage: node pack-race.mjs <worktree> <seed> <out.json>
import { performance } from "node:perf_hooks";
import { writeFileSync } from "node:fs";
const [root, seedArg, out] = process.argv.slice(2);
const seed = Number(seedArg);
const { practiceSetup } = await import(`${root}/packages/career/src/field.ts`);
const { recordedRules, roadLifeRace } = await import(`${root}/packages/career/src/bench.ts`);
const { trackFor } = await import(`${root}/packages/track/src/roads.ts`);
const { createRaceRun } = await import(`${root}/packages/sim/src/race-run.ts`);
const frame = Object.assign(new Map(), { controls: new Map(), handovers: new Map() });
const race = () => {
  const setup = practiceSetup(recordedRules, { ...roadLifeRace, seed }, trackFor(roadLifeRace.roadId));
  const run = createRaceRun({ ...setup, player: { ...setup.player, controller: "pilot" } });
  const ms = [], inPlaza = [], lead = [];
  for (let tick = 0; tick < 40000; tick += 1) {
    const t0 = performance.now(); run.step(frame); ms.push(performance.now() - t0);
    let n = 0, best = -1e9, racing = 0;
    for (const r of run.view.riders) {
      const active = r.finishTick < 0 && r.mode !== "wrecked" && r.mode !== "busted";
      if (active && r.s >= 1600 && r.s <= 2100) n += 1;
      if (active && r.profile.role === "racer") { racing += 1; best = Math.max(best, r.s); }
    }
    inPlaza.push(n); lead.push(Math.round(best));
    if (racing === 0) break;
  }
  return { ms, inPlaza, lead };
};
race();
const r = race();
writeFileSync(out, JSON.stringify({ seed, ...r }));
console.log(root.split("/").pop(), seed, r.ms.length, "ticks");
