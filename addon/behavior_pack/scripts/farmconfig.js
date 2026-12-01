// Seasonal farming: every number that balances it, and the pure logic that
// uses those numbers. Nothing in this file touches the game, so it can be
// tested on its own (node server/test-farming.mjs).
//
// The design in one line: wild grass sometimes drops a Seed Mix for the
// current season; planting a mix on farmland turns it into ONE random crop
// from that season's pool; the grown crop gives the crop itself and that
// crop's own seeds, never another mix.

export const SEASON_DAYS = 7; // Minecraft days per season
export const SEASON_NAMES = ["spring", "summer", "autumn", "winter"];

/** How well a crop grows in a season. */
export const RATING = { good: "good", ok: "ok", slow: "slow", none: "none" };

/**
 * The crops. `block` is the planted block, `seed` the item that plants it
 * (carrots and potatoes are their own seed, as in the game), `produce` what a
 * ripe plant gives besides seeds. `seasons` lists spring, summer, autumn, winter.
 */
export const CROPS = {
  wheat: { block: "wheat", seed: "wheat_seeds", produce: "wheat", seasons: ["good", "ok", "ok", "none"] },
  carrot: { block: "carrots", seed: "carrot", produce: "carrot", seasons: ["good", "ok", "slow", "none"] },
  potato: { block: "potatoes", seed: "potato", produce: "potato", seasons: ["good", "ok", "good", "slow"] },
  beetroot: { block: "beetroot", seed: "beetroot_seeds", produce: "beetroot", seasons: ["ok", "slow", "good", "ok"] },
  melon: { block: "melon_stem", seed: "melon_seeds", produce: "melon_slice", seasons: ["slow", "good", "slow", "none"] },
  pumpkin: { block: "pumpkin_stem", seed: "pumpkin_seeds", produce: "pumpkin", seasons: ["slow", "ok", "good", "none"] },
};

/** Each season's mix: crop -> weight. Only these crops can come out of that season's mix. */
export const MIX_POOLS = {
  spring: { wheat: 4, carrot: 3, potato: 3, beetroot: 1 },
  summer: { melon: 4, wheat: 3, carrot: 2, pumpkin: 1 },
  autumn: { pumpkin: 4, potato: 3, beetroot: 3, wheat: 1 },
  winter: { beetroot: 4, potato: 3 },
};

/** Chance that one broken wild grass plant drops the season's Seed Mix. */
export const MIX_DROP_CHANCE = { spring: 0.3, summer: 0.3, autumn: 0.3, winter: 0.1 };

/** Growth engine, applied to each planted crop about every 30 seconds. */
export const GROWTH = {
  goodBoostChance: 0.35, // in its good season a crop gains an extra stage this often
  slowSetbackChance: 0.6, // in a slow season a stage it just gained is taken back this often
  // "none": the crop does not grow at all (it is held at the stage it had), and is never destroyed.
};

/** Seeds of each crop the farmer keeps back instead of planting. */
export const SEED_RESERVE = 2;
/** Seed mixes planted per tending round at most; the rest are stored. */
export const MIXES_PER_ROUND = 2;

export const seasonIndexForDay = (day) => Math.floor(Math.max(0, day) / SEASON_DAYS) % SEASON_NAMES.length;
export const seasonForDay = (day) => SEASON_NAMES[seasonIndexForDay(day)];
export const title = (season) => season[0].toUpperCase() + season.slice(1);

export const cropByBlock = (block) => Object.keys(CROPS).find((c) => CROPS[c].block === block);
export const cropBySeed = (seed) => Object.keys(CROPS).find((c) => CROPS[c].seed === seed);

/** "good" | "ok" | "slow" | "none" for a crop in a season. */
export function rating(crop, season) {
  return CROPS[crop]?.seasons[SEASON_NAMES.indexOf(season)] ?? "ok";
}

/** Pick the crop a mix of this season turns into. `random` returns 0..1. */
export function rollMix(season, random = Math.random) {
  const pool = MIX_POOLS[season];
  const total = Object.values(pool).reduce((a, b) => a + b, 0);
  let r = random() * total;
  for (const [crop, weight] of Object.entries(pool)) {
    r -= weight;
    if (r < 0) return crop;
  }
  return Object.keys(pool)[0];
}

/** Does a broken grass plant drop a mix this season? */
export const dropsMix = (season, random = Math.random) => random() < MIX_DROP_CHANCE[season];

/**
 * The growth engine's decision for one crop. `stage` is its stage now, `last`
 * the stage it had at the previous check (undefined the first time), `max` the
 * ripe stage. Returns the stage it should have.
 */
export function nextStage(crop, season, stage, last, max = 7, random = Math.random) {
  const r = rating(crop, season);
  // A crop the season does not allow keeps the stage it had: growth since the last check (bone meal
  // included) is undone. A plant that was already ripe stays ripe, and nothing ever goes below where it was.
  if (r === "none") return last === undefined || stage <= last ? stage : last;
  if (stage >= max) return stage; // otherwise ripe plants stay ripe
  if (r === "good") return random() < GROWTH.goodBoostChance ? stage + 1 : stage;
  if (last === undefined || stage <= last) return stage;
  if (r === "slow") return random() < GROWTH.slowSetbackChance ? stage - 1 : stage;
  return stage;
}

/**
 * How many of a seed may be planted now, keeping the reserve. `have` counts
 * pockets plus chest; `growing` is how many of that crop already stand on the
 * farm. With nothing growing yet, one may be planted even from the reserve,
 * so a new crop can get established.
 */
export function plantable(have, growing) {
  if (have <= 0) return 0;
  const spare = have - SEED_RESERVE;
  if (spare > 0) return spare;
  return growing === 0 ? 1 : 0;
}

/** Seeds worth planting this season, best first: [{ crop, seed, rating }]. Crops that would not grow are left out. */
export function plantingOrder(season) {
  const rank = { good: 0, ok: 1 };
  return Object.keys(CROPS)
    .map((crop) => ({ crop, seed: CROPS[crop].seed, rating: rating(crop, season) }))
    .filter((c) => c.rating in rank)
    .sort((a, b) => rank[a.rating] - rank[b.rating]);
}

export function seasonSummary(season) {
  const by = (r) => Object.keys(CROPS).filter((c) => rating(c, season) === r);
  return `grows well: ${by("good").join(", ") || "nothing"}; grows normally: ${by("ok").join(", ") || "nothing"}; slowly: ${by("slow").join(", ") || "nothing"}; not at all: ${by("none").join(", ") || "nothing"}`;
}
