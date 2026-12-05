// "Two months later": builds out the world as if the AI had been living in
// it for a long time. A castle with a keep, towers, a gatehouse, a
// storehouse, a spawner hall, a smithy with its own generator and a garden;
// the Farm Fields laid out in crop bands with a barn and a windmill; a
// pasture with named animals; and every bridge widened and lit.
//
// It is a one-time maintenance action (not offered to the AI), run by the
// server owner. Everything is placed by the game directly, then recorded so
// that the AI's own tools know the place: places, the main chest, the
// generator, the shelter, its spawners, its coins and counters.
import { BlockPermutation, ItemStack } from "@minecraft/server";
import { lineCells } from "./build.js";
import { machinePlan, placeMachine } from "./machines.js";
import { ESTABLISHED } from "./missions.js";
import { buildTree, fillChest } from "./island.js";
import { account, markDirty, saveLedger } from "./ledger.js";
import { PLACE_DEFS } from "./places.js";
import { registerCrop } from "./seasons.js";
import { registerSpawner, stackSpawner } from "./spawners.js";
import { getProp, overworld, setProp, sleep } from "./util.js";

const hash = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0;

/** A small block-placing helper that counts what it does and never throws. */
function makeBuilder(dim) {
  const b = {
    placed: 0,
    failed: [],
    sinceYield: 0,
    get(x, y, z) {
      try {
        return dim.getBlock({ x, y, z });
      } catch {
        return undefined;
      }
    },
    isAir(x, y, z) {
      return b.get(x, y, z)?.isAir === true;
    },
    set(x, y, z, type, states) {
      try {
        if (states) b.get(x, y, z).setPermutation(BlockPermutation.resolve("minecraft:" + type, states));
        else dim.setBlockType({ x, y, z }, "minecraft:" + type);
        b.placed++;
        b.sinceYield++;
        return true;
      } catch (e) {
        if (b.failed.length < 20) b.failed.push(`${type} at ${x},${y},${z}: ${e}`);
        return false;
      }
    },
    /** Only where there is nothing yet: never overwrites what stands there. */
    add(x, y, z, type) {
      return b.isAir(x, y, z) ? b.set(x, y, z, type) : false;
    },
    fill(x0, y0, z0, x1, y1, z1, type) {
      const pick = typeof type === "function" ? type : () => type;
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) b.set(x, y, z, pick(x, y, z));
    },
    /** The four walls of a box, no floor or roof. */
    ring(x0, y0, z0, x1, y1, z1, type) {
      const pick = typeof type === "function" ? type : () => type;
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (x === x0 || x === x1 || z === z0 || z === z1) for (let y = y0; y <= y1; y++) b.set(x, y, z, pick(x, y, z));
    },
    torch(x, y, z) {
      b.set(x, y, z, "torch", { torch_facing_direction: "top" });
    },
    async breathe() {
      if (b.sinceYield > 1200) {
        b.sinceYield = 0;
        await sleep(1);
      }
    },
  };
  return b;
}

// Stone that looks lived in: mostly clean bricks, some mossy, some cracked.
const aged = (x, y, z) => {
  const r = hash(x, y, z) % 20;
  return r < 2 ? "mossy_stone_bricks" : r < 4 ? "cracked_stone_bricks" : "stone_bricks";
};
const yard = (x, y, z) => ["cobblestone", "cobblestone", "stone", "andesite", "gravel", "cobblestone"][hash(x, 7, z) % 6];
const rock = (x, y, z) => ["stone", "stone", "cobblestone", "andesite"][hash(x, y, z) % 4];

async function withArea(dim, x, z, name, fn) {
  try {
    dim.runCommand(`tickingarea add circle ${x} 64 ${z} 4 ${name}`);
  } catch {
    // already there
  }
  for (let i = 0; i < 200; i++) {
    try {
      if (dim.getBlock({ x, y: 64, z })) break;
    } catch {
      // not loaded yet
    }
    await sleep(5);
  }
  try {
    return await fn();
  } finally {
    try {
      dim.runCommand(`tickingarea remove ${name}`);
    } catch {
      // fine
    }
  }
}

/** A stepped roof: each layer one block smaller, ending in a cap. */
function steppedRoof(b, x0, z0, x1, z1, y, type, cap) {
  let layer = 0;
  while (x0 + layer <= x1 - layer && z0 + layer <= z1 - layer) {
    b.fill(x0 + layer, y + layer, z0 + layer, x1 - layer, y + layer, z1 - layer, type);
    layer++;
  }
  if (cap) cap((x0 + x1) >> 1, y + layer, (z0 + z1) >> 1);
}

// ---------- the castle ----------

const C = { x0: 20, x1: 58, z0: -41, z1: -3, y: 64 }; // offsets from the island origin
const GATE_Z = [-23, -22, -21];

async function castle(b, o, summary) {
  const X0 = o.x + C.x0;
  const X1 = o.x + C.x1;
  const Z0 = o.z + C.z0;
  const Z1 = o.z + C.z1;
  const Y = o.y;
  const cx = (X0 + X1) >> 1;
  const cz = (Z0 + Z1) >> 1;
  const gz = GATE_Z.map((z) => o.z + z);

  // The rock it stands on: flat on top, ragged underneath.
  for (let x = X0 - 1; x <= X1 + 1; x++) {
    for (let z = Z0 - 1; z <= Z1 + 1; z++) {
      const edge = Math.max(Math.abs(x - cx) / (cx - X0 + 1), Math.abs(z - cz) / (cz - Z0 + 1));
      const depth = 3 + Math.round(7 * Math.pow(Math.max(0, 1 - edge), 0.7)) + (hash(x, 3, z) % 2);
      for (let d = 0; d < depth; d++) b.set(x, Y - d, z, d === 0 ? yard(x, Y, z) : rock(x, Y - d, z));
    }
    await b.breathe();
  }

  // Curtain wall, three thick and five high, with a walk on top and battlements on the outer edge.
  for (let x = X0; x <= X1; x++) {
    for (let z = Z0; z <= Z1; z++) {
      const dist = Math.min(x - X0, X1 - x, z - Z0, Z1 - z);
      if (dist > 2) continue;
      for (let y = Y + 1; y <= Y + 5; y++) b.set(x, y, z, aged(x, y, z));
      if (dist === 0 && (x + z) % 2 === 0) b.set(x, Y + 6, z, "stone_bricks");
      if (dist === 2 && (x + z) % 7 === 0) b.torch(x, Y + 6, z);
    }
    await b.breathe();
  }

  // Corner towers with pointed roofs.
  for (const [tx, tz] of [[X0, Z0], [X1 - 6, Z0], [X0, Z1 - 6], [X1 - 6, Z1 - 6]]) {
    b.fill(tx, Y + 1, tz, tx + 6, Y + 13, tz + 6, "air");
    b.ring(tx, Y + 1, tz, tx + 6, Y + 13, tz + 6, aged);
    b.fill(tx + 1, Y + 5, tz + 1, tx + 5, Y + 5, tz + 5, "spruce_planks"); // a floor level with the wall walk
    b.fill(tx + 1, Y + 12, tz + 1, tx + 5, Y + 12, tz + 5, "spruce_planks");
    const inward = [tx === X0 ? tx + 6 : tx, tz === Z0 ? tz + 6 : tz];
    // Doorways onto both wall walks (in the middle lane of each wall), and into the courtyard at ground level.
    const laneZ = tz === Z0 ? tz + 1 : tz + 5;
    const laneX = tx === X0 ? tx + 1 : tx + 5;
    for (const y of [Y + 6, Y + 7]) {
      b.set(inward[0], y, laneZ, "air");
      b.set(laneX, y, inward[1], "air");
    }
    b.set(inward[0], Y + 1, tz + 3, "air");
    b.set(inward[0], Y + 2, tz + 3, "air");
    for (const [wx, wz] of [[tx + 3, tz], [tx + 3, tz + 6], [tx, tz + 3], [tx + 6, tz + 3]]) for (const y of [Y + 9, Y + 10]) b.set(wx, y, wz, "glass");
    b.set(tx + 3, Y + 5, tz + 3, "sea_lantern");
    b.set(tx + 3, Y, tz + 3, "sea_lantern");
    for (let x = tx - 1; x <= tx + 7; x++) for (let z = tz - 1; z <= tz + 7; z++) if (x === tx - 1 || x === tx + 7 || z === tz - 1 || z === tz + 7) b.set(x, Y + 14, z, "spruce_slab");
    steppedRoof(b, tx, tz, tx + 6, tz + 6, Y + 14, "dark_oak_planks", (px, py, pz) => {
      b.set(px, py, pz, "cobblestone_wall");
      b.set(px, py + 1, pz, "sea_lantern");
    });
    await b.breathe();
  }

  // West gate: an arched passage through the wall between two turrets, facing the Trading Post.
  b.fill(X0, Y + 1, gz[0], X0 + 2, Y + 4, gz[2], "air");
  b.fill(X0, Y, gz[0], X0 + 2, Y, gz[2], "stone_bricks");
  for (const z of gz) b.set(X0, Y + 4, z, "iron_bars");
  for (const tz of [gz[0] - 5, gz[2] + 1]) {
    b.fill(X0 - 2, Y - 2, tz, X0 + 2, Y, tz + 4, rock);
    b.fill(X0 - 2, Y + 1, tz, X0 + 2, Y + 9, tz + 4, aged);
    for (let x = X0 - 2; x <= X0 + 2; x++) for (let z = tz; z <= tz + 4; z++) if ((x === X0 - 2 || x === X0 + 2 || z === tz || z === tz + 4) && (x + z) % 2 === 0) b.set(x, Y + 10, z, "stone_bricks");
    b.torch(X0, Y + 10, tz + 2);
    for (const y of [Y + 6, Y + 7, Y + 8]) b.set(X0 - 3, y, tz + 2, "red_wool"); // a banner on each turret
    b.set(X0 - 3, Y + 5, tz + 2, "yellow_wool");
  }
  b.fill(X0 - 2, Y + 6, gz[0], X0 + 2, Y + 7, gz[2], aged); // the arch joining the turrets
  for (const z of gz) b.set(X0 - 2, Y + 8, z, z === gz[1] ? "air" : "stone_bricks");

  // South postern, toward the old home.
  const px = o.x + 38;
  b.fill(px, Y + 1, Z1 - 2, px + 1, Y + 3, Z1, "air");
  b.fill(px, Y, Z1 - 2, px + 1, Y, Z1, "stone_bricks");

  // Stairs up to the wall walk, beside the gate.
  for (let k = 1; k <= 5; k++) b.fill(X0 + 3, Y + 1, gz[2] + 1 + k, X0 + 3, Y + k, gz[2] + 1 + k, "stone_bricks");
  b.fill(X0 + 3, Y + 1, gz[2] + 7, X0 + 3, Y + 5, gz[2] + 8, "stone_bricks"); // landing

  // The courtyard road from the gate to the keep, and lights set into the ground.
  b.fill(X0 + 3, Y, gz[0], o.x + 32, Y, gz[2], "stone_bricks");
  for (let x = X0 + 4; x <= X1 - 4; x++) for (let z = Z0 + 4; z <= Z1 - 4; z++) if ((x - X0) % 5 === 0 && (z - Z0) % 5 === 0) b.set(x, Y, z, "sea_lantern");
  await b.breathe();

  await keep(b, o, summary);
  await outbuildings(b, o, summary);
  summary.castle = { gate: { x: X0 - 3, y: Y + 1, z: gz[1] }, postern: { x: px, y: Y + 1, z: Z1 + 1 }, centre: { x: cx, y: Y + 1, z: cz }, bounds: { x0: X0, x1: X1, z0: Z0, z1: Z1 } };
}

async function keep(b, o, summary) {
  const Y = o.y;
  const x0 = o.x + 33;
  const x1 = o.x + 47;
  const z0 = o.z - 30;
  const z1 = o.z - 16;
  const midZ = o.z - 23;

  b.fill(x0, Y, z0, x1, Y, z1, "spruce_planks"); // hall floor
  b.fill(x0, Y + 1, z0, x1, Y + 16, z1, "air");
  b.ring(x0, Y + 1, z0, x1, Y + 11, z1, aged);
  b.fill(x0 + 1, Y + 6, z0 + 1, x1 - 1, Y + 6, z1 - 1, "spruce_planks"); // upper floor
  b.fill(x0 + 1, Y + 11, z0 + 1, x1 - 1, Y + 11, z1 - 1, "stone_bricks"); // roof
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if ((x === x0 || x === x1 || z === z0 || z === z1) && (x + z) % 2 === 0) b.set(x, Y + 12, z, "stone_bricks");
  await b.breathe();

  // Windows on both floors.
  for (let i = 2; i <= 12; i += 2) {
    for (const [wx, wz] of [[x0 + i, z0], [x0 + i, z1], [x0, z0 + i], [x1, z0 + i]]) {
      for (const y of [Y + 3, Y + 4, Y + 8, Y + 9]) b.set(wx, y, wz, "glass");
    }
  }
  // The great door, facing the gate.
  b.fill(x0, Y + 1, midZ - 1, x0, Y + 3, midZ + 1, "air");
  b.fill(x0 - 1, Y, midZ - 1, x0 - 1, Y, midZ + 1, "stone_bricks");
  for (const z of [midZ - 2, midZ + 2]) {
    b.fill(x0 - 1, Y + 1, z, x0 - 1, Y + 4, z, "dark_oak_log");
    b.set(x0 - 1, Y + 5, z, "sea_lantern");
  }

  // Corner turrets on the roof.
  for (const [tx, tz] of [[x0, z0], [x1 - 2, z0], [x0, z1 - 2], [x1 - 2, z1 - 2]]) {
    b.fill(tx, Y + 12, tz, tx + 2, Y + 15, tz + 2, aged);
    b.fill(tx, Y + 16, tz, tx + 2, Y + 16, tz + 2, "dark_oak_planks");
    b.set(tx + 1, Y + 17, tz + 1, "dark_oak_planks");
    b.set(tx + 1, Y + 18, tz + 1, "sea_lantern");
  }
  // A flag over the keep.
  const fx = (x0 + x1) >> 1;
  for (let y = Y + 12; y <= Y + 18; y++) b.set(fx, y, midZ, "spruce_fence");
  b.fill(fx + 1, Y + 17, midZ, fx + 3, Y + 18, midZ, "red_wool");
  b.set(fx + 2, Y + 17, midZ, "yellow_wool");

  // Great hall: carpet up the middle, a throne on a dais, pillars, tables, light in the ceiling.
  for (let x = x0 + 1; x <= x1 - 4; x++) b.set(x, Y + 1, midZ, "red_carpet");
  b.fill(x1 - 3, Y + 1, midZ - 2, x1 - 1, Y + 1, midZ + 2, "smooth_stone");
  b.set(x1 - 2, Y + 2, midZ, "red_wool");
  b.fill(x1 - 1, Y + 2, midZ, x1 - 1, Y + 3, midZ, "gold_block");
  b.set(x1 - 2, Y + 2, midZ - 1, "dark_oak_planks");
  b.set(x1 - 2, Y + 2, midZ + 1, "dark_oak_planks");
  for (const [px, pz] of [[x0 + 4, midZ - 3], [x0 + 4, midZ + 3], [x0 + 8, midZ - 3], [x0 + 8, midZ + 3]]) b.fill(px, Y + 1, pz, px, Y + 5, pz, "dark_oak_log");
  for (const z of [midZ - 5, midZ + 5]) b.fill(x0 + 3, Y + 1, z, x0 + 7, Y + 1, z, "spruce_planks"); // long tables, clear of the chamber door
  for (let x = x0 + 2; x <= x1 - 2; x += 4) for (let z = z0 + 2; z <= z1 - 2; z += 4) b.set(x, Y + 6, z, "sea_lantern");
  for (let x = x0 + 3; x <= x1 - 6; x += 3) b.fill(x, Y + 3, z0 + 1, x, Y + 4, z0 + 1, hash(x, 1, z0) % 2 ? "red_wool" : "blue_wool"); // hangings on the north wall (the stairs run along the south one)

  // The lord's chamber in the north-east corner: bed, treasury. Its one doorway is what the shelter routine closes.
  const rx0 = x1 - 5;
  b.fill(rx0, Y + 1, z0 + 1, rx0, Y + 5, z0 + 4, "spruce_planks");
  b.fill(rx0, Y + 1, z0 + 4, x1 - 1, Y + 5, z0 + 4, "spruce_planks");
  const door = [{ x: rx0, y: Y + 1, z: z0 + 2 }, { x: rx0, y: Y + 2, z: z0 + 2 }];
  for (const d of door) b.set(d.x, d.y, d.z, "air");
  b.set(x1 - 3, Y, z0 + 2, "sea_lantern");
  // The bed is placed by the AI's own player afterwards: standing at `bedFrom` and facing east, foot at `bed`, head beyond it.
  summary.chamber = { inside: { x: rx0 + 2, y: Y + 1, z: z0 + 2 }, door, bed: { x: rx0 + 2, y: Y + 1, z: z0 + 1 }, bedFrom: { x: rx0 + 1, y: Y + 1, z: z0 + 1 }, chest: { x: x1 - 1, y: Y + 1, z: z0 + 3 }, corner: { x: rx0, y: Y, z: z0 } };
  fillChest(b.dim, summary.chamber.chest, [["diamond", 6], ["gold_ingot", 12], ["emerald", 9], ["golden_apple", 4], ["ender_pearl", 5]]);
  b.set(x1 - 2, Y + 1, z0 + 3, "barrel");

  // Stairs to the upper floor along the south wall, and from there to the roof along the north wall.
  for (let k = 1; k <= 6; k++) b.fill(x0 + k, Y + 1, z1 - 1, x0 + k, Y + k, z1 - 1, "stone_bricks");
  for (let x = x0 + 1; x <= x0 + 5; x++) b.set(x, Y + 6, z1 - 1, "air");
  for (let k = 1; k <= 5; k++) b.fill(x0 + k, Y + 7, z0 + 1, x0 + k, Y + 6 + k, z0 + 1, "stone_bricks");
  for (let x = x0 + 1; x <= x0 + 4; x++) b.set(x, Y + 11, z0 + 1, "air");

  // Upper floor: a library and a map room.
  for (let x = x0 + 7; x <= x1 - 2; x++) if (x % 2) b.fill(x, Y + 7, z0 + 1, x, Y + 9, z0 + 1, "bookshelf");
  for (let z = z0 + 3; z <= z1 - 3; z += 2) b.fill(x1 - 1, Y + 7, z, x1 - 1, Y + 9, z, "bookshelf");
  b.set(x1 - 4, Y + 7, midZ, "enchanting_table");
  b.set(x1 - 4, Y + 7, midZ + 3, "lectern");
  b.fill(x0 + 6, Y + 7, midZ + 2, x0 + 8, Y + 7, midZ + 4, "spruce_planks"); // the map table
  b.set(x0 + 7, Y + 8, midZ + 3, "green_carpet");
  for (let x = x0 + 3; x <= x1 - 3; x += 4) for (let z = z0 + 3; z <= z1 - 3; z += 4) b.set(x, Y + 11, z, "sea_lantern");
  for (const [tx, tz] of [[x0 + 3, z0 + 3], [x1 - 3, z1 - 3], [x1 - 3, z0 + 3], [x0 + 3, z1 - 3]]) b.torch(tx, Y + 12, tz);
  await b.breathe();
  summary.keep = { door: { x: x0 - 2, y: Y + 1, z: midZ }, hall: { x: x0 + 3, y: Y + 1, z: midZ }, roof: { x: fx - 2, y: Y + 12, z: midZ + 2 }, bounds: { x0, x1, z0, z1 } };
}

const SPAWNER_HALL = [["skeleton", 4], ["zombie", 3], ["spider", 4], ["creeper", 3], ["cow", 4], ["chicken", 4], ["iron_golem", 2]];

async function outbuildings(b, o, summary) {
  const Y = o.y;

  // Storehouse against the north wall: timber frame, open front, rows of chests.
  {
    const x0 = o.x + 27;
    const x1 = o.x + 37;
    const z0 = o.z - 38;
    const z1 = o.z - 33;
    b.fill(x0, Y, z0, x1, Y, z1, "spruce_planks");
    b.fill(x0, Y + 1, z0, x1, Y + 4, z1, "air");
    b.ring(x0, Y + 1, z0, x1, Y + 4, z1, "spruce_planks");
    for (const [cx, cz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) b.fill(cx, Y + 1, cz, cx, Y + 4, cz, "spruce_log");
    b.fill(x0 + 2, Y + 1, z1, x0 + 3, Y + 2, z1, "air");
    b.fill(x1 - 3, Y + 1, z1, x1 - 2, Y + 2, z1, "air");
    for (let x = x0 + 2; x <= x1 - 2; x += 3) b.set(x, Y + 3, z1, "glass");
    b.fill(x0 - 1, Y + 5, z0 - 1, x1 + 1, Y + 5, z1 + 1, "spruce_slab");
    steppedRoof(b, x0, z0, x1, z1, Y + 5, "dark_oak_planks");
    b.set((x0 + x1) >> 1, Y + 4, (z0 + z1) >> 1, "sea_lantern");
    const stock = [
      [["bread", 64], ["cooked_chicken", 64], ["cooked_beef", 48], ["baked_potato", 64], ["carrot", 64], ["melon_slice", 64], ["apple", 24], ["golden_apple", 6]],
      [["wheat_seeds", 64], ["beetroot_seeds", 32], ["melon_seeds", 24], ["pumpkin_seeds", 24], ["potato", 48], ["bone_meal", 64], ["oak_sapling", 16], ["birch_sapling", 8], ["spruce_sapling", 8], ["cherry_sapling", 4]],
      [["cobblestone", 64], ["cobblestone", 64], ["cobblestone", 64], ["stone", 64], ["stone_bricks", 64], ["stone_bricks", 64], ["glass", 48], ["sand", 32], ["dirt", 64], ["torch", 64]],
      [["oak_log", 64], ["spruce_log", 48], ["birch_log", 32], ["oak_planks", 64], ["spruce_planks", 64], ["stick", 64], ["charcoal", 48], ["coal", 64]],
      [["iron_ingot", 64], ["iron_ingot", 40], ["gold_ingot", 18], ["copper_ingot", 48], ["redstone", 64], ["lapis_lazuli", 40], ["diamond", 9], ["obsidian", 12]],
      [["bone", 64], ["arrow", 64], ["arrow", 64], ["string", 64], ["gunpowder", 48], ["rotten_flesh", 64], ["spider_eye", 20], ["leather", 40], ["feather", 64], ["ender_pearl", 7]],
    ];
    const chests = [];
    stock.forEach((items, i) => {
      // Every other cell, so each stays a single chest with its own contents.
      const pos = i < 5 ? { x: x0 + 1 + i * 2, y: Y + 1, z: z0 + 1 } : { x: x0 + 1, y: Y + 1, z: z0 + 3 };
      fillChest(b.dim, pos, items);
      chests.push(pos);
    });
    for (const [hx, hz] of [[x1 - 1, z1 - 1], [x1 - 1, z1 - 3]]) b.fill(hx, Y + 1, hz, hx, Y + 2, hz, "hay_block");
    b.set(x0 + 1, Y + 1, z1 - 1, "barrel");
    summary.storehouse = { door: { x: x0 + 2, y: Y + 1, z: z1 + 1 }, chests, names: ["food", "seeds", "stone", "wood", "metal", "loot"] };
  }
  await b.breathe();

  // Spawner hall: stone, barred windows, the machines in two rows.
  {
    const x0 = o.x + 41;
    const x1 = o.x + 51;
    const z0 = o.z - 38;
    const z1 = o.z - 33;
    b.fill(x0, Y, z0, x1, Y, z1, "smooth_stone");
    b.fill(x0, Y + 1, z0, x1, Y + 4, z1, "air");
    b.ring(x0, Y + 1, z0, x1, Y + 4, z1, aged);
    b.fill(x0 + 5, Y + 1, z1, x0 + 5, Y + 2, z1, "air");
    for (let x = x0 + 2; x <= x1 - 2; x += 2) if (x !== x0 + 5 && x !== x0 + 4 && x !== x0 + 6) b.set(x, Y + 3, z1, "iron_bars");
    b.fill(x0, Y + 5, z0, x1, Y + 5, z1, "stone_bricks");
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if ((x === x0 || x === x1 || z === z0 || z === z1) && (x + z) % 2 === 0) b.set(x, Y + 6, z, "stone_bricks");
    for (const lx of [x0 + 3, x1 - 3]) b.set(lx, Y + 5, z0 + 3, "sea_lantern");
    summary.spawnerHall = { door: { x: x0 + 5, y: Y + 1, z: z1 + 1 }, spawners: [] };
    SPAWNER_HALL.forEach(([kind, n], i) => {
      const pos = { x: x0 + 1 + Math.floor(i * 1.3), y: Y + 1, z: z0 + 1 };
      b.set(pos.x, pos.y, pos.z, "mob_spawner");
      summary.spawnerHall.spawners.push({ kind, n, pos });
    });
  }
  await b.breathe();

  // Smithy against the south wall, with the castle's own cobblestone generator beside it.
  {
    const x0 = o.x + 28;
    const x1 = o.x + 35;
    const z0 = o.z - 11;
    const z1 = o.z - 7;
    b.fill(x0, Y, z0, x1, Y, z1, "stone_bricks");
    for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) b.fill(px, Y + 1, pz, px, Y + 3, pz, "spruce_log");
    b.fill(x0 - 1, Y + 4, z0 - 1, x1 + 1, Y + 4, z1 + 1, "spruce_slab");
    b.fill(x0, Y + 4, z0, x1, Y + 4, z1, "dark_oak_planks");
    b.set((x0 + x1) >> 1, Y + 4, (z0 + z1) >> 1, "sea_lantern");
    const row = ["furnace", "furnace", "blast_furnace", "smoker", "crafting_table", "anvil"];
    row.forEach((type, i) => b.set(x0 + 1 + i, Y + 1, z1, type));
    b.set(x0 + 1, Y + 1, z0 + 1, "cauldron");
    fillChest(b.dim, { x: x1 - 1, y: Y + 1, z: z0 + 1 }, [["iron_pickaxe", 1], ["iron_pickaxe", 1], ["diamond_pickaxe", 1], ["iron_sword", 1], ["iron_axe", 1], ["bow", 1], ["shield", 1], ["arrow", 64], ["iron_helmet", 1], ["iron_chestplate", 1], ["iron_leggings", 1], ["iron_boots", 1], ["flint_and_steel", 1], ["bucket", 2], ["water_bucket", 1]]);
    summary.smithy = { at: { x: x0 + 3, y: Y + 1, z: z0 + 1 }, armory: { x: x1 - 1, y: Y + 1, z: z0 + 1 } };
    // An auto-smelter on the smithy's east side: ore in the top chest, fuel in the side chest, ingots out of the bottom one.
    const smelter = machinePlan("auto_smelter", { x: x1 + 2, y: Y, z: z0 + 2 });
    const placed = await placeMachine(b.dim, "auto_smelter", smelter, sleep);
    b.failed.push(...placed.failed);
    try {
      b.dim.getBlock(smelter.chests.fuel).getComponent("minecraft:inventory").container.addItem(new ItemStack("minecraft:coal", 32));
    } catch {
      // it can be fuelled later
    }
    summary.machines = { ...(summary.machines ?? {}), "castle smelter": { kind: "auto_smelter", origin: { x: x1 + 2, y: Y, z: z0 + 2 }, chests: smelter.chests, by: "estate" } };

    // The generator: water, the hole it drops into, the cell where stone forms, lava; a notch to stand in.
    const gz = o.z - 15;
    const g = { water: { x: x0 + 1, y: Y, z: gz }, hole: { x: x0 + 2, y: Y, z: gz }, cobble: { x: x0 + 3, y: Y, z: gz }, lava: { x: x0 + 4, y: Y, z: gz }, stand: { x: x0 + 3, y: Y, z: gz + 1 } };
    b.fill(x0, Y - 2, gz - 1, x0 + 5, Y, gz + 2, "stone_bricks");
    for (const p of [g.water, g.hole, g.cobble, g.lava, g.stand]) b.set(p.x, p.y, p.z, "air");
    b.set(g.hole.x, g.hole.y - 1, g.hole.z, "air");
    b.set(g.stand.x, g.stand.y + 1, g.stand.z, "air");
    b.dim.runCommand(`setblock ${g.water.x} ${g.water.y} ${g.water.z} flowing_water`);
    await sleep(40);
    b.dim.runCommand(`setblock ${g.lava.x} ${g.lava.y} ${g.lava.z} flowing_lava`);
    for (const p of [g.water, g.hole, g.cobble, g.lava]) b.set(p.x, p.y + 1, p.z, "stone_bricks"); // the lid
    summary.generator = g;
  }

  // The well.
  {
    const wx = o.x + 28;
    const wz = o.z - 29;
    b.ring(wx - 1, Y + 1, wz - 1, wx + 1, Y + 1, wz + 1, "cobblestone");
    b.set(wx, Y, wz, "water");
    b.set(wx, Y - 1, wz, "water");
    for (const [px, pz] of [[wx - 1, wz - 1], [wx + 1, wz + 1]]) b.fill(px, Y + 2, pz, px, Y + 3, pz, "spruce_fence");
    b.fill(wx - 1, Y + 4, wz - 1, wx + 1, Y + 4, wz + 1, "spruce_slab");
  }

  // The garden in the south-east: grass, a pond, cherry trees, flowers.
  {
    const x0 = o.x + 42;
    const x1 = o.x + 50;
    const z0 = o.z - 14;
    const z1 = o.z - 7;
    b.fill(x0, Y, z0, x1, Y, z1, "grass_block");
    b.fill(x0 + 3, Y, z0 + 3, x0 + 5, Y, z0 + 4, "water");
    buildTree(b.dim, { x: x0 + 1, y: Y + 1, z: z0 + 1 }, "cherry");
    buildTree(b.dim, { x: x1 - 1, y: Y + 1, z: z0 + 1 }, "cherry");
    buildTree(b.dim, { x: x1 - 2, y: Y + 1, z: z1 - 1 }, "birch");
    const flowers = ["poppy", "dandelion", "cornflower", "azure_bluet", "oxeye_daisy", "allium"];
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (hash(x, 9, z) % 7 === 0 && b.isAir(x, Y + 1, z) && b.get(x, Y, z)?.typeId === "minecraft:grass_block") b.set(x, Y + 1, z, flowers[hash(x, 5, z) % flowers.length]);
    b.set(x0 + 2, Y, z1, "sea_lantern");
    b.set(x1 - 4, Y, z1 - 3, "sea_lantern");
    summary.garden = { at: { x: x0 + 5, y: Y + 1, z: z1 } };
  }

  // A training yard by the gate: straw targets.
  for (const [tx, tz] of [[o.x + 25, o.z - 12], [o.x + 26, o.z - 15]]) {
    b.fill(tx, Y + 1, tz, tx, Y + 2, tz, "hay_block");
    b.set(tx, Y + 3, tz, "carved_pumpkin");
  }
  await b.breathe();
}

// ---------- roads and bridges ----------

let keepClear = []; // generator cells: paving never comes within two blocks of them

function deck(b, x, y, z, light) {
  const here = b.get(x, y, z);
  if (!here) return;
  if (keepClear.some((p) => p.x === x && p.z === z)) return;
  if (here.isAir || here.typeId === "minecraft:cobblestone") b.set(x, y, z, light ? "sea_lantern" : aged(x, y, z));
}

async function roads(b, o, island, summary) {
  const Y = o.y;
  keepClear = [island.generator, island.oldGenerator].filter(Boolean).flatMap((g) => [g.water, g.hole, g.cobble, g.lava, g.stand].filter(Boolean));
  // From the Trading Post to the castle gate.
  for (let x = o.x + 6; x <= o.x + C.x0 - 2; x++) for (const z of GATE_Z) deck(b, x, Y, o.z + z, z === GATE_Z[1] && x % 6 === 0); // right up to the castle's rock, no gap
  // From the postern down to the old home's east bridge.
  for (let z = o.z + C.z1 + 1; z <= o.z + 2; z++) for (const x of [o.x + 38, o.x + 39]) deck(b, x, Y, z, false);
  // From the old home to that road, if nothing joins them yet.
  for (let x = o.x + 6; x <= o.x + 39; x++) for (const z of [o.z + 1, o.z + 2]) if (b.isAir(x, Y, z)) b.set(x, Y, z, aged(x, Y, z));

  // Every bridge: three wide, in stone brick, with lights set into the middle.
  const home = { x: o.x + 2, z: o.z + 2 };
  island.bridges = island.bridges ?? {};
  let count = 0;
  for (const def of PLACE_DEFS) {
    const place = island.places?.[def.id];
    if (!place || def.id === "market") continue;
    let line = island.bridges[def.id];
    if (!line) {
      const reach = Math.max(0, place.half - 1);
      const to = { x: Math.max(place.x - reach, Math.min(place.x + reach, home.x)), y: place.y, z: Math.max(place.z - reach, Math.min(place.z + reach, home.z)) };
      line = { from: home, to, y: place.y, width: 1 };
      island.bridges[def.id] = line;
    }
    const cells = lineCells(line.from, line.to, line.y, 1);
    await withArea(b.dim, Math.round((line.from.x + line.to.x) / 2), Math.round((line.from.z + line.to.z) / 2), "skyai_road", async () => {
      cells.forEach((c, i) => {
        const prev = cells[i - 1] ?? line.from;
        const alongX = c.x !== prev.x;
        for (const off of [-1, 0, 1]) deck(b, alongX ? c.x : c.x + off, line.y, alongX ? c.z + off : c.z, off === 0 && i % 7 === 3);
      });
      await b.breathe();
    });
    count++;
  }
  summary.bridges = count;
}

// ---------- the farm fields ----------

const CROP_BANDS = [["wheat", 4], ["carrots", 3], ["potatoes", 3], ["beetroot", 2], ["wheat", 3]];

async function fields(b, o, island, summary) {
  const p = island.places?.fields;
  if (!p) return;
  const Y = p.y;
  const x0 = p.x - 10;
  const x1 = p.x + 9;
  const z0 = p.z - 10;
  const z1 = p.z + 9;
  // Clear what stands on the field and relay the top layer.
  b.fill(x0, Y + 1, z0, x1, Y + 8, z1, "air");
  b.fill(x0, Y, z0, x1, Y, z1, "grass_block");
  await b.breathe();
  // Two irrigation channels run the length of the field; every row of soil is within four blocks of one.
  const channels = [z0 + 5, z0 + 14];
  for (const cz of channels) b.fill(x0 + 1, Y, cz, x1 - 1, Y, cz, "water");
  // A cart track down the middle and a border left as grass to walk and forage on.
  const track = [p.x - 1, p.x];
  let planted = 0;
  for (let z = z0 + 1; z <= z1 - 1; z++) {
    if (channels.includes(z)) continue;
    const band = CROP_BANDS[Math.floor(((z - z0 - 1) / 18) * CROP_BANDS.length) % CROP_BANDS.length][0];
    for (let x = x0 + 1; x <= x1 - 1; x++) {
      if (track.includes(x)) {
        b.set(x, Y, z, "grass_path");
        continue;
      }
      // Melons and pumpkins get a strip by the east edge, with room beside each stem for the fruit.
      if (x >= x1 - 3) {
        if ((z - z0) % 2 === 0 && x === x1 - 2) {
          b.set(x, Y, z, "farmland", { moisturized_amount: 7 });
          const kind = z < p.z ? "melon_stem" : "pumpkin_stem";
          b.set(x, Y + 1, z, kind, { growth: 7 });
          registerCrop({ x, y: Y + 1, z });
          if (hash(x, 2, z) % 3 === 0) b.set(x + 1, Y + 1, z, kind === "melon_stem" ? "melon_block" : "pumpkin");
        }
        continue;
      }
      b.set(x, Y, z, "farmland", { moisturized_amount: 7 });
      const growth = [7, 7, 6, 5, 4, 7, 3, 2][hash(x, 4, z) % 8];
      b.set(x, Y + 1, z, band, { growth });
      registerCrop({ x, y: Y + 1, z });
      planted++;
    }
    await b.breathe();
  }
  // Sugar cane along the west end of each channel.
  for (const cz of channels) for (const dz of [-1, 1]) for (let x = x0 + 1; x <= x0 + 4; x++) {
    b.set(x, Y, cz + dz, "grass_block");
    b.set(x, Y + 1, cz + dz, "air");
    for (let h = 1; h <= 1 + (hash(x, 6, cz + dz) % 3); h++) b.set(x, Y + h, cz + dz, "reeds");
  }
  // Lights at the corners and along the track.
  for (const [lx, lz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
    b.set(lx, Y + 1, lz, "cobblestone_wall");
    b.torch(lx, Y + 2, lz);
  }
  for (let z = z0 + 2; z <= z1 - 2; z += 5) b.set(track[0], Y, z, "sea_lantern");
  b.set(p.x + 2, Y, p.z, "grass_block");
  fillChest(b.dim, { x: p.x + 2, y: Y + 1, z: p.z }, [["iron_hoe", 1], ["bone_meal", 64], ["wheat_seeds", 32], ["water_bucket", 1]]);
  summary.fields = { water: { x: p.x - 5, y: Y, z: channels[0] }, chest: { x: p.x + 2, y: Y + 1, z: p.z }, planted, bounds: { x0, x1, z0, z1 } };
}

// ---------- the pasture, barn and windmill ----------

const HERD = [
  ["cow", ["Bessie", "Clover", "Marigold", "Hazel", "Juniper", "Maple"]],
  ["sheep", ["Wooly", "Dandelion", "Cloud", "Pepper", "Biscuit", "Nimbus"]],
  ["pig", ["Truffle", "Hamlet", "Acorn", "Peaches"]],
  ["chicken", ["Henrietta", "Nugget", "Pip", "Feather", "Dot", "Sunny", "Peck", "Cluck"]],
];

async function pasture(b, o, island, summary) {
  const f = island.places?.fields;
  if (!f) return;
  const Y = f.y;
  const x0 = f.x - 12;
  const x1 = f.x + 11;
  const z0 = f.z + 13;
  const z1 = f.z + 29;
  // Its own island of grass, joined to the fields by a strip of land.
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      const edge = Math.max(Math.abs(x - (x0 + x1) / 2) / ((x1 - x0) / 2), Math.abs(z - (z0 + z1) / 2) / ((z1 - z0) / 2));
      const depth = 2 + Math.round(4 * Math.max(0, 1 - edge)) + (hash(x, 8, z) % 2);
      for (let d = 0; d < depth; d++) b.set(x, Y - d, z, d === 0 ? "grass_block" : "dirt");
    }
    await b.breathe();
  }
  b.fill(f.x - 2, Y - 1, f.z + 10, f.x + 1, Y - 1, z0 - 1, "dirt");
  b.fill(f.x - 2, Y, f.z + 10, f.x + 1, Y, z0 - 1, "grass_path");

  // Four pens around a central lane.
  const lane = [f.x - 1, f.x];
  const pens = [
    { kind: "cow", x0: x0 + 1, x1: lane[0] - 2, z0: z0 + 2, z1: z0 + 8 },
    { kind: "sheep", x0: lane[1] + 2, x1: x1 - 1, z0: z0 + 2, z1: z0 + 8 },
    { kind: "pig", x0: x0 + 1, x1: lane[0] - 2, z0: z0 + 10, z1: z1 - 1 },
    { kind: "chicken", x0: lane[1] + 2, x1: x1 - 1, z0: z0 + 10, z1: z1 - 1 },
  ];
  for (let z = z0; z <= z1; z++) for (const x of lane) b.set(x, Y, z, "grass_path");
  summary.pasture = { at: { x: lane[0], y: Y + 1, z: z0 + 1 }, animals: [] };
  for (const pen of pens) {
    b.ring(pen.x0, Y + 1, pen.z0, pen.x1, Y + 1, pen.z1, "oak_fence");
    // Corner posts two high: an animal can hop onto anything one block high and from there over the fence.
    for (const [cx, cz] of [[pen.x0, pen.z0], [pen.x1, pen.z0], [pen.x0, pen.z1], [pen.x1, pen.z1]]) {
      b.fill(cx, Y + 1, cz, cx, Y + 2, cz, "oak_log");
      b.torch(cx, Y + 3, cz);
    }
    // A trough, and hay in the middle of the pen, well away from the fence for the same reason.
    b.set((pen.x0 + pen.x1) >> 1, Y + 1, (pen.z0 + pen.z1) >> 1, "hay_block");
    b.set(pen.x1 - 2, Y, pen.z1 - 2, "water");
    if (pen.kind === "chicken") {
      // The coop, two blocks in from the fence.
      b.fill(pen.x0 + 2, Y + 1, pen.z0 + 2, pen.x0 + 4, Y + 2, pen.z0 + 3, "oak_planks");
      b.set(pen.x0 + 3, Y + 1, pen.z0 + 3, "air");
      b.fill(pen.x0 + 2, Y + 3, pen.z0 + 2, pen.x0 + 4, Y + 3, pen.z0 + 3, "spruce_slab");
    }
    // The animals themselves are brought in afterwards, with a player standing there (see spawnHerd):
    // creatures put into an area that unloads the same moment do not last.
    const names = HERD.find(([k]) => k === pen.kind)[1];
    names.forEach((name, i) => {
      summary.pasture.herd = summary.pasture.herd ?? [];
      summary.pasture.herd.push({ kind: pen.kind, name, at: { x: pen.x0 + 2 + (i % Math.max(1, pen.x1 - pen.x0 - 3)) + 0.5, y: Y + 1, z: pen.z0 + 3 + (i % Math.max(1, pen.z1 - pen.z0 - 4)) + 0.5 } });
      summary.pasture.animals.push(`${name} the ${pen.kind}`);
    });
  }
  buildTree(b.dim, { x: x0 + 2, y: Y + 1, z: z0 }, "oak");
  buildTree(b.dim, { x: x1 - 2, y: Y + 1, z: z1 }, "birch");

  // The barn on the field's north-east corner, and the windmill on its south-west.
  {
    const bx0 = f.x + 12;
    const bx1 = f.x + 19;
    const bz0 = f.z - 10;
    const bz1 = f.z - 2;
    for (let x = bx0 - 1; x <= bx1 + 1; x++) for (let z = bz0 - 1; z <= bz1 + 1; z++) for (let d = 0; d < 3; d++) b.set(x, Y - d, z, d === 0 ? "grass_block" : "dirt");
    b.fill(f.x + 10, Y, f.z - 7, bx0 - 1, Y, f.z - 6, "grass_path");
    b.fill(bx0, Y, bz0, bx1, Y, bz1, "spruce_planks");
    b.ring(bx0, Y + 1, bz0, bx1, Y + 5, bz1, (x, y) => (y === Y + 3 ? "white_wool" : "red_wool")); // a red barn with a white band
    for (const [cx, cz] of [[bx0, bz0], [bx1, bz0], [bx0, bz1], [bx1, bz1]]) b.fill(cx, Y + 1, cz, cx, Y + 5, cz, "spruce_log");
    b.fill(bx0, Y + 1, f.z - 7, bx0, Y + 3, f.z - 6, "air"); // the big door, facing the fields
    b.fill(bx0 - 1, Y + 6, bz0 - 1, bx1 + 1, Y + 6, bz1 + 1, "spruce_slab");
    steppedRoof(b, bx0, bz0, bx1, bz1, Y + 6, "dark_oak_planks");
    b.fill(bx1 - 2, Y + 1, bz0 + 1, bx1 - 1, Y + 3, bz0 + 3, "hay_block");
    b.fill(bx1 - 2, Y + 1, bz1 - 2, bx1 - 1, Y + 2, bz1 - 1, "hay_block");
    b.set(bx0 + 3, Y + 5, f.z - 6, "sea_lantern");
    fillChest(b.dim, { x: bx0 + 1, y: Y + 1, z: bz0 + 1 }, [["wheat", 64], ["wheat", 64], ["carrot", 64], ["potato", 64], ["beetroot", 48], ["melon_slice", 64], ["pumpkin", 32], ["sugar_cane", 48], ["egg", 16], ["leather", 12], ["white_wool", 24]]);
    b.set(bx0 + 1, Y + 1, bz1 - 1, "composter");
    summary.barn = { door: { x: bx0 - 1, y: Y + 1, z: f.z - 6 }, chest: { x: bx0 + 1, y: Y + 1, z: bz0 + 1 } };
  }
  {
    const wx = f.x - 14;
    const wz = f.z + 4;
    for (let x = wx - 3; x <= wx + 3; x++) for (let z = wz - 3; z <= wz + 3; z++) for (let d = 0; d < 3; d++) b.add(x, Y - d, z, d === 0 ? "grass_block" : "dirt");
    for (let y = 1; y <= 9; y++) {
      const r = y <= 3 ? 2 : 1;
      b.ring(wx - r, Y + y, wz - r, wx + r, Y + y, wz + r, y <= 3 ? "cobblestone" : "white_wool");
    }
    b.fill(wx + 2, Y + 1, wz, wx + 2, Y + 2, wz, "air"); // the door, facing the fields
    steppedRoof(b, wx - 2, wz - 2, wx + 2, wz + 2, Y + 10, "dark_oak_planks");
    // Sails: four arms of fence and wool on the east face.
    const hub = { x: wx - 2, y: Y + 7, z: wz };
    b.set(hub.x, hub.y, hub.z, "spruce_log");
    for (let i = 1; i <= 4; i++) {
      b.set(hub.x, hub.y + i, hub.z, "spruce_fence");
      b.set(hub.x, hub.y - i, hub.z, "spruce_fence");
      b.set(hub.x, hub.y, hub.z + i, "spruce_fence");
      b.set(hub.x, hub.y, hub.z - i, "spruce_fence");
      if (i > 1) {
        b.set(hub.x, hub.y + i, hub.z + 1, "white_wool");
        b.set(hub.x, hub.y - i, hub.z - 1, "white_wool");
        b.set(hub.x, hub.y + 1, hub.z - i, "white_wool");
        b.set(hub.x, hub.y - 1, hub.z + i, "white_wool");
      }
    }
    summary.windmill = { at: { x: wx + 3, y: Y + 1, z: wz } };
  }
  await b.breathe();
}

/** Put the herd in its pens. Call with a player nearby so the area stays loaded. Returns how many arrived. */
export function spawnHerd(dim, summary, errors = []) {
  let count = 0;
  for (const animal of summary?.pasture?.herd ?? []) {
    try {
      const entity = dim.spawnEntity("minecraft:" + animal.kind, animal.at);
      entity.nameTag = animal.name;
      count++;
    } catch (e) {
      if (errors.length < 5) errors.push(`${animal.kind}: ${e}`);
    }
  }
  return count;
}

// ---------- the machine yard: two redstone farms as working examples ----------

async function machineYard(b, o, island, summary) {
  const f = island.places?.fields;
  if (!f) return;
  const Y = f.y;
  const x0 = f.x + 11;
  const x1 = f.x + 22;
  const z0 = f.z - 1;
  const z1 = f.z + 12;
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      for (let d = 0; d < 3; d++) b.set(x, Y - d, z, d === 0 ? (hash(x, 1, z) % 4 ? "stone_bricks" : "cobblestone") : "stone");
    }
    await b.breathe();
  }
  b.fill(x0, Y + 1, z0, x1, Y + 7, z1, "air");
  b.fill(f.x + 10, Y, f.z + 2, x0 - 1, Y, f.z + 3, "grass_path"); // a path from the fields
  for (const [lx, lz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) b.set(lx, Y, lz, "sea_lantern");
  summary.machines = summary.machines ?? {};
  const build = async (name, kind, origin) => {
    const plan = machinePlan(kind, origin, 6);
    const placed = await placeMachine(b.dim, kind, plan, sleep);
    b.failed.push(...placed.failed);
    summary.machines[name] = { kind, origin, length: plan.L, chest: plan.chest, by: "estate" };
  };
  await build("cane works", "cane_farm", { x: x0 + 1, y: Y, z: z0 + 1 });
  await build("bamboo works", "bamboo_farm", { x: x0 + 1, y: Y, z: z0 + 8 });
  summary.machineYard = { at: { x: x0, y: Y + 1, z: f.z + 5 } };
}

// ---------- the records: so the AI's own tools know the place ----------

function record(island, summary) {
  island.oldGenerator = island.oldGenerator ?? island.generator;
  island.generator = summary.generator;
  island.spawn = summary.keep.hall;
  island.chest = summary.chamber.chest;
  island.shelter = { corner: summary.chamber.corner, inside: summary.chamber.inside, door: summary.chamber.door, item: "cobblestone" };
  island.farm = { water: summary.fields?.water ?? island.farm?.water };
  island.estate = summary;
  // The long list of half-finished courtyards gives way to the places that matter now.
  island.oldBuilds = { ...(island.oldBuilds ?? {}), ...(island.builds ?? {}) };
  island.builds = {};
  island.marks = {
    "castle gate": summary.castle.gate,
    "keep great hall": summary.keep.hall,
    "keep roof": summary.keep.roof,
    "storehouse": summary.storehouse.door,
    "spawner hall": summary.spawnerHall.door,
    "smithy": summary.smithy.at,
    "armory chest": summary.smithy.armory,
    "castle garden": summary.garden.at,
    ...(summary.barn ? { barn: summary.barn.door, "barn chest": summary.barn.chest } : {}),
    ...(summary.pasture ? { pasture: summary.pasture.at } : {}),
    ...(summary.windmill ? { windmill: summary.windmill.at } : {}),
    ...(summary.machineYard ? { "machine yard": summary.machineYard.at } : {}),
    ...(island.oldGenerator ? { "old home generator": island.oldGenerator.stand ?? island.oldGenerator.cobble } : {}),
  };
  summary.storehouse.chests.forEach((pos, i) => {
    island.marks[`${summary.storehouse.names[i]} chest`] = pos;
  });
  island.machines = { ...(island.machines ?? {}), ...(summary.machines ?? {}) };
}

function ledger(summary, botName) {
  const a = account("#bot");
  // Two months of counted work.
  const floor = { kills: 437, sold: 1960, harvested: 2480, placed: 14200, cobble: 23800, logs: 640, foraged: 910, smelted: 1120, loot: 31500, torches: 412, contracts: 118, bought: 520, spawners_placed: 39, slept: 57 };
  for (const [name, value] of Object.entries(floor)) a.stats[name] = Math.max(a.stats[name] ?? 0, value);
  a.earned = Math.max(a.earned, 41200);
  a.coins = Math.max(a.coins, 8650);
  for (const id of ESTABLISHED()) if (!a.done.includes(id)) a.done.push(id);
  for (const def of PLACE_DEFS) if (!a.reached.includes(def.id)) a.reached.push(def.id);
  markDirty();
  for (const sp of summary.spawnerHall.spawners) {
    registerSpawner(sp.pos, sp.kind, "#bot", botName);
    if (sp.n > 1) stackSpawner(sp.pos, sp.n - 1);
  }
  saveLedger();
}

/**
 * Build it all. `only` may name one part ("castle", "roads", "fields",
 * "pasture") to rebuild just that. Returns the summary of what stands where.
 */
export async function timeskip(botName, only) {
  const dim = overworld();
  const island = getProp("skyai:island", undefined);
  if (!island) throw new Error("there is no island yet");
  const o = island.origin;
  const b = makeBuilder(dim);
  b.dim = dim;
  const summary = island.estate ?? {};
  const want = (part) => !only || only === part;
  if (want("castle")) await withArea(dim, o.x + 39, o.z - 22, "skyai_castle", () => castle(b, o, summary));
  if (want("fields")) await withArea(dim, island.places.fields.x, island.places.fields.z, "skyai_fields", () => fields(b, o, island, summary));
  if (want("pasture")) await withArea(dim, island.places.fields.x, island.places.fields.z + 16, "skyai_pasture", () => pasture(b, o, island, summary));
  if (want("machines")) await withArea(dim, island.places.fields.x + 16, island.places.fields.z + 5, "skyai_yard", () => machineYard(b, o, island, summary));
  if (want("roads")) await roads(b, o, island, summary);
  if (!only) {
    record(island, summary);
    ledger(summary, botName);
  } else {
    island.estate = summary;
  }
  setProp("skyai:island", island);
  return { summary, placed: b.placed, failed: b.failed };
}
