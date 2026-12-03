// The wider world: themed islands floating around the home island, each with
// something the home island cannot make, and the Trading Post. They are built
// once (also into a world that already exists) and recorded as "places".
//
// Bedrock has no script call that changes a biome, so these are islands made
// of each biome's blocks, plants and trees, not real biome regions.
import { BlockPermutation } from "@minecraft/server";
import { buildTree, coverGenerator, fillChest, set, waitForChunk } from "./island.js";
import { getProp, overworld, setProp, sleep } from "./util.js";

/** Offsets are from the home island's origin; `half` is the island's half-width at the top. */
export const PLACE_DEFS = [
  { id: "market", title: "Trading Post", dx: 2, dz: -22, half: 3, what: "sell what you make and buy what the island cannot (iron, dirt, seeds, a bed, buckets). A stone bridge already leads there from the home island" },
  { id: "sand", title: "Sand Island", dx: -63, dz: 1, half: 1, what: "sand, a cactus, and a chest with obsidian, a melon slice, pumpkin seeds, sugar cane and mushrooms" },
  { id: "forest", title: "Forest Isle", dx: 48, dz: 2, half: 4, what: "birch and spruce trees, flowers, tall grass (seeds), and a chest with saplings and bone meal" },
  { id: "frost", title: "Frost Isle", dx: 2, dz: 52, half: 4, what: "snow, ice (water sources), a spruce tree, and a chest with carrots, potatoes and berries" },
  { id: "mine", title: "Ore Rock", dx: 2, dz: -58, half: 4, what: "a stone mound with coal, iron, copper, gold, redstone, lapis and a little diamond. The ore grows back slowly. Iron needs a stone pickaxe, gold/redstone/diamond an iron one" },
  { id: "jungle", title: "Jungle Isle", dx: 50, dz: 48, half: 4, what: "a jungle tree, bamboo, melons, and a chest with cocoa and jungle saplings" },
  { id: "mushroom", title: "Mushroom Isle", dx: -46, dz: 46, half: 3, what: "mycelium and mushrooms, and a chest with bowls for stew" },
  { id: "fields", title: "Farm Fields", dx: -25, dz: 24, half: 10, what: "a 20 by 20 field of grass over dirt 5 blocks deep, with a pond in the middle: room for a real farm, and 400 grass blocks to use bone meal on for Seed Mixes. A chest by the pond holds a hoe and bone meal" },
];

const getIslandRecord = () => getProp("skyai:island", undefined);

function square(dim, cx, y, cz, half, type, round = true) {
  for (let dx = -half; dx <= half; dx++) {
    for (let dz = -half; dz <= half; dz++) {
      if (round && half > 1 && Math.abs(dx) === half && Math.abs(dz) === half) continue;
      trySet(dim, cx + dx, y, cz + dz, type);
    }
  }
}

function trySet(dim, x, y, z, type) {
  try {
    set(dim, x, y, z, type);
    return true;
  } catch (e) {
    console.warn(`[SkyAI] could not place ${type} at ${x},${y},${z}: ${e}`);
    return false;
  }
}

function isAir(dim, x, y, z) {
  try {
    return dim.getBlock({ x, y, z })?.isAir === true;
  } catch {
    return false;
  }
}

function torch(dim, x, y, z) {
  if (!isAir(dim, x, y, z)) return;
  try {
    dim.getBlock({ x, y, z }).setPermutation(BlockPermutation.resolve("minecraft:torch", { torch_facing_direction: "top" }));
  } catch {
    trySet(dim, x, y, z, "torch");
  }
}

/** A floating island body: the top layer plus two narrowing layers underneath. */
function body(dim, cx, y, cz, half, top, under) {
  square(dim, cx, y, cz, half, top);
  square(dim, cx, y - 1, cz, Math.max(1, half - 1), under);
  square(dim, cx, y - 2, cz, Math.max(1, half - 2), under, false);
}

const ORES = [["coal_ore", 14], ["iron_ore", 12], ["copper_ore", 6], ["gold_ore", 3], ["redstone_ore", 3], ["lapis_ore", 2], ["diamond_ore", 1]];
function oreFor(roll) {
  let r = roll % 100;
  for (const [name, share] of ORES) {
    if (r < share) return name;
    r -= share;
  }
  return "stone";
}
const hash = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;

/** The cells of Ore Rock's mound (everything above its base). */
function moundCells(cx, y, cz) {
  const cells = [];
  for (const [dy, half] of [[1, 3], [2, 2], [3, 1]]) {
    for (let dx = -half; dx <= half; dx++) for (let dz = -half; dz <= half; dz++) cells.push({ x: cx + dx, y: y + dy, z: cz + dz });
  }
  return cells;
}

/** Farm Fields: 20 x 20, grass on top of four layers of dirt, a 2 x 2 pond in the middle. Only fills empty space. */
async function buildFields(dim, cx, y, cz) {
  for (let dy = -4; dy <= 0; dy++) {
    for (let dx = -10; dx <= 9; dx++) {
      for (let dz = -10; dz <= 9; dz++) {
        if (isAir(dim, cx + dx, y + dy, cz + dz)) trySet(dim, cx + dx, y + dy, cz + dz, dy === 0 ? "grass_block" : "dirt");
      }
      if (dx % 5 === 0) await sleep(1); // 2000 blocks: spread over a few seconds so the server does not stall
    }
  }
  for (const [dx, dz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) trySet(dim, cx + dx, y, cz + dz, "water");
  fillChest(dim, { x: cx + 2, y: y + 1, z: cz }, [["wooden_hoe", 1], ["bone_meal", 16], ["wheat_seeds", 4]]);
}

const BUILDERS = {
  fields: buildFields,
  market(dim, cx, y, cz) {
    body(dim, cx, y, cz, 3, "stone_bricks", "stone");
    trySet(dim, cx, y + 1, cz, "emerald_block");
    for (const [dx, dz] of [[-3, -2], [3, -2], [-3, 2], [3, 2], [-2, -3], [2, -3]]) torch(dim, cx + dx, y + 1, cz + dz);
  },
  forest(dim, cx, y, cz) {
    body(dim, cx, y, cz, 4, "grass_block", "dirt");
    buildTree(dim, { x: cx - 2, y: y + 1, z: cz - 2 }, "birch");
    buildTree(dim, { x: cx + 2, y: y + 1, z: cz + 2 }, "spruce");
    for (const [dx, dz, plant] of [[-3, 1, "poppy"], [1, -3, "dandelion"], [3, -1, "short_grass"], [-1, 3, "short_grass"], [0, -2, "short_grass"], [-3, -1, "short_grass"]]) trySet(dim, cx + dx, y + 1, cz + dz, plant);
    fillChest(dim, { x: cx, y: y + 1, z: cz }, [["birch_sapling", 2], ["spruce_sapling", 2], ["wheat_seeds", 4], ["bone_meal", 8], ["apple", 3]]);
  },
  frost(dim, cx, y, cz) {
    body(dim, cx, y, cz, 4, "snow", "dirt");
    for (const [dx, dz] of [[-2, -2], [-1, -2], [-2, -1], [-1, -1], [-3, -2], [-2, -3]]) trySet(dim, cx + dx, y, cz + dz, "ice");
    for (let dx = 1; dx <= 3; dx++) for (let dz = 1; dz <= 3; dz++) trySet(dim, cx + dx, y, cz + dz, "podzol");
    buildTree(dim, { x: cx + 2, y: y + 1, z: cz + 2 }, "spruce");
    fillChest(dim, { x: cx, y: y + 1, z: cz }, [["ice", 4], ["snowball", 16], ["spruce_sapling", 1], ["carrot", 2], ["potato", 2], ["sweet_berries", 4]]);
  },
  mine(dim, cx, y, cz) {
    body(dim, cx, y, cz, 4, "stone", "stone");
    for (const p of moundCells(cx, y, cz)) trySet(dim, p.x, p.y, p.z, oreFor(hash(p.x, p.y, p.z)));
    fillChest(dim, { x: cx - 4, y: y + 1, z: cz }, [["torch", 8], ["coal", 4], ["bread", 4]]);
  },
  jungle(dim, cx, y, cz) {
    body(dim, cx, y, cz, 4, "grass_block", "dirt");
    for (let dx = -3; dx <= -1; dx++) for (let dz = -3; dz <= -1; dz++) trySet(dim, cx + dx, y, cz + dz, "podzol");
    buildTree(dim, { x: cx - 2, y: y + 1, z: cz - 2 }, "jungle");
    for (const [dx, dz] of [[3, 0], [3, 1], [2, 3]]) trySet(dim, cx + dx, y + 1, cz + dz, "bamboo");
    trySet(dim, cx + 1, y + 1, cz - 3, "melon_block");
    trySet(dim, cx - 3, y + 1, cz + 2, "melon_block");
    fillChest(dim, { x: cx, y: y + 1, z: cz }, [["jungle_sapling", 2], ["cocoa_beans", 3], ["bamboo", 4], ["melon_seeds", 2]]);
  },
  mushroom(dim, cx, y, cz) {
    body(dim, cx, y, cz, 3, "mycelium", "dirt");
    for (const [dx, dz, plant] of [[-2, -1, "red_mushroom"], [1, -2, "brown_mushroom"], [2, 1, "red_mushroom"], [-1, 2, "brown_mushroom"], [2, -2, "brown_mushroom"]]) trySet(dim, cx + dx, y + 1, cz + dz, plant);
    fillChest(dim, { x: cx, y: y + 1, z: cz }, [["red_mushroom", 4], ["brown_mushroom", 4], ["bowl", 4]]);
  },
};

async function withArea(dim, cx, y, cz, half, fn) {
  try {
    dim.runCommand(`tickingarea add circle ${cx} ${y} ${cz} 2 skyai_tmp`);
  } catch {
    // may already exist
  }
  try {
    let loaded = true;
    for (const [dx, dz] of [[-half, -half], [half, -half], [-half, half], [half, half], [0, 0]]) loaded = (await waitForChunk(dim, { x: cx + dx, y, z: cz + dz })) && loaded;
    if (!loaded) return false;
    await fn();
    return true;
  } finally {
    try {
      dim.runCommand("tickingarea remove skyai_tmp");
    } catch {
      // fine
    }
    await sleep(2);
  }
}

/** A ready-made stone bridge from the home island to the Trading Post, only where there is nothing yet. */
async function marketBridge(dim, island, place) {
  const { x: ox, y, z: oz } = island.origin;
  const from = oz - 1;
  const to = place.z + place.half + 1;
  for (let z = from; z >= to; z--) {
    for (const x of [ox + 1, ox + 2]) if (isAir(dim, x, y, z)) trySet(dim, x, y, z, "stone_bricks");
    if ((from - z) % 6 === 3) torch(dim, ox + 2, y + 1, z);
  }
}

/**
 * Make sure every place exists and is recorded. Safe to run on every start:
 * a place that is already recorded is left alone.
 */
export async function ensurePlaces() {
  const dim = overworld();
  let island = getIslandRecord();
  if (!island) return;
  island.places = island.places ?? {};
  const { x: ox, y, z: oz } = island.origin;
  for (const def of PLACE_DEFS) {
    if (island.places[def.id]) continue;
    const place = { title: def.title, x: ox + def.dx, y, z: oz + def.dz, half: def.half };
    let ok = true;
    if (BUILDERS[def.id]) {
      try {
        ok = await withArea(dim, place.x, y, place.z, def.half, async () => BUILDERS[def.id](dim, place.x, y, place.z));
      } catch (e) {
        ok = false;
        console.warn(`[SkyAI] building ${def.title} failed: ${e}`);
      }
    }
    if (!ok) continue;
    // Other code may have saved the record while this was waiting for chunks.
    island = getIslandRecord() ?? island;
    island.places = { ...(island.places ?? {}), [def.id]: place };
    setProp("skyai:island", island);
    console.warn(`[SkyAI] place ready: ${def.title} at ${place.x},${y},${place.z}`);
  }
  island = getIslandRecord() ?? island;
  // Worlds made before the generator had a lid get one now.
  if (island.generator) {
    try {
      // Checked on every start: it only fills cells that are still open air.
      const placed = coverGenerator(dim, island.generator);
      if (placed) console.warn(`[SkyAI] generator covered with a stone lid (${placed} blocks)`);
    } catch (e) {
      console.warn(`[SkyAI] generator lid failed: ${e}`);
    }
  }
  if (island.places.market && !island.marketBridge) {
    try {
      await marketBridge(dim, island, island.places.market);
      island = getIslandRecord() ?? island;
      island.marketBridge = true;
      setProp("skyai:island", island);
    } catch (e) {
      console.warn(`[SkyAI] market bridge failed: ${e}`);
    }
  }
}

export const placeDef = (id) => PLACE_DEFS.find((d) => d.id === id);

/** Find a place by id or by (part of) its title. */
export function findPlace(name) {
  const island = getIslandRecord();
  const wanted = String(name ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!island?.places || !wanted) return undefined;
  for (const def of PLACE_DEFS) {
    const title = def.title.toLowerCase().replace(/[^a-z]/g, "");
    if (island.places[def.id] && (def.id === wanted || title === wanted || title.includes(wanted) || wanted.includes(def.id))) return { id: def.id, ...island.places[def.id], what: def.what };
  }
  return undefined;
}

/** The place whose ground a position is on (with one block of slack), if any. */
export function placeAt(pos) {
  const island = getIslandRecord();
  for (const [id, p] of Object.entries(island?.places ?? {})) {
    if (Math.abs(pos.x - p.x) <= p.half + 1 && Math.abs(pos.z - p.z) <= p.half + 1 && Math.abs(pos.y - p.y) <= 6) return { id, ...p };
  }
  return undefined;
}

/** Ore Rock slowly grows back: now and then an empty mound cell fills in again. */
export function regrowOre(playersNear) {
  const island = getIslandRecord();
  const p = island?.places?.mine;
  if (!p) return 0;
  const dim = overworld();
  let grown = 0;
  for (const cell of moundCells(p.x, p.y, p.z)) {
    if (!isAir(dim, cell.x, cell.y, cell.z) || Math.random() > 0.3) continue;
    // Never grow a block into the space a player is standing in.
    if (playersNear.some((l) => Math.abs(l.x - cell.x - 0.5) < 1.5 && Math.abs(l.z - cell.z - 0.5) < 1.5 && l.y - cell.y > -2.5 && l.y - cell.y < 1.5)) continue;
    if (trySet(dim, cell.x, cell.y, cell.z, oreFor(Math.floor(Math.random() * 100)))) grown++;
  }
  return grown;
}
