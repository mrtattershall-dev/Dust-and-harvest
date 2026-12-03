// Builds the classic Skyblock start: an L-shaped dirt island with one tree
// and a chest, plus a small sand island further away.
//
// Two starter kits:
//   "milestone" - a working cobblestone generator is already built and the
//                 chest holds a stone pickaxe (for the first prototype test).
//   "classic"   - the original start: the chest holds a lava bucket and ice.
import { BlockPermutation } from "@minecraft/server";
import { makeStack } from "./blocks.js";
import { overworld, setProp, sleep } from "./util.js";

export function set(dim, x, y, z, type) {
  dim.setBlockType({ x, y, z }, "minecraft:" + type);
}

/** A simple oak tree. `base` is the position of the lowest log. */
export function buildTree(dim, base, wood = "oak") {
  const height = 5;
  const leaves = BlockPermutation.resolve(`minecraft:${wood}_leaves`);
  for (let dy = height - 3; dy <= height; dy++) {
    const radius = dy >= height - 1 ? 1 : 2;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const corner = Math.abs(dx) === radius && Math.abs(dz) === radius;
        if (corner && (dy === height || radius === 2)) continue;
        if (dx === 0 && dz === 0 && dy < height) continue;
        const b = dim.getBlock({ x: base.x + dx, y: base.y + dy, z: base.z + dz });
        if (b && b.isAir) b.setPermutation(leaves);
      }
    }
  }
  for (let dy = 0; dy < height; dy++) set(dim, base.x, base.y + dy, base.z, `${wood}_log`);
}

export function fillChest(dim, pos, items) {
  dim.setBlockType(pos, "minecraft:chest");
  const chest = dim.getBlock(pos)?.getComponent("minecraft:inventory")?.container;
  if (!chest) return;
  for (const [id, amount] of items) chest.addItem(makeStack(id, amount));
}

export async function waitForChunk(dim, pos) {
  for (let i = 0; i < 200; i++) {
    try {
      if (dim.getBlock(pos)) return true;
    } catch {
      // not loaded yet
    }
    await sleep(5);
  }
  return false;
}

/**
 * A stone lid over the generator's trench, one block above it. Without it,
 * players fall into the water hole and drown, monsters stand in the water
 * where they never burn, and a step onto the lava side is fatal. The
 * generator works the same underneath; the cobblestone is still mined from
 * the notch beside it.
 */
export function coverGenerator(dim, generator) {
  let placed = 0;
  for (const p of [generator.water, generator.hole, generator.cobble, generator.lava]) {
    try {
      const above = dim.getBlock({ x: p.x, y: p.y + 1, z: p.z });
      if (above?.isAir) {
        above.setType("minecraft:cobblestone");
        placed++;
      }
    } catch {
      // not loaded
    }
  }
  return placed;
}

const LIQUID = /water|lava/;
const typeOf = (dim, p) => {
  try {
    return dim.getBlock(p)?.typeId ?? "";
  } catch {
    return "";
  }
};
const holds = (dim, p) => {
  const id = typeOf(dim, p);
  return id !== "" && id !== "minecraft:air" && !LIQUID.test(id);
};
const at = (p, dx, dy, dz) => ({ x: p.x + dx, y: p.y + dy, z: p.z + dz });
const same = (a, b) => a.x === b.x && a.y === b.y && a.z === b.z;

/**
 * Is the generator leaking? True when its standing notch is flooded or any
 * wall that should hold the water or the lava in is missing.
 */
export function generatorLeaks(dim, g) {
  if (!g) return false;
  if (typeOf(dim, g.water) === "") return false; // not loaded: cannot tell
  return basinWalls(g).some((p) => !holds(dim, p)) || (g.stand && LIQUID.test(typeOf(dim, g.stand)));
}

/** Every cell that must be solid for the generator to hold its liquids. */
function basinWalls(g) {
  const inside = [g.water, g.hole, at(g.hole, 0, -1, 0), g.cobble, g.lava, ...(g.stand ? [g.stand] : [])];
  const walls = [];
  const need = (p) => {
    if (!inside.some((c) => same(c, p)) && !walls.some((c) => same(c, p))) walls.push(p);
  };
  const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const cell of [g.water, g.hole, at(g.hole, 0, -1, 0), g.lava, ...(g.stand ? [g.stand] : [])]) for (const [dx, dz] of sides) need(at(cell, dx, 0, dz));
  for (const cell of [g.water, at(g.hole, 0, -1, 0), g.cobble, g.lava, ...(g.stand ? [g.stand] : [])]) need(at(cell, 0, -1, 0));
  return walls;
}

/**
 * Put the generator back in working order: walls around the water, the hole
 * and the lava, both sources in place, the standing notch open, the lid on.
 * Returns how many blocks were changed. Leaves a working generator alone.
 */
export async function repairGenerator(dim, g) {
  let changed = 0;
  for (const p of basinWalls(g)) {
    if (holds(dim, p)) continue;
    dim.setBlockType(p, "minecraft:cobblestone");
    changed++;
  }
  // The cells that carry liquid or air must not be plugged.
  for (const p of [g.hole, at(g.hole, 0, -1, 0)]) {
    if (holds(dim, p)) {
      dim.setBlockType(p, "minecraft:air");
      changed++;
    }
  }
  if (g.stand) {
    for (const p of [g.stand, at(g.stand, 0, 1, 0)]) {
      if (typeOf(dim, p) !== "minecraft:air") {
        dim.setBlockType(p, "minecraft:air");
        changed++;
      }
    }
  }
  const source = (p) => {
    try {
      return dim.getBlock(p)?.permutation.getState("liquid_depth") === 0;
    } catch {
      return false;
    }
  };
  if (!(/water/.test(typeOf(dim, g.water)) && source(g.water))) {
    dim.runCommand(`setblock ${g.water.x} ${g.water.y} ${g.water.z} flowing_water`);
    changed++;
    await sleep(40);
  }
  if (!(/lava/.test(typeOf(dim, g.lava)) && source(g.lava))) {
    // The cell where cobblestone forms must be clear so the two can meet.
    if (holds(dim, g.cobble)) dim.setBlockType(g.cobble, "minecraft:air");
    dim.runCommand(`setblock ${g.lava.x} ${g.lava.y} ${g.lava.z} flowing_lava`);
    changed++;
  }
  changed += coverGenerator(dim, g);
  return changed;
}

/**
 * Give the home island its ground back: every cell of the original footprint
 * that is air or liquid becomes grass (two layers), and stray liquid sources
 * on it are removed. The generator's own cells are left alone.
 */
export function refillHome(dim, island) {
  const { x: ox, y: oy, z: oz } = island.origin;
  const g = island.generator;
  const keep = g ? [g.water, g.hole, at(g.hole, 0, -1, 0), g.cobble, g.lava, ...(g.stand ? [g.stand] : [])] : [];
  let changed = 0;
  for (let dx = 0; dx < 6; dx++) {
    for (let dz = 0; dz < 6; dz++) {
      if (dx >= 3 && dz >= 3) continue;
      for (const [dy, type] of [[-1, "dirt"], [0, "grass_block"]]) {
        const p = { x: ox + dx, y: oy + dy, z: oz + dz };
        if (keep.some((c) => same(c, p)) || holds(dim, p)) continue;
        dim.setBlockType(p, "minecraft:" + type);
        changed++;
      }
    }
  }
  return changed;
}

/** Create the islands. The top (grass) layer of the main island is at y=64. */
export async function createIsland(kit) {
  const dim = overworld();
  const origin = { x: 0, y: 64, z: 0 };
  const { x: ox, y: oy, z: oz } = origin;
  try {
    dim.runCommand(`tickingarea add circle ${ox + 2} ${oy} ${oz + 2} 3 skyai_home`);
  } catch {
    // already exists
  }
  if (!(await waitForChunk(dim, origin))) throw new Error("the island area did not load");

  // Main island: an L made of three 3x3 squares, 3 blocks thick.
  for (let dx = 0; dx < 6; dx++) {
    for (let dz = 0; dz < 6; dz++) {
      if (dx >= 3 && dz >= 3) continue;
      set(dim, ox + dx, oy, oz + dz, "grass_block");
      set(dim, ox + dx, oy - 1, oz + dz, "dirt");
      set(dim, ox + dx, oy - 2, oz + dz, "dirt");
    }
  }
  set(dim, ox + 1, oy - 2, oz + 1, "bedrock");
  const tree = { x: ox + 1, y: oy + 1, z: oz + 4 };
  buildTree(dim, tree);
  const chest = { x: ox + 5, y: oy + 1, z: oz + 1 };
  const spawn = { x: ox + 2, y: oy + 1, z: oz + 2 };
  const island = { origin, spawn, chest, tree, sand: { x: ox - 64, y: oy, z: oz }, kit };

  if (kit === "classic") {
    fillChest(dim, chest, [["lava_bucket", 1], ["ice", 2]]);
  } else {
    // A trench of four cells in a row: water, a deeper hole the water falls
    // into, the cell where cobblestone forms, and lava.
    const z = oz + 1;
    const water = { x: ox + 1, y: oy, z };
    const hole = { x: ox + 2, y: oy, z };
    const cobble = { x: ox + 3, y: oy, z };
    const lava = { x: ox + 4, y: oy, z };
    for (const p of [water, hole, cobble, lava]) set(dim, p.x, p.y, p.z, "air");
    set(dim, hole.x, hole.y - 1, hole.z, "air");
    // Placed with commands so the liquids start flowing (a scripted block change alone leaves them frozen).
    dim.runCommand(`setblock ${water.x} ${water.y} ${water.z} flowing_water`);
    await sleep(40); // let the water settle into the hole before adding lava
    dim.runCommand(`setblock ${lava.x} ${lava.y} ${lava.z} flowing_lava`);
    // A notch beside the cobblestone cell, at the same level, to stand in while
    // mining: from there the drops are within pick-up range.
    const stand = { x: cobble.x, y: oy, z: z + 1 };
    set(dim, stand.x, stand.y, stand.z, "air");
    island.generator = { water, hole, cobble, lava, stand };
    coverGenerator(dim, island.generator);
    fillChest(dim, chest, [["stone_pickaxe", 1], ["ice", 1]]);
  }

  setProp("skyai:island", island);
  try {
    dim.runCommand(`setworldspawn ${spawn.x} ${spawn.y} ${spawn.z}`);
    dim.runCommand(`gamerule spawnradius 0`);
  } catch {
    // not critical
  }
  buildSandIsland(island.sand).catch(() => {});
  return island;
}

/** The second island: sand with a cactus and a chest of rare starting items. */
async function buildSandIsland(at) {
  const dim = overworld();
  try {
    dim.runCommand(`tickingarea add circle ${at.x + 1} ${at.y} ${at.z + 1} 1 skyai_sand`);
  } catch {
    // may already exist
  }
  if (await waitForChunk(dim, at)) {
    for (let dx = 0; dx < 3; dx++) {
      for (let dz = 0; dz < 3; dz++) {
        // Sandstone underneath so the sand does not fall into the void.
        set(dim, at.x + dx, at.y - 2, at.z + dz, "sandstone");
        set(dim, at.x + dx, at.y - 1, at.z + dz, "sand");
        set(dim, at.x + dx, at.y, at.z + dz, "sand");
      }
    }
    set(dim, at.x, at.y + 1, at.z, "cactus");
    fillChest(dim, { x: at.x + 2, y: at.y + 1, z: at.z + 2 }, [
      ["obsidian", 10], ["melon_slice", 1], ["pumpkin_seeds", 1], ["sugar_cane", 1], ["red_mushroom", 1], ["brown_mushroom", 1],
    ]);
  }
  try {
    dim.runCommand(`tickingarea remove skyai_sand`);
  } catch {
    // fine
  }
}
