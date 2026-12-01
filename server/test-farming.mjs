// Rules of the seasonal farming system, tested without the game:
// node server/test-farming.mjs
import {
  CROPS, cropBySeed, dropsMix, MIX_DROP_CHANCE, MIX_POOLS, nextStage, plantable, plantingOrder, rating, rollMix, SEASON_DAYS, SEASON_NAMES,
  seasonForDay, SEED_RESERVE,
} from "../addon/behavior_pack/scripts/farmconfig.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n      ${detail}`}`);
};
// A repeatable random source, so a failure can be reproduced.
const seeded = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

for (const season of SEASON_NAMES) {
  const random = seeded(SEASON_NAMES.indexOf(season) + 7);
  const seen = {};
  for (let i = 0; i < 4000; i++) {
    const crop = rollMix(season, random);
    seen[crop] = (seen[crop] ?? 0) + 1;
  }
  const pool = Object.keys(MIX_POOLS[season]);
  check(`${season} mix only ever becomes a crop from the ${season} pool`, Object.keys(seen).every((c) => pool.includes(c)), JSON.stringify(seen));
  check(`${season} mix can become every crop in its pool`, pool.every((c) => seen[c] > 0), JSON.stringify(seen));
  const [most] = Object.entries(MIX_POOLS[season]).sort((a, b) => b[1] - a[1])[0];
  const [least] = Object.entries(MIX_POOLS[season]).sort((a, b) => a[1] - b[1])[0];
  check(`${season} mix follows its weights (${most} more often than ${least})`, most === least || seen[most] > seen[least], JSON.stringify(seen));
}
check("Every crop a mix can become is a real crop with its own seed and produce", Object.values(MIX_POOLS).every((p) => Object.keys(p).every((c) => CROPS[c]?.seed && CROPS[c]?.produce && CROPS[c]?.block)));
check("No crop's seed or produce is a seed mix", Object.values(CROPS).every((c) => !/mix/.test(c.seed) && !/mix/.test(c.produce)));
check("Each seed plants exactly one crop", new Set(Object.values(CROPS).map((c) => c.seed)).size === Object.keys(CROPS).length && cropBySeed("wheat_seeds") === "wheat" && cropBySeed("carrot") === "carrot");

check("The year is four seasons of equal length, in order", [0, SEASON_DAYS - 1, SEASON_DAYS, 2 * SEASON_DAYS, 3 * SEASON_DAYS, 4 * SEASON_DAYS].map(seasonForDay).join() === "spring,spring,summer,autumn,winter,spring");
check("Every crop has a rating for every season and a season it grows well in", Object.keys(CROPS).every((c) => SEASON_NAMES.every((s) => ["good", "ok", "slow", "none"].includes(rating(c, s))) && SEASON_NAMES.some((s) => rating(c, s) === "good")));

const never = () => 0.999;
const always = () => 0;
check("Out of season (none) a crop is held at its stage, never set back below it", nextStage("wheat", "winter", 5, 3, 7, always) === 3 && nextStage("wheat", "winter", 3, 3, 7, always) === 3);
check("A crop held by the season is not destroyed, and one that was already ripe stays ripe", nextStage("wheat", "winter", 7, 7) === 7 && nextStage("melon", "winter", 0, 0) === 0 && nextStage("wheat", "winter", 2, 2) === 2);
check("Bone meal cannot force a crop ripe out of season", nextStage("wheat", "winter", 7, 0) === 0 && nextStage("wheat", "winter", 7, 4) === 4);
check("In season a ripe crop stays ripe", nextStage("wheat", "spring", 7, 3, 7, () => 0) === 7 && nextStage("melon", "spring", 7, 3, 7, () => 0) === 7);
check("In its good season a crop can gain a stage", nextStage("wheat", "spring", 2, 2, 7, always) === 3 && nextStage("wheat", "spring", 2, 2, 7, never) === 2);
check("In a slow season new growth is sometimes taken back, by one stage at most", nextStage("melon", "spring", 4, 3, 7, always) === 3 && nextStage("melon", "spring", 4, 3, 7, never) === 4);
check("In a normal season the game's own growth is left alone", nextStage("wheat", "summer", 4, 2, 7, always) === 4);
check("The first time a crop is seen nothing is taken from it", nextStage("wheat", "winter", 4, undefined) === 4);

check("The seed reserve is kept once a crop is established", plantable(SEED_RESERVE, 3) === 0 && plantable(SEED_RESERVE + 4, 3) === 4);
check("A crop that is not growing anywhere yet may be started from the reserve", plantable(1, 0) === 1 && plantable(0, 0) === 0);
check("Only crops that grow this season are offered for planting, best first", plantingOrder("winter").every((c) => ["good", "ok"].includes(c.rating)) && !plantingOrder("winter").some((c) => c.crop === "wheat") && plantingOrder("spring")[0].rating === "good");

const drops = (season) => {
  const random = seeded(99);
  let n = 0;
  for (let i = 0; i < 5000; i++) if (dropsMix(season, random)) n++;
  return n / 5000;
};
check("Grass drops a mix about as often as configured, and rarely in winter", SEASON_NAMES.every((s) => Math.abs(drops(s) - MIX_DROP_CHANCE[s]) < 0.03) && drops("winter") < drops("spring"), SEASON_NAMES.map((s) => `${s} ${drops(s)}`).join(", "));

console.log(`\n${failed === 0 ? "ALL CHECKS PASSED" : `${failed} CHECK(S) FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
