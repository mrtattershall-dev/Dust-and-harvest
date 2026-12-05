// Everyday jobs as single routines, so a whole chore costs one decision
// instead of twenty: tending and laying out a farm, felling a tree the safe
// way round (leaves, saplings, logs, replant), and banking what is not needed.
import {
  blockAt, closeContainer, containerTotals, describeBlock, mineOne, openContainer, placeOne, saplingsAvailable, solidAt, totalsText,
  typeAt, useItemOn,
} from "./actions.js";
import { isLiquidId, isSource, isWaterId } from "./blocks.js";
import { system } from "@minecraft/server";
import { bump } from "./ledger.js";
import { approach, botCell, container, countItem, countLabel, countWhere, diffText, getIsland, inventoryTotals, listInventory, slotOfLabel, walkTo } from "./bot.js";
import { CROPS, cropByBlock, MIX_POOLS, MIXES_PER_ROUND, plantable, plantingOrder, rating, SEASON_NAMES, title } from "./farmconfig.js";
import { isWildGrass, mixName, plantMix, registerCrop, seasonNow, seasonText } from "./seasons.js";
import { add, dist, fail, posStr, setProp, short, sleep, toPos, ActionError } from "./util.js";

/** Run one step of a routine; a step that cannot be done is counted, not fatal. */
let unreachable = 0; // failed searches for a way in a row

async function attempt(bot, fn, tolerant = false) {
  try {
    await fn();
    unreachable = 0;
    return true;
  } catch (e) {
    if (!(e instanceof ActionError) || !bot.isValid || /Stopped by the player/.test(e.message)) throw e;
    // A failed search for a way is the most expensive thing there is: never run them back to back in one
    // game tick (the game stops scripts that hog it), and stop altogether when nothing can be reached.
    await sleep(1);
    if (!tolerant && /no walkable path|Cannot get within reach|no walkable way/i.test(e.message)) {
      if (++unreachable >= 5) {
        unreachable = 0;
        fail(`Stopped: five targets in a row could not be reached from where you are (last: ${e.message}) Walk to the place first (go_to or move_to), then call this again.`);
      }
    } else {
      unreachable = 0;
    }
    return false;
  }
}

const nearestFirst = (bot, cells) => {
  const here = botCell(bot);
  return cells.sort((a, b) => dist(a, here) - dist(b, here));
};

// ---------- farming ----------

const growth = (block) => {
  try {
    return block.permutation.getState("growth");
  } catch {
    return undefined;
  }
};
const isStem = (crop) => crop === "melon" || crop === "pumpkin";

function farmCentre(bot) {
  return getIsland()?.farm?.water ?? botCell(bot);
}

/** How many of an item the main chest holds (0 if it cannot be seen from here). */
function chestCount(bot, name) {
  try {
    const island = getIsland();
    const inv = island?.chest ? bot.dimension.getBlock(island.chest)?.getComponent("minecraft:inventory")?.container : undefined;
    return inv ? containerTotals(inv)[name] ?? 0 : 0;
  } catch {
    return 0;
  }
}

/**
 * One round of the farm: harvest what is ripe and replant it with its own
 * seed, pick melons, pumpkins and cane, then sow empty farmland with the
 * seeds that suit the season (keeping a reserve of each), and plant a few
 * Seed Mixes to discover new crops.
 */
async function tendFarm(bot, args) {
  const centre = farmCentre(bot);
  const radius = Math.max(3, Math.min(10, Number(args.radius) || 6));
  unreachable = 0;
  // Be at the farm before working it.
  if (dist(botCell(bot), centre) > radius + 8) {
    await walkTo(bot, (c) => Math.abs(c.x - centre.x) <= radius && Math.abs(c.z - centre.z) <= radius && Math.abs(c.y - centre.y - 1) <= 2, add(centre, 0, 1, 0), `The farm is around ${posStr(centre)} and there is no walkable way to it from here. Get there first (go_to fields if it is on the Farm Fields).`);
  }
  const season = seasonNow().name;
  const before = inventoryTotals(bot);
  // A big field is more than one call's work: stop after about three minutes and say so.
  const started = system.currentTick;
  const outOfTime = () => system.currentTick - started > 3400;
  const ripe = [];
  const fruit = [];
  const cane = [];
  const empty = [];
  const growing = [];
  const standing = {}; // crop -> plants on the farm
  for (let x = centre.x - radius; x <= centre.x + radius; x++) {
    for (let z = centre.z - radius; z <= centre.z + radius; z++) {
      for (let y = centre.y - 1; y <= centre.y + 3; y++) {
        const p = { x, y, z };
        const s = short(typeAt(bot, p));
        if (s === "air") continue;
        const crop = cropByBlock(s);
        if (crop) {
          registerCrop(p);
          standing[crop] = (standing[crop] ?? 0) + 1;
          const g = growth(blockAt(bot, p));
          if (g === 7 && !isStem(crop)) ripe.push({ ...p, crop });
          else growing.push({ ...p, crop, g });
        } else if (s === "melon_block" || s === "pumpkin") {
          fruit.push(p);
        } else if (s === "reeds" && short(typeAt(bot, add(p, 0, -1, 0))) === "reeds" && short(typeAt(bot, add(p, 0, -2, 0))) !== "reeds") {
          cane.push(p);
        } else if (s === "farmland" && short(typeAt(bot, add(p, 0, 1, 0))) === "air") {
          empty.push(add(p, 0, 1, 0));
        }
      }
    }
  }
  let harvested = 0;
  let replanted = 0;
  for (const p of nearestFirst(bot, ripe)) {
    if (outOfTime()) break;
    if (!(await attempt(bot, () => mineOne(bot, p, true)))) continue;
    harvested++;
    bump("#bot", "harvested");
    // Its own seed goes straight back in, so an established crop keeps itself going.
    const seed = CROPS[p.crop].seed;
    if (countItem(bot, seed) > 0 && (await attempt(bot, () => placeOne(bot, seed, p, false)))) replanted++;
  }
  let picked = 0;
  for (const p of nearestFirst(bot, [...fruit, ...cane])) {
    if (outOfTime()) break;
    if (await attempt(bot, () => mineOne(bot, p, true))) picked++;
  }

  // Sow: crops that suit the season, best first, never dipping into the reserve of an established crop.
  nearestFirst(bot, empty);
  const sown = {};
  for (const { crop, seed } of plantingOrder(season)) {
    let allowed = Math.min(countItem(bot, seed), plantable(countItem(bot, seed) + chestCount(bot, seed), standing[crop] ?? 0));
    while (allowed > 0 && empty.length > 0 && !outOfTime()) {
      const p = empty.shift();
      if (await attempt(bot, () => placeOne(bot, seed, p, false))) {
        sown[crop] = (sown[crop] ?? 0) + 1;
        standing[crop] = (standing[crop] ?? 0) + 1;
        allowed--;
      }
    }
  }
  const heldBack = Object.keys(CROPS).filter((c) => ["slow", "none"].includes(rating(c, season)) && countItem(bot, CROPS[c].seed) > 0).map((c) => CROPS[c].seed);

  // Seed Mixes: a couple per round, and only mixes whose crops mostly grow now. The rest stay stored.
  const sprouted = [];
  for (const mixSeason of [season, ...SEASON_NAMES.filter((n) => n !== season)]) {
    const pool = Object.keys(MIX_POOLS[mixSeason]);
    const suits = pool.filter((c) => ["good", "ok"].includes(rating(c, season))).length * 2 >= pool.length;
    while (suits && sprouted.length < MIXES_PER_ROUND && empty.length > 0) {
      const slot = slotOfLabel(bot, mixName(mixSeason));
      if (slot === undefined) break;
      const p = empty.shift();
      if (!(await attempt(bot, () => approach(bot, p)))) continue;
      const crop = plantMix(bot.dimension, p, mixSeason);
      if (!crop) continue;
      const c = container(bot);
      const stack = c.getItem(slot);
      if (stack.amount <= 1) c.setItem(slot, undefined);
      else {
        stack.amount -= 1;
        c.setItem(slot, stack);
      }
      sprouted.push(`${title(mixSeason)} mix -> ${crop}`);
    }
  }
  const mixesLeft = SEASON_NAMES.map((n) => [n, countLabel(bot, mixName(n))]).filter(([, n]) => n > 0).map(([n, c]) => `${mixName(n)} x${c}`);

  let boosted = 0;
  if (args.bone_meal === true) {
    for (const p of nearestFirst(bot, growing)) {
      if (countItem(bot, "bone_meal") < 1 || boosted >= 12) break;
      if (rating(p.crop, season) === "none") continue; // bone meal is wasted on a crop the season holds back
      if (await attempt(bot, () => useItemOn(bot, { item: "bone_meal", ...p }))) boosted++;
    }
  }
  const { gained } = diffText(before, inventoryTotals(bot));
  const sownText = Object.entries(sown).map(([c, n]) => `${n} ${c}`).join(", ");
  const stuck = growing.filter((c) => rating(c.crop, season) === "none").length;
  const stages = growing.length ? `${growing.length} plants still growing${stuck ? ` (${stuck} of them held back by the season: they wait, they do not die)` : ""}` : "nothing else growing";
  const notes = [];
  if (heldBack.length) notes.push(`kept out of the ground because they do not suit ${title(season)}: ${heldBack.join(", ")} (store them for their season)`);
  if (mixesLeft.length) notes.push(`seed mixes still carried: ${mixesLeft.join(", ")} (bank them)`);
  if (empty.length > 0) notes.push(`${empty.length} farmland blocks still empty`);
  if (outOfTime()) notes.push(`this was one call's worth: ${Math.max(0, ripe.length - harvested)} ripe crops are still standing, call farm tend again`);
  const tail = `${stages}${notes.length ? "; " + notes.join("; ") : ""}. ${seasonText()}`;
  if (harvested + picked + boosted + sprouted.length === 0 && !sownText) {
    return `Nothing to do on the farm around ${posStr(centre)}: ${tail}${ripe.length + growing.length + empty.length === 0 ? " There is no farm here yet: use farm with action make." : ""}`;
  }
  return `Farm around ${posStr(centre)}: harvested ${harvested} ripe crops (replanted ${replanted} with their own seeds), picked ${picked} melons/pumpkins/cane, sowed ${sownText || "nothing"}${sprouted.length ? `, planted ${sprouted.length} seed mixes (${sprouted.join("; ")})` : ""}${boosted ? `, bone-mealed ${boosted}` : ""}. Got: ${gained.join(", ") || "nothing new"}. ${tail}`;
}

/** Lay out a farm: an enclosed water source, farmland around it, and whatever seeds are carried. */
async function makeFarm(bot, args) {
  const water = toPos(args);
  const want = Math.max(1, Math.min(64, Number(args.count) || 8));
  const hoe = listInventory(bot).find((e) => /_hoe$/.test(e.id));
  if (!hoe) fail("A farm needs a hoe: wooden_hoe = 2 planks + 2 sticks at a crafting table.");
  const here = blockAt(bot, water);
  const hasWater = isWaterId(here.typeId) && isSource(here);
  if (!hasWater) {
    if (countItem(bot, "water_bucket") < 1 && countItem(bot, "ice") < 1) fail("A farm needs water: carry a water_bucket or an ice block (there is ice in the main chest at the start, more on Frost Isle, and the Trading Post sells water buckets some hours).");
    if (!solidAt(bot, water)) fail(`${posStr(water)} must be a ground block (dirt or grass at floor level) to dig the water hole in. Give the position of a block you walk on.`);
    // The hole must hold the water: solid on all four sides and underneath.
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) {
      const p = add(water, dx, dy, dz);
      if (!solidAt(bot, p)) fail(`The water would run out at ${posStr(p)} (it is ${short(typeAt(bot, p))}). Pick a ground block with solid blocks on all four sides and below, at least one block in from the island's edge.`);
    }
    if (solidAt(bot, add(water, 0, 1, 0))) fail(`Something stands on ${posStr(water)}. Pick open ground.`);
    await mineOne(bot, water, true);
    if (countItem(bot, "water_bucket") > 0) {
      await placeOne(bot, "water_bucket", water, false);
    } else {
      await placeOne(bot, "ice", water, false);
      await mineOne(bot, water, true);
      await sleep(10);
    }
    const now = blockAt(bot, water);
    if (!isLiquidId(now.typeId)) fail(`The water hole at ${posStr(water)} was dug but holds no water (it is ${describeBlock(now)}). Pour a water_bucket there.`);
  }
  const island = getIsland();
  island.farm = { water };
  setProp("skyai:island", island);

  // Farmland: ground at the water's level within 4 blocks, open above, nearest first.
  const spots = [];
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -4; dz <= 4; dz++) {
      const p = add(water, dx, 0, dz);
      const s = short(typeAt(bot, p));
      if ((s === "dirt" || s === "grass_block") && short(typeAt(bot, add(p, 0, 1, 0))) === "air") spots.push(p);
    }
  }
  spots.sort((a, b) => dist(a, water) - dist(b, water));
  let existing = 0;
  for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) if (short(typeAt(bot, add(water, dx, 0, dz))) === "farmland") existing++;
  let tilled = 0;
  for (const p of spots) {
    if (existing + tilled >= want) break;
    if (await attempt(bot, () => useItemOn(bot, { item: short(hoe.id), ...p }))) tilled++;
  }
  const tend = await tendFarm(bot, { radius: 5 });
  return `Farm laid out: water source at ${posStr(water)}, ${existing + tilled} farmland blocks (${tilled} new). Dirt left untilled nearby: ${Math.max(0, spots.length - tilled)} (keep some for saplings).\n${tend}\nFrom now on, farm with action tend harvests, replants and sows in one call.`;
}

/** Grow wild grass with bone meal on a grass block, break it all, and keep what the season gives. */
async function forage(bot, args) {
  unreachable = 0;
  const spend = Math.max(1, Math.min(8, Number(args.count) || 2));
  if (countItem(bot, "bone_meal") < 1) fail("Foraging needs bone_meal: 1 bone crafts into 3 (bones come from skeletons and from a skeleton spawner), or 8 for 8 coins at the Trading Post.");
  const here = botCell(bot);
  const wild = () => {
    const found = [];
    for (let dx = -7; dx <= 7; dx++) for (let dz = -7; dz <= 7; dz++) for (let dy = -2; dy <= 3; dy++) if (isWildGrass(typeAt(bot, add(here, dx, dy, dz)))) found.push(add(here, dx, dy, dz));
    return found;
  };
  const turf = [];
  for (let dx = -6; dx <= 6; dx++) {
    for (let dz = -6; dz <= 6; dz++) {
      for (let dy = -2; dy <= 2; dy++) {
        const p = add(here, dx, dy, dz);
        if (short(typeAt(bot, p)) === "grass_block" && short(typeAt(bot, add(p, 0, 1, 0))) === "air") turf.push(p);
      }
    }
  }
  if (turf.length === 0 && wild().length === 0) fail("There is no open grass block near you. Bone meal only grows grass on a green grass_block with air above (not on dirt). The Farm Fields are 400 grass blocks: go_to fields and forage there. Forest Isle and what is left of the home island have some too.");
  const before = inventoryTotals(bot);
  let used = 0;
  let broken = 0;
  for (let round = 0; round < spend && countItem(bot, "bone_meal") > 0 && turf.length > 0; round++) {
    // Spread the bone meal over different patches.
    const spot = nearestFirst(bot, turf).splice(Math.min(round * 3, turf.length - 1), 1)[0];
    if (await attempt(bot, () => useItemOn(bot, { item: "bone_meal", ...spot }))) used++;
    for (const p of nearestFirst(bot, wild())) {
      if (await attempt(bot, () => mineOne(bot, p, true))) {
        broken++;
        bump("#bot", "foraged");
      }
    }
  }
  if (used === 0) for (const p of nearestFirst(bot, wild())) if (await attempt(bot, () => mineOne(bot, p, true))) broken++;
  const { gained } = diffText(before, inventoryTotals(bot));
  const finds = gained.filter((g) => !/^bone_meal/.test(g));
  return `Foraged: used ${used} bone meal on grass blocks and broke ${broken} wild grass plants. Found: ${finds.join(", ") || "nothing this time"}. A seed mix becomes one random crop of its season when planted on farmland (farm with action tend plants a couple per round). ${seasonText()}`;
}

async function farm(bot, args) {
  const action = String(args.action ?? "tend");
  if (action === "forage") return forage(bot, args);
  if (action === "make") return makeFarm(bot, args);
  if (action === "tend") return tendFarm(bot, args);
  fail('farm: action must be "make", "tend" or "forage".');
}

// ---------- trees ----------

const isLog = (s) => /_log$/.test(s);
const isLeaf = (s) => s.endsWith("leaves");

/** Fell one tree the safe way: leaves first (saplings), then the trunk, then replant. */
async function chopTree(bot, args) {
  unreachable = 0;
  const here = botCell(bot);
  const range = 16;
  let base;
  const from = typeof args.x === "number" && typeof args.z === "number" ? { x: Math.floor(args.x), y: here.y, z: Math.floor(args.z) } : here;
  for (let x = from.x - range; x <= from.x + range; x++) {
    for (let z = from.z - range; z <= from.z + range; z++) {
      for (let y = here.y - 3; y <= here.y + 6; y++) {
        if (!isLog(short(typeAt(bot, { x, y, z })))) continue;
        if (isLog(short(typeAt(bot, { x, y: y - 1, z })))) continue; // not the bottom of its trunk
        if (!base || dist({ x, y, z }, from) < dist(base, from)) base = { x, y, z };
      }
    }
  }
  if (!base) fail(`No tree within ${range} blocks. Plant saplings and wait (bone_meal speeds them up), or look on Forest Isle.`);
  const wood = short(typeAt(bot, base)).replace(/_log$/, "");
  const trunk = [];
  for (let y = base.y; isLog(short(typeAt(bot, { x: base.x, y, z: base.z }))); y++) trunk.push({ x: base.x, y, z: base.z });
  const top = trunk[trunk.length - 1].y;
  const leaves = [];
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -3; dz <= 3; dz++) {
      for (let y = base.y; y <= top + 3; y++) {
        const p = { x: base.x + dx, y, z: base.z + dz };
        if (isLeaf(short(typeAt(bot, p)))) leaves.push(p);
      }
    }
  }
  const before = inventoryTotals(bot);
  // Lowest and nearest leaves first: their drops land on the ground, and they uncover the rest.
  leaves.sort((a, b) => a.y - b.y || dist(a, here) - dist(b, here));
  let leavesDone = 0;
  let leavesSkipped = 0;
  for (const p of leaves.slice(0, 70)) {
    // Leaves out over the void are often out of reach; that is expected and no reason to stop.
    if (await attempt(bot, () => mineOne(bot, p, true), true)) leavesDone++;
    else leavesSkipped++;
  }
  // Never take the trunk without a sapling to put back.
  if (!saplingsAvailable(bot)) {
    const { gained } = diffText(before, inventoryTotals(bot));
    return `Broke ${leavesDone} leaves of the ${wood} tree at ${posStr(base)} but got NO sapling, so the trunk was left standing (${trunk.length} logs). Got: ${gained.join(", ") || "nothing"}. ${leavesSkipped} leaves were out of reach. Get a sapling first (another tree's leaves, the chest, the Trading Post), then call chop_tree again.`;
  }
  let logs = 0;
  for (const p of trunk) {
    if (await attempt(bot, () => mineOne(bot, p, true))) {
      logs++;
      bump("#bot", "logs");
    }
  }
  // Replant where it stood, and any spare saplings on open soil nearby.
  const sapling = listInventory(bot).map((e) => short(e.id)).find((id) => id === `${wood}_sapling`) ?? listInventory(bot).map((e) => short(e.id)).find((id) => id.endsWith("_sapling"));
  let planted = 0;
  if (sapling && logs === trunk.length && (await attempt(bot, () => placeOne(bot, sapling, base, false)))) planted++;
  const { gained } = diffText(before, inventoryTotals(bot));
  const spare = countWhere(bot, (id) => short(id).endsWith("_sapling"));
  return `Felled the ${wood} tree at ${posStr(base)}: ${leavesDone} leaves, ${logs}/${trunk.length} logs. Got: ${gained.join(", ") || "nothing"}.${planted ? ` Replanted a ${sapling} where it stood.` : " NOT replanted: plant a sapling now."}${spare > 0 ? ` You still carry ${spare} saplings: plant them on open dirt 2 blocks apart, or bank them.` : ""}${leavesSkipped ? ` ${leavesSkipped} leaves were out of reach and will decay by themselves.` : ""}`;
}

// ---------- banking ----------

const FOOD = new Set(["cooked_beef", "cooked_porkchop", "cooked_mutton", "cooked_chicken", "mushroom_stew", "bread", "baked_potato", "apple", "sweet_berries", "carrot", "melon_slice", "potato", "golden_apple"]);
const TIER = { wooden: 1, golden: 1, stone: 2, iron: 3, diamond: 4, netherite: 5 };
const tierOf = (id) => TIER[short(id).split("_")[0]] ?? 0;

/** Put everything in the main chest except a working kit, in one go. */
async function bank(bot, args) {
  const island = getIsland();
  if (!island?.chest) fail("No main chest is recorded.");
  const keepNames = new Set((Array.isArray(args.keep) ? args.keep : []).map((k) => short(String(k))));
  const c = container(bot);
  // The kit: best pickaxe and sword, bow and arrows, food, torches, a few blocks for emergencies, and whatever was asked for.
  const best = {};
  for (let i = 0; i < c.size; i++) {
    const item = c.getItem(i);
    if (!item) continue;
    const kind = /_(pickaxe|sword|axe|hoe)$/.exec(short(item.typeId))?.[1];
    if (kind && (!best[kind] || tierOf(item.typeId) > tierOf(c.getItem(best[kind]).typeId))) best[kind] = i;
  }
  const keepSlot = new Set([best.pickaxe, best.sword].filter((v) => v !== undefined));
  let cobble = 0;
  const chest = await openContainer(bot, island.chest);
  const before = containerTotals(chest);
  let full = false;
  for (let i = 0; i < c.size; i++) {
    const item = c.getItem(i);
    if (!item || keepSlot.has(i)) continue;
    const s = short(item.typeId);
    if (keepNames.has(s) || FOOD.has(s) || s === "bow" || s === "arrow" || s === "torch" || s === "shield" || s === "bed") continue;
    if (s === "cobblestone" && cobble < 16) {
      // Keep a handful: sealing a shelter doorway, plugging a hole, a quick step up.
      const stay = Math.min(16 - cobble, item.amount);
      cobble += stay;
      if (stay === item.amount) continue;
      const moving = item.clone();
      moving.amount = item.amount - stay;
      const overflow = chest.addItem(moving);
      item.amount = stay + (overflow?.amount ?? 0);
      c.setItem(i, item);
      if (overflow) full = true;
      continue;
    }
    const overflow = chest.addItem(item);
    c.setItem(i, overflow);
    if (overflow) full = true;
  }
  closeContainer(bot);
  const after = containerTotals(chest);
  const stored = [];
  for (const [id, n] of Object.entries(after)) if (n > (before[id] ?? 0)) stored.push(`${id} x${n - (before[id] ?? 0)}`);
  if (stored.length === 0) return `Nothing to bank: you carry only your kit.${full ? " The main chest is FULL: craft and place another chest (8 planks) and remember_place it." : ""}`;
  return `Banked ${stored.join(", ")}. Kept your kit (best pickaxe and sword, bow, arrows, food, torches, 16 cobblestone${keepNames.size ? ", " + [...keepNames].join(", ") : ""}).${full ? " The main chest is FULL and some things stayed in your pockets: craft and place another chest (8 planks)." : ""} The chest now holds: ${totalsText(after)}.`;
}

/** The opposite of bank: take a working kit out of the main chest. The first thing to do after a death. */
async function kit(bot) {
  const island = getIsland();
  if (!island?.chest) fail("No main chest is recorded. Place a chest and name it with remember_place \"main chest\".");
  const chest = await openContainer(bot, island.chest);
  const mine = container(bot);
  const took = [];
  const have = (test) => listInventory(bot).some((e) => test(short(e.id)));
  const takeBest = (kind) => {
    if (have((id) => id.endsWith("_" + kind))) return;
    let best;
    for (let i = 0; i < chest.size; i++) {
      const item = chest.getItem(i);
      if (item && short(item.typeId).endsWith("_" + kind) && (best === undefined || tierOf(item.typeId) > tierOf(chest.getItem(best).typeId))) best = i;
    }
    if (best === undefined) return;
    const item = chest.getItem(best);
    if (!mine.addItem(item)) {
      chest.setItem(best, undefined);
      took.push(short(item.typeId));
    }
  };
  const takeUpTo = (test, want, label) => {
    let left = want - countWhere(bot, (id) => test(short(id)));
    let moved = 0;
    for (let i = 0; i < chest.size && left > 0; i++) {
      const item = chest.getItem(i);
      if (!item || !test(short(item.typeId))) continue;
      const n = Math.min(left, item.amount);
      const moving = item.clone();
      moving.amount = n;
      if (mine.addItem(moving)) break;
      if (n === item.amount) chest.setItem(i, undefined);
      else {
        item.amount -= n;
        chest.setItem(i, item);
      }
      left -= n;
      moved += n;
    }
    if (moved) took.push(`${label} x${moved}`);
  };
  takeBest("pickaxe");
  takeBest("sword");
  for (const piece of ["helmet", "chestplate", "leggings", "boots"]) takeBest(piece);
  takeUpTo((id) => id === "bow", 1, "bow");
  takeUpTo((id) => id === "shield", 1, "shield");
  takeUpTo((id) => id === "arrow", 64, "arrow");
  takeUpTo((id) => FOOD.has(id) && id !== "golden_apple", 16, "food");
  takeUpTo((id) => id === "cobblestone", 16, "cobblestone");
  takeUpTo((id) => id === "torch", 8, "torch");
  closeContainer(bot);
  const missing = [];
  if (!have((id) => id.endsWith("_pickaxe"))) missing.push("a pickaxe (stone_pickaxe is 6 coins at the Trading Post, or 3 cobblestone + 2 sticks)");
  if (!have((id) => id.endsWith("_sword"))) missing.push("a sword (stone_sword is 5 coins, or 2 cobblestone + 1 stick)");
  if (!have((id) => FOOD.has(id))) missing.push("food (bread x4 is 8 coins)");
  return `Kit from the main chest at ${posStr(island.chest)}: ${took.join(", ") || "nothing taken (you already carry it, or the chest has none)"}.${missing.length ? ` STILL MISSING: ${missing.join("; ")}. Coins are for this: go_to market and buy them.` : " You are equipped."}`;
}

export const ROUTINE_ACTIONS = { farm, chop_tree: chopTree, bank, kit };
