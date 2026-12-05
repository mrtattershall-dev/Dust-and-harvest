// Automatic machines: redstone farms and an auto-smelter. Each is a fixed
// design that is known to work, described as a list of parts and a list of
// blocks to place. The same plan is used when the server owner pre-builds
// one and when the AI builds one itself out of parts it has gathered.
//
// The AI's player cannot choose which way a piston, an observer or a hopper
// faces when it places one, so these blocks are set down by the script, with
// the parts taken from the player's inventory. (Assisted, like crafting.)
import { BlockPermutation, ItemStack } from "@minecraft/server";

// Which way things face. Each of these was checked on the real server by the
// machine test (a farm built with them cuts its plants and fills its chest).
export const FACING = {
  // piston: the direction its head pushes
  piston: { south: 2, north: 3, east: 4, west: 5, up: 1, down: 0 },
  // observer: the direction its face (the side that watches) points
  observer: { south: "south", north: "north", east: "east", west: "west" },
  // hopper: the direction its spout feeds
  hopper: { down: 0, north: 2, south: 3, west: 4, east: 5 },
};

/** Override a facing table for experiments (the machine test uses this to confirm the tables above). */
export function setFacing(kind, table) {
  FACING[kind] = { ...FACING[kind], ...table };
}

const cell = (x, y, z, type, states) => ({ x, y, z, type, ...(states ? { states } : {}) });

/**
 * A harvesting farm for a plant that grows as a column (sugar cane, bamboo).
 * `origin` is the corner with the lowest x and z, y the ground level it stands
 * on. It is `length` plants long along x and 5 deep along z:
 *
 *   z+0  backing blocks with redstone dust on top
 *   z+1  wall, pistons at the plants' second block, observers at their third
 *   z+2  the row of soil and plants
 *   z+3  a water channel that waters the soil and carries the pieces east
 *   z+4  the front wall
 *
 * An observer sees a plant reach its third block and pulses; the dust carries
 * the pulse along the back; every piston pushes once and cuts its plant at
 * the second block; the pieces fall into the water and float to a hopper at
 * the east end, which feeds the chest beside it.
 */
export function columnFarm(origin, length, plant) {
  const L = Math.max(2, Math.min(7, Math.floor(Number(length) || 6)));
  const { x, y, z } = origin;
  const blocks = [];
  const wall = "stone_bricks";
  const xEnd = x + L + 1; // the hopper's column
  // West end wall, and the front and back walls.
  for (let dy = 1; dy <= 2; dy++) for (let dz = 0; dz <= 4; dz++) blocks.push(cell(x, y + dy, z + dz, wall));
  for (let i = 1; i <= L; i++) {
    const px = x + i;
    blocks.push(cell(px, y + 1, z, wall), cell(px, y + 2, z, wall), cell(px, y + 3, z, wall)); // backing
    blocks.push(cell(px, y + 4, z, "redstone_wire"));
    blocks.push(cell(px, y + 1, z + 1, wall), cell(px, y + 2, z + 1, wall));
    blocks.push(cell(px, y + 3, z + 1, "piston", { facing_direction: FACING.piston.south }));
    blocks.push(cell(px, y + 4, z + 1, "observer", observerStates("south")));
    blocks.push(cell(px, y + 1, z + 2, plant === "bamboo" ? "grass_block" : "dirt"));
    blocks.push(cell(px, y + 2, z + 2, plant === "bamboo" ? "bamboo_sapling" : "reeds"));
    blocks.push(cell(px, y + 1, z + 4, "glass"), cell(px, y + 2, z + 4, "glass"));
  }
  // East end: the hopper sits one block down, under the end of the stream, feeding the chest beside it.
  blocks.push(cell(xEnd, y + 1, z + 2, wall), cell(xEnd, y + 2, z + 2, wall), cell(xEnd, y + 1, z + 1, wall), cell(xEnd, y + 1, z, wall));
  blocks.push(cell(xEnd, y + 1, z + 4, "glass"), cell(xEnd, y + 2, z + 4, "glass"));
  blocks.push(cell(xEnd + 1, y + 1, z + 3, wall), cell(xEnd + 1, y + 2, z + 3, wall));
  // Two hoppers in the ground carry the pieces out under the front wall to a chest whose lid is clear.
  const hopper = { x: xEnd, y, z: z + 3 };
  const chest = { x: xEnd, y, z: z + 5 };
  const water = { x: x + 1, y: y + 1, z: z + 3 };
  return {
    L,
    blocks,
    hoppers: [cell(hopper.x, hopper.y, hopper.z, "hopper", { facing_direction: FACING.hopper.south }), cell(hopper.x, hopper.y, hopper.z + 1, "hopper", { facing_direction: FACING.hopper.south })],
    chest,
    water,
    channel: Array.from({ length: L + 1 }, (_, i) => ({ x: x + 1 + i, y: y + 1, z: z + 3 })),
    size: { x0: x, x1: xEnd + 1, z0: z, z1: z + 5, top: y + 6 },
    parts: {
      piston: L, observer: L, redstone: L, hopper: 2, chest: 1, water_bucket: 1, glass: 2 * L + 2,
      stone_bricks: 5 * L + 16, [plant === "bamboo" ? "grass_block" : "dirt"]: L, [plant === "bamboo" ? "bamboo" : "sugar_cane"]: L,
    },
  };
}

function observerStates(direction) {
  const value = FACING.observer[direction];
  return typeof value === "string" ? { "minecraft:facing_direction": value } : { facing_direction: value };
}

/**
 * An auto-smelter: an input chest on a hopper over a furnace, a fuel chest on
 * a hopper beside it, and a hopper under the furnace that fills an output
 * chest. Put ore or food in the top chest and fuel in the side chest; take
 * the results from the bottom chest. `origin` as for the farm.
 */
export function autoSmelter(origin) {
  const { x, y, z } = origin;
  const blocks = [
    cell(x + 1, y + 1, z, "hopper", { facing_direction: FACING.hopper.east }), // under the furnace, feeding the output chest
    cell(x + 1, y + 2, z, "furnace"),
    cell(x + 1, y + 3, z, "hopper", { facing_direction: FACING.hopper.down }), // input
    cell(x, y + 2, z, "hopper", { facing_direction: FACING.hopper.east }), // fuel, into the furnace's side
    cell(x, y + 1, z, "stone_bricks"),
  ];
  return {
    blocks,
    chests: { input: { x: x + 1, y: y + 4, z }, fuel: { x, y: y + 3, z }, output: { x: x + 2, y: y + 1, z } },
    size: { x0: x, x1: x + 2, z0: z, z1: z, top: y + 5 },
    parts: { hopper: 3, furnace: 1, chest: 3, stone_bricks: 1 },
  };
}

export const MACHINE_KINDS = ["cane_farm", "bamboo_farm", "auto_smelter"];

export function machinePlan(kind, origin, length) {
  if (kind === "cane_farm") return columnFarm(origin, length, "sugar_cane");
  if (kind === "bamboo_farm") return columnFarm(origin, length, "bamboo");
  if (kind === "auto_smelter") return autoSmelter(origin);
  return undefined;
}

/** Set one planned block. */
function put(dim, c) {
  const block = dim.getBlock({ x: c.x, y: c.y, z: c.z });
  if (c.states) block.setPermutation(BlockPermutation.resolve("minecraft:" + c.type, c.states));
  else block.setType("minecraft:" + c.type);
}

/**
 * Place a machine in the world. Returns { chest | chests, failed: [..] }.
 * Liquids are poured by command so that they flow.
 */
export async function placeMachine(dim, kind, plan, wait) {
  const failed = [];
  const tryPut = (c) => {
    try {
      put(dim, c);
    } catch (e) {
      failed.push(`${c.type} at ${c.x},${c.y},${c.z}: ${e}`);
    }
  };
  for (const c of plan.blocks.filter((b) => b.type !== "redstone_wire" && b.type !== "reeds" && b.type !== "bamboo_sapling")) tryPut(c);
  if (kind === "auto_smelter") {
    for (const p of Object.values(plan.chests)) tryPut({ ...p, type: "chest" });
    return { chests: plan.chests, failed };
  }
  tryPut({ ...plan.chest, type: "chest" });
  for (const h of plan.hoppers) tryPut(h);
  try {
    dim.runCommand(`setblock ${plan.water.x} ${plan.water.y} ${plan.water.z} flowing_water`);
  } catch (e) {
    failed.push(`water: ${e}`);
  }
  // Plants and dust last: sugar cane needs the water to have reached its soil, dust needs its block.
  await wait(60);
  for (const c of plan.blocks.filter((b) => b.type === "redstone_wire" || b.type === "reeds" || b.type === "bamboo_sapling")) tryPut(c);
  return { chest: plan.chest, failed };
}

export function partsText(parts) {
  return Object.entries(parts).map(([item, n]) => `${item} x${n}`).join(", ");
}

/** For one item of a machine's parts: how the player can come by it. */
export const PART_SOURCES = {
  piston: "craft: 3 planks + 4 cobblestone + 1 iron_ingot + 1 redstone",
  observer: "craft: 6 cobblestone + 2 redstone + 1 quartz (quartz is sold at the Trading Post)",
  redstone: "Ore Rock's redstone ore (iron pickaxe), or the Trading Post",
  hopper: "craft: 5 iron_ingot + 1 chest",
  chest: "craft: 8 planks",
  furnace: "craft: 8 cobblestone",
  water_bucket: "fill a bucket (3 iron_ingot) at any water source",
  glass: "smelt sand",
  stone_bricks: "smelt cobblestone to stone, then craft 4 stone into 4 stone_bricks",
  dirt: "the Trading Post, or spare dirt",
  grass_block: "the Trading Post",
  sugar_cane: "the farm, or the Sand Island chest",
  bamboo: "Jungle Isle",
};

export function newItem(id, amount) {
  return new ItemStack("minecraft:" + id, amount);
}
