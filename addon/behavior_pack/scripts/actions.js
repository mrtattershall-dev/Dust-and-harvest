// Everything the AI can do with its player. Routine work (walking, timing,
// collecting, verifying) is done here in plain code; the AI model only decides
// what to do. Every result is built from what actually happened in the world
// (inventory and block checks after the action), not from what was intended.
import { system, world, BlockPermutation, Direction, EquipmentSlot, ItemStack } from "@minecraft/server";
import {
  blockForItem, isLavaId, isLiquidId, isReplaceableId, isSource, isStandableId, isUnbreakable, isWaterId, miningPlan, plantRuleError,
} from "./blocks.js";
import {
  addNews, approach, botCell, container, countItem, countLabel, countWhere, diffText, eyePos, getBot, getBotName, getIsland, giveItem, holdItem,
  holdSlot, inventoryText, inventoryTotals, isBot, listInventory, peekBot, REACH, removeWhere, saveInventory, setBotName, setBusy, takeNews, walkTo,
} from "./bot.js";
import { describeIngredients, fuelValue, getRecipe, matchesIngredient, recipeNames, smeltResult } from "./recipes.js";
import { add, center, dist, fail, posStr, setProp, short, sleep, toPos, ActionError } from "./util.js";
import { describePlayer } from "./watch.js";
import { EXTRA_ACTIONS } from "./build.js";
import { coverGenerator, generatorLeaks, refillHome, repairGenerator } from "./island.js";
import { ROUTINE_ACTIONS } from "./routines.js";
import { spawnHerd, timeskip } from "./timeskip.js";
import { bump, coins, saveLedger } from "./ledger.js";
import { contractsText, evaluateMissions, missionsText, noteReached, progressScore } from "./missions.js";
import { marketNews, sellPrice, takeMail } from "./market.js";
import { spawnerList } from "./spawners.js";
import { grassFind, isWildGrass, registerCrop, seasonText } from "./seasons.js";
import { cropByBlock } from "./farmconfig.js";
import { labelOf } from "./labels.js";
import { PLACE_DEFS, placeAt, placeDef } from "./places.js";

/** Thrown when an action is risky enough that the human must approve it first. */
export class ApprovalNeeded extends Error {}

export function blockAt(bot, pos) {
  let block;
  try {
    block = bot.dimension.getBlock(pos);
  } catch {
    block = undefined;
  }
  if (!block) fail(`${posStr(pos)} is not loaded or outside the world.`);
  return block;
}

export function typeAt(bot, pos) {
  try {
    return bot.dimension.getBlock(pos)?.typeId ?? "minecraft:air";
  } catch {
    return "minecraft:air";
  }
}

function attribute(bot, id) {
  const c = bot.getComponent(id);
  return c ? Math.round(c.currentValue) : undefined;
}

function statusLine(bot) {
  const c = botCell(bot);
  return `You are at ${posStr(c)}, health ${attribute(bot, "minecraft:health") ?? "?"}/20, hunger ${attribute(bot, "minecraft:player.hunger") ?? "?"}/20. Inventory: ${inventoryText(bot)}.`;
}

function positionsFrom(args, max) {
  const list = Array.isArray(args.positions) && args.positions.length > 0 ? args.positions.map(toPos) : [toPos(args)];
  if (list.length > max) fail(`Too many positions at once (max ${max}).`);
  return list;
}

const NEIGHBORS = [
  { d: [0, -1, 0], face: Direction.Up },
  { d: [1, 0, 0], face: Direction.West },
  { d: [-1, 0, 0], face: Direction.East },
  { d: [0, 0, 1], face: Direction.North },
  { d: [0, 0, -1], face: Direction.South },
  { d: [0, 1, 0], face: Direction.Down },
];

const samePos = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z;

// ---------- safety checks that need the human's approval ----------

function touchesLiquid(bot, pos) {
  for (const n of NEIGHBORS) {
    const id = typeAt(bot, add(pos, n.d[0], n.d[1], n.d[2]));
    if (isLiquidId(id)) return isLavaId(id) ? "lava" : "water";
  }
  return undefined;
}

export function saplingsAvailable(bot) {
  if (countWhere(bot, (id) => short(id).endsWith("_sapling")) > 0) return true;
  const c = botCell(bot);
  for (let dx = -10; dx <= 10; dx++) {
    for (let dy = -4; dy <= 6; dy++) {
      for (let dz = -10; dz <= 10; dz++) {
        if (short(typeAt(bot, add(c, dx, dy, dz))).endsWith("_sapling")) return true;
      }
    }
  }
  return false;
}

function checkMineRisk(bot, pos, typeId, approved) {
  if (approved) return;
  const island = getIsland();
  const s = short(typeId);
  const liquid = touchesLiquid(bot, pos);
  if (liquid && !samePos(island?.generator?.cobble, pos)) {
    throw new ApprovalNeeded(`mine the ${s} at ${posStr(pos)}, which is touching ${liquid}. Breaking it could let the ${liquid} escape or ruin the cobblestone generator`);
  }
  if (s.endsWith("_sapling")) {
    throw new ApprovalNeeded(`dig up the planted ${s} at ${posStr(pos)}. Planted saplings are our future wood`);
  }
  if (/_log$/.test(s) && !saplingsAvailable(bot)) {
    throw new ApprovalNeeded(`cut the ${s} at ${posStr(pos)} while we have no sapling to replant. If the leaves drop no sapling, we lose wood forever`);
  }
}

// ---------- trees: the one resource that cannot be allowed to run out ----------

/** Count log blocks and planted saplings around the home island, and saplings carried. */
export function treeStatus(bot) {
  const home = getIsland()?.origin ?? botCell(bot);
  let logs = 0;
  let planted = 0;
  for (let x = home.x - 14; x <= home.x + 20; x++) {
    for (let z = home.z - 14; z <= home.z + 20; z++) {
      for (let y = home.y - 1; y <= home.y + 12; y++) {
        const s = short(typeAt(bot, { x, y, z }));
        if (s === "air") continue;
        if (/_log$/.test(s)) logs++;
        else if (s.endsWith("_sapling")) planted++;
      }
    }
  }
  const carried = countWhere(bot, (id) => short(id).endsWith("_sapling"));
  return { logs, planted, carried };
}

function treeLine(bot) {
  const t = treeStatus(bot);
  let line = `Trees on the home island: ${t.logs} log blocks standing, ${t.planted} saplings planted; you carry ${t.carried} saplings.`;
  if (t.carried > 0 && t.planted < 3) line += " PLANT THE SAPLINGS YOU CARRY NOW (dirt or grass, open sky, 2 blocks apart): a sapling in your pocket is lost if you die.";
  if (t.logs === 0 && t.planted === 0 && t.carried === 0) line += " WARNING: NO TREE AND NO SAPLING. Without wood nothing else can progress. Look in the chests for a sapling; if there is none anywhere, use emergency_sapling.";
  else if (t.planted + t.carried === 0) line += " WARNING: no sapling in reserve. Break this tree's leaves from the island side to get saplings BEFORE cutting its logs.";
  return line;
}

/** Last resort when the island has no tree and no sapling left anywhere. The human must agree. */
async function emergencySapling(bot, args) {
  const t = treeStatus(bot);
  if (t.logs > 0) fail(`Not an emergency: ${t.logs} log blocks are still standing. Break the leaves around them for saplings.`);
  if (t.planted > 0) fail(`Not an emergency: ${t.planted} saplings are planted. Wait for them to grow (bone_meal speeds it up).`);
  if (t.carried > 0) fail("Not an emergency: you are carrying a sapling. Plant it.");
  const island = getIsland();
  for (const pos of [island?.chest].filter(Boolean)) {
    const inv = blockAt(bot, pos).getComponent("minecraft:inventory")?.container;
    for (let i = 0; inv && i < inv.size; i++) {
      const item = inv.getItem(i);
      if (item && (short(item.typeId).endsWith("_sapling") || /_log$/.test(short(item.typeId)))) fail(`Not an emergency: the main chest holds ${short(item.typeId)}.`);
    }
  }
  let dropped;
  try {
    dropped = bot.dimension.getEntities({ type: "minecraft:item", location: bot.location, maxDistance: 32 }).find((e) => short(e.getComponent("minecraft:item")?.itemStack?.typeId ?? "").endsWith("_sapling"));
  } catch {
    dropped = undefined;
  }
  if (dropped) fail(`Not an emergency: a sapling is lying at ${posStr(toPos(dropped.location))}. Pick it up.`);
  // With a human online it is their call. With nobody online there is nobody to ask, and waiting would leave the island stuck.
  const humans = world.getAllPlayers().filter((p) => !isBot(p)).length;
  if (humans > 0 && args.approved !== true) throw new ApprovalNeeded("take 2 emergency oak saplings. We have no tree and no sapling left anywhere, so wood can never be made again without them");
  giveItem(bot, "oak_sapling", 2);
  if (humans === 0) addNews("EMERGENCY SAPLINGS TAKEN with nobody online to ask. Write this in the journal and tell the human when they next join.");
  return "You were given 2 oak saplings. Plant BOTH now on dirt or grass with open sky, 2 blocks apart, away from water and edges. Do not carry them around.";
}

// ---------- observe ----------

export function describeBlock(block) {
  const s = short(block.typeId);
  if (isLiquidId(block.typeId)) return (isWaterId(block.typeId) ? "water" : "lava") + (isSource(block) ? "(source)" : "(flowing)");
  if (["wheat", "carrots", "potatoes", "beetroot"].includes(s)) {
    try {
      return `${s}(growth ${block.permutation.getState("growth")}/7)`;
    } catch {
      return s;
    }
  }
  return s;
}

/** Compress block positions into runs: "y=64: z=0 x=0..5; z=1 x=0..5". */
function compressPositions(list) {
  list.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);
  const layers = [];
  let layerY;
  let rows = [];
  let run;
  const flushRun = () => {
    if (run) rows.push(`z=${run.z} x=${run.x0 === run.x1 ? run.x0 : `${run.x0}..${run.x1}`}`);
    run = undefined;
  };
  const flushLayer = () => {
    flushRun();
    if (rows.length > 0) layers.push(`y=${layerY}: ${rows.join("; ")}`);
    rows = [];
  };
  for (const p of list) {
    if (p.y !== layerY) {
      flushLayer();
      layerY = p.y;
    }
    if (run && run.z === p.z && run.x1 === p.x - 1) {
      run.x1 = p.x;
    } else {
      flushRun();
      run = { z: p.z, x0: p.x, x1: p.x };
    }
  }
  flushLayer();
  return layers.join(" | ");
}

function landmarksText() {
  const island = getIsland();
  if (!island) return "";
  const parts = [`spawn ${posStr(island.spawn)}`, `main chest ${posStr(island.chest)}`];
  if (island.generator) {
    parts.push(`cobblestone generator: the cobblestone forms at ${posStr(island.generator.cobble)}${island.generator.stand ? `, mine it standing at ${posStr(island.generator.stand)}` : ""} (water source ${posStr(island.generator.water)}, lava source ${posStr(island.generator.lava)} - never break the blocks around them)`);
  }
  if (island.shelter) parts.push(`shelter ${posStr(island.shelter.inside)}`);
  for (const [name, b] of Object.entries(island.builds ?? {})) parts.push(`${name} (${b.kind}${b.done ? "" : ", unfinished"}) corner ${posStr(b.origin)}`);
  for (const [name, m] of Object.entries(island.machines ?? {})) parts.push(`${name} (${m.kind}) ${m.chest ? `output chest ${posStr(m.chest)}` : `in ${posStr(m.chests.input)}, fuel ${posStr(m.chests.fuel)}, out ${posStr(m.chests.output)}`}`);
  if (island.portal) parts.push(`Nether portal ${posStr(island.portal.origin)}${island.portal.lit ? "" : " (not lit)"}`);
  for (const [name, p] of Object.entries(island.marks ?? {})) parts.push(`${name} ${posStr(p)}`);
  return `Known places: ${parts.join("; ")}.`;
}

function observe(bot, args) {
  const radius = Math.min(Math.max(Number(args.radius) || 7, 2), 12);
  const vertical = Math.min(radius, 6);
  const c = botCell(bot);
  const byType = new Map();
  let total = 0;
  for (let y = c.y - vertical; y <= c.y + vertical; y++) {
    for (let x = c.x - radius; x <= c.x + radius; x++) {
      for (let z = c.z - radius; z <= c.z + radius; z++) {
        let block;
        try {
          block = bot.dimension.getBlock({ x, y, z });
        } catch {
          continue;
        }
        if (!block || block.isAir) continue;
        const name = describeBlock(block);
        if (!byType.has(name)) byType.set(name, []);
        byType.get(name).push({ x, y, z });
        total++;
      }
    }
  }
  const lines = [statusLine(bot)];
  const marks = landmarksText();
  if (marks) lines.push(marks);
  lines.push(treeLine(bot));
  lines.push(safetyLine(bot));
  lines.push(storesLine(bot));
  lines.push(seasonText());
  lines.push(worldLine(bot));
  lines.push(missionLine(bot));
  const time = world.getTimeOfDay();
  lines.push(`Standing on: ${short(typeAt(bot, add(c, 0, -1, 0)))}. Game time ${time} (0 sunrise, 12000 sunset).`);
  lines.push(`Blocks within ${radius} (x east, y up, z south). Everything not listed is air/void:`);
  if (total === 0) lines.push("  (none - nothing but void nearby!)");
  for (const [name, list] of byType) lines.push(`  ${name} [${list.length}]: ${compressPositions(list)}`);

  const entities = [];
  const dropped = [];
  try {
    for (const e of bot.dimension.getEntities({ location: bot.location, maxDistance: 24 })) {
      if (isBot(e)) continue;
      const l = e.location;
      const where = `(${Math.floor(l.x)},${Math.floor(l.y)},${Math.floor(l.z)})`;
      if (e.typeId === "minecraft:item") {
        const stack = e.getComponent("minecraft:item")?.itemStack;
        dropped.push(`dropped item ${stack ? short(stack.typeId) + " x" + stack.amount : "?"} at ${where}`);
      } else if (e.typeId === "minecraft:player") {
        const about = describePlayer(/** @type {any} */ (e));
        entities.push(`player ${/** @type {any} */ (e).name ?? "?"} at ${where}${about ? ` (${about})` : ""}`);
      } else {
        entities.push(`${short(e.typeId)}${e.nameTag ? ` "${e.nameTag}"` : ""} id=${e.id} at ${where}`);
      }
    }
  } catch {
    // ignore
  }
  // Players and creatures first; dropped items only fill what room is left.
  const shown = [...entities.slice(0, 24), ...dropped.slice(0, Math.max(4, 24 - entities.length))];
  lines.push(shown.length ? `Entities: ${shown.join("; ")}${dropped.length > 4 && entities.length + dropped.length > shown.length ? `; and ${entities.length + dropped.length - shown.length} more` : ""}` : "Entities: none nearby.");
  return lines.join("\n");
}

// ---------- move ----------

async function moveTo(bot, args) {
  const target = toPos(args);
  const isGoal = (cell) => cell.x === target.x && cell.z === target.z && Math.abs(cell.y - target.y) <= 1;
  const steps = await walkTo(bot, isGoal, target, `No walkable path to ${posStr(target)}. You can only walk on solid blocks, step up 1 and drop down up to 3. Place blocks to build a bridge or stairs.`);
  return `Walked ${steps} blocks.`;
}

async function comeToPlayer(bot, args) {
  const players = world.getAllPlayers().filter((p) => !isBot(p));
  const target = args.name ? players.find((p) => p.name.toLowerCase() === String(args.name).toLowerCase()) : players[0];
  if (!target) fail("No human player is online.");
  const l = target.location;
  const near = { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) };
  const steps = await walkTo(bot, (cell) => dist(cell, near) <= 2.5, near, `No walkable path to ${target.name} at ${posStr(near)}.`);
  bot.lookAtEntity(target);
  return `Walked ${steps} blocks to ${target.name}.`;
}

/** Walk to a human player and hand items over (dropped at their feet, where they pick them up). */
async function giveToPlayer(bot, args) {
  if (typeof args.item !== "string") fail("give_to_player needs an item name.");
  const item = short(args.item);
  const have = countItem(bot, item);
  if (have < 1) fail(`You have no ${item}.`);
  const players = world.getAllPlayers().filter((p) => !isBot(p));
  const target = args.name ? players.find((p) => p.name.toLowerCase() === String(args.name).toLowerCase()) : players[0];
  if (!target) fail("No human player is online.");
  const l = target.location;
  const near = { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) };
  await walkTo(bot, (cell) => dist(cell, near) <= 2.5, near, `No walkable path to ${target.name} at ${posStr(near)}. Put the items in the chest and tell them instead.`);
  bot.lookAtEntity(target);
  const count = Math.min(have, Math.max(1, Number(args.count) || have));
  let left = count;
  while (left > 0) {
    const stack = new ItemStack("minecraft:" + item, 1);
    const n = Math.min(left, stack.maxAmount);
    stack.amount = n;
    removeWhere(bot, (id) => short(id) === item, n);
    bot.dimension.spawnItem(stack, target.location);
    left -= n;
  }
  await sleep(10);
  return `Handed ${item} x${count} to ${target.name} (dropped at their feet). You have ${countItem(bot, item)} left.`;
}

// Saplings are the one drop the island cannot afford to lose to bad luck or to
// the void. Two helps, both only for saplings: any sapling that drops near a
// leaf the AI broke is put straight into its inventory, and while there is no
// sapling in reserve at all, every eighth leaf it breaks is guaranteed one.
let leavesSinceSapling = 0;
async function saplingLuck(bot, pos, leafId) {
  let got = 0;
  try {
    for (const e of bot.dimension.getEntities({ type: "minecraft:item", location: center(pos), maxDistance: 8 })) {
      const stack = e.getComponent("minecraft:item")?.itemStack;
      if (!stack || !short(stack.typeId).endsWith("_sapling")) continue;
      giveItem(bot, short(stack.typeId), stack.amount);
      got += stack.amount;
      e.remove();
    }
  } catch {
    // best effort
  }
  if (got > 0) {
    leavesSinceSapling = 0;
    return;
  }
  leavesSinceSapling++;
  if (leavesSinceSapling < 8) return;
  const t = treeStatus(bot);
  if (t.planted + t.carried > 0) return;
  const wood = leafId.replace(/_leaves$/, "");
  const sapling = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "cherry"].includes(wood) ? `${wood}_sapling` : "oak_sapling";
  giveItem(bot, sapling, 1);
  leavesSinceSapling = 0;
}

// ---------- mine ----------

/** After breaking a block, walk to pick up drops that did not land next to us. */
async function collectDrops(bot, pos) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await sleep(8);
    let items;
    try {
      items = bot.dimension.getEntities({ type: "minecraft:item", location: center(pos), maxDistance: 3.5 });
    } catch {
      return;
    }
    items = items.filter((e) => e.location.y > pos.y - 3);
    if (items.length === 0) return;
    const item = items[0].location;
    const cell = { x: Math.floor(item.x), y: Math.floor(item.y), z: Math.floor(item.z) };
    try {
      // Drops are only picked up from the same level, so stand level with the item and next to it.
      await walkTo(bot, (c) => Math.abs(c.x - cell.x) <= 1 && Math.abs(c.z - cell.z) <= 1 && c.y === cell.y, cell, "unreachable");
    } catch (e) {
      if (!(e instanceof ActionError) || !bot.isValid) throw e;
      return; // the drop is somewhere we cannot walk to
    }
  }
}

export async function mineOne(bot, pos, approved, stay = false) {
  const block = blockAt(bot, pos);
  if (block.isAir) return `${posStr(pos)}: already empty`;
  if (isLiquidId(block.typeId)) return `${posStr(pos)}: is ${describeBlock(block)}; liquids cannot be mined`;
  if (isUnbreakable(block.typeId)) return `${posStr(pos)}: ${short(block.typeId)} cannot be broken`;
  checkMineRisk(bot, pos, block.typeId, approved);

  // Stand close (so drops are picked up), and never on the block being mined.
  const standingOn = [add(pos, 0, 1, 0)];
  try {
    if (!stay || dist(eyePos(botCell(bot)), center(pos)) > REACH) await approach(bot, pos, standingOn, 3.2);
  } catch (e) {
    if (!(e instanceof ActionError) || !bot.isValid) throw e;
    try {
      await approach(bot, pos, standingOn);
    } catch (e2) {
      if (!(e2 instanceof ActionError) || !bot.isValid) throw e2;
      await approach(bot, pos);
    }
  }
  const cell = botCell(bot);
  if (cell.x === pos.x && cell.z === pos.z && pos.y === cell.y - 1) {
    let support = false;
    for (let d = 2; d <= 4; d++) if (isStandableId(typeAt(bot, add(cell, 0, -d, 0)))) support = true;
    if (!support) return `${posStr(pos)}: refused - that is the block you are standing on and there is only void below it`;
  }

  const plan = miningPlan(block.typeId, listInventory(bot));
  if (plan.seconds > 30) return `${posStr(pos)}: ${short(block.typeId)} would take ${Math.round(plan.seconds)}s and ${plan.note}; skipped`;
  if (plan.toolSlot !== undefined) holdSlot(bot, plan.toolSlot);
  const typeBefore = block.typeId;
  const before = inventoryTotals(bot);
  bot.lookAtBlock(pos);
  await sleep(2);
  bot.breakBlock(pos);
  const limit = Math.ceil(plan.seconds * 20 * 1.6) + 40;
  let broken = false;
  for (let t = 0; t < limit; t += 2) {
    await sleep(2);
    if (!bot.isValid) fail("You died while mining.");
    if (typeAt(bot, pos) !== typeBefore) {
      broken = true;
      break;
    }
  }
  if (!broken) {
    bot.stopBreakingBlock();
    return `${posStr(pos)}: could not break ${short(typeBefore)} (still there after ${Math.round(limit / 20)}s)`;
  }
  if (stay) await sleep(3); // drops within reach are picked up where we stand, while the next block is already being mined
  else await collectDrops(bot, pos);
  let { gained } = diffText(before, inventoryTotals(bot));
  const now = short(typeAt(bot, pos));
  const leaves = short(typeBefore).endsWith("leaves");
  if (leaves) await saplingLuck(bot, pos, short(typeBefore));
  // Wild grass gives the season's find, straight into the pockets.
  if (isWildGrass(typeBefore)) {
    const found = grassFind();
    if (found) {
      const overflow = container(bot).addItem(found);
      if (overflow) bot.dimension.spawnItem(overflow, bot.location);
    }
  }
  ({ gained } = diffText(before, inventoryTotals(bot)));
  const note = gained.length ? `picked up ${gained.join(", ")}` : leaves ? "no drop picked up (most leaves drop nothing)" : plan.drops ? "the drop was NOT picked up (it fell away or is out of reach)" : `nothing dropped (${plan.note})`;
  return `${posStr(pos)}: broke ${short(typeBefore)}; ${note}${now !== "air" ? `; that spot is now ${now}` : ""}`;
}

async function mine(bot, args) {
  const results = [];
  for (const pos of positionsFrom(args, 24)) {
    try {
      results.push(await mineOne(bot, pos, args.approved === true));
    } catch (e) {
      if (!(e instanceof ActionError) || !bot.isValid || results.length === 0) throw e;
      results.push(`${posStr(pos)}: FAILED - ${e.message} (stopped here)`);
      break;
    }
  }
  return results.join("\n");
}

// ---------- place ----------

export async function placeOne(bot, item, pos, approved) {
  if (countItem(bot, item) < 1) fail(`You have no ${item}.`);
  if (item === "lava_bucket" && !approved) throw new ApprovalNeeded(`pour our lava at ${posStr(pos)}. If it touches water the wrong way it turns to obsidian and is lost`);
  const target = blockAt(bot, pos);
  if (!isReplaceableId(target.typeId)) fail(`${posStr(pos)} is already occupied by ${short(target.typeId)}.`);
  const support = NEIGHBORS.map((n) => ({ ...n, pos: add(pos, n.d[0], n.d[1], n.d[2]) })).find((n) => {
    const id = typeAt(bot, n.pos);
    return short(id) !== "air" && !isLiquidId(id) && !isReplaceableId(id);
  });
  if (!support) fail(`${posStr(pos)} has no solid block next to it. Blocks must be placed against an existing block.`);

  const blockName = blockForItem(item);
  const ruleError = plantRuleError(blockName, typeAt(bot, add(pos, 0, -1, 0)));
  if (ruleError) fail(`Cannot place ${item} at ${posStr(pos)}: ${ruleError}.`);
  try {
    BlockPermutation.resolve("minecraft:" + blockName);
  } catch {
    fail(`${item} is not something that can be placed as a block.`);
  }

  await approach(bot, pos, [pos]);
  const slot = holdItem(bot, item);
  if (slot === undefined) fail(`You have no ${item}.`);
  const before = target.typeId;
  bot.lookAtBlock(support.pos);
  await sleep(2);
  bot.useItemInSlotOnBlock(slot, support.pos, support.face, { x: 0.5, y: 0.5, z: 0.5 });
  await sleep(4);
  let after = typeAt(bot, pos);
  // Placing right after another placement is sometimes ignored by the game; one calm retry fixes it.
  for (let retry = 0; retry < 2 && after === before && countItem(bot, item) > 0; retry++) {
    // A block cannot be placed where the player's own body overlaps the space: stand squarely in your own cell.
    try {
      const own = botCell(bot);
      bot.moveToLocation({ x: own.x + 0.5, y: own.y, z: own.z + 0.5 }, { faceTarget: false });
    } catch {
      // not critical
    }
    await sleep(8);
    bot.stopMoving();
    bot.lookAtBlock(support.pos);
    await sleep(2);
    bot.useItemInSlotOnBlock(holdItem(bot, item), support.pos, support.face, { x: 0.5, y: 0.5, z: 0.5 });
    await sleep(6);
    after = typeAt(bot, pos);
  }
  if (after === before) fail(`Placing ${item} at ${posStr(pos)} did not work (the spot is still ${short(before)}).`);
  if (item === "torch") bump("#bot", "torches");
  if (cropByBlock(blockName)) registerCrop(pos); // so the seasons apply to it
  if (item === "bed") {
    const island = getIsland();
    island.bed = pos;
    setProp("skyai:island", island);
  }
  return `${posStr(pos)}: placed, the block there is now ${describeBlock(blockAt(bot, pos))}`;
}

async function place(bot, args) {
  if (typeof args.item !== "string") fail("place_block needs an item name.");
  const item = short(args.item);
  const results = [];
  for (const pos of positionsFrom(args, 24)) {
    try {
      results.push(await placeOne(bot, item, pos, args.approved === true));
    } catch (e) {
      if (!(e instanceof ActionError) || !bot.isValid || results.length === 0) throw e;
      results.push(`${posStr(pos)}: FAILED - ${e.message} (stopped here)`);
      break;
    }
  }
  return results.join("\n");
}

// ---------- chests ----------
// A simulated player has no inventory screen, so after walking up to the
// chest and opening it, items are moved by the server script.

export async function openContainer(bot, pos) {
  await approach(bot, pos);
  const block = blockAt(bot, pos);
  const inv = block.getComponent("minecraft:inventory")?.container;
  if (!inv) fail(`${posStr(pos)} is ${short(block.typeId)}, which has no inventory.`);
  bot.lookAtBlock(pos);
  try {
    bot.interactWithBlock(pos);
  } catch {
    // opening is only for show
  }
  await sleep(6);
  return inv;
}

export function closeContainer(bot) {
  try {
    bot.stopInteracting();
  } catch {
    // ignore
  }
}

export function containerTotals(inv) {
  const totals = {};
  for (let i = 0; i < inv.size; i++) {
    const item = inv.getItem(i);
    if (item) totals[labelOf(item)] = (totals[labelOf(item)] ?? 0) + item.amount;
  }
  return totals;
}

export function totalsText(totals) {
  const entries = Object.entries(totals);
  return entries.length ? entries.map(([id, n]) => `${id} x${n}`).join(", ") : "empty";
}

/** Move up to `want` items of one kind (or everything if kind is undefined) between containers. */
function moveItems(from, to, kind, want) {
  let left = want;
  for (let i = 0; i < from.size && left > 0; i++) {
    const item = from.getItem(i);
    if (!item || (kind && short(item.typeId) !== kind && labelOf(item) !== kind)) continue;
    const n = Math.min(left, item.amount);
    const moving = item.clone();
    moving.amount = n;
    const overflow = to.addItem(moving);
    const moved = n - (overflow?.amount ?? 0);
    if (moved === item.amount) {
      from.setItem(i, undefined);
    } else if (moved > 0) {
      item.amount -= moved;
      from.setItem(i, item);
    }
    left -= moved;
    if (overflow) break;
  }
  return want - left;
}

async function lookInChest(bot, args) {
  const pos = toPos(args);
  const inv = await openContainer(bot, pos);
  closeContainer(bot);
  return `Chest at ${posStr(pos)} contains: ${totalsText(containerTotals(inv))}.`;
}

async function takeFromChest(bot, args) {
  const pos = toPos(args);
  const inv = await openContainer(bot, pos);
  const kind = typeof args.item === "string" && args.item !== "all" ? short(args.item) : undefined;
  const before = inventoryTotals(bot);
  moveItems(inv, container(bot), kind, kind ? Math.max(1, Number(args.count) || 64) : 9999);
  closeContainer(bot);
  const { gained } = diffText(before, inventoryTotals(bot));
  if (gained.length === 0) fail(kind ? `The chest has no ${kind}. It contains: ${totalsText(containerTotals(inv))}.` : "Nothing was taken (the chest is empty or your inventory is full).");
  return `Took ${gained.join(", ")}. The chest now contains: ${totalsText(containerTotals(inv))}.`;
}

async function putInChest(bot, args) {
  const pos = toPos(args);
  if (typeof args.item !== "string") fail("put_in_chest needs an item name.");
  const kind = short(args.item);
  const have = countLabel(bot, kind);
  if (have < 1) fail(`You have no ${kind}.`);
  const inv = await openContainer(bot, pos);
  const chestBefore = containerTotals(inv)[kind] ?? 0;
  moveItems(container(bot), inv, kind, Math.min(have, Math.max(1, Number(args.count) || have)));
  closeContainer(bot);
  const chestAfter = containerTotals(inv)[kind] ?? 0;
  if (chestAfter === chestBefore) fail("Nothing was stored (the chest is full).");
  return `Stored ${kind} x${chestAfter - chestBefore}. The chest had ${chestBefore} ${kind} and now has ${chestAfter}. It contains: ${totalsText(containerTotals(inv))}.`;
}

// ---------- crafting ----------
// There is no crafting screen for a simulated player, so recipes are applied
// by this script: ingredients are removed and the result added, and the
// crafting-table requirement is enforced.

export function nearbyBlock(bot, name) {
  const c = botCell(bot);
  for (let dx = -4; dx <= 4; dx++) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dz = -4; dz <= 4; dz++) {
        const p = add(c, dx, dy, dz);
        if (short(typeAt(bot, p)) === name && dist(eyePos(c), center(p)) <= REACH + 0.5) return p;
      }
    }
  }
  return undefined;
}

async function craft(bot, args) {
  if (typeof args.item !== "string") fail("craft needs an item name.");
  const item = short(args.item);
  const recipe = getRecipe(item);
  if (!recipe) {
    const similar = recipeNames().filter((n) => n.includes(item) || item.includes(n)).slice(0, 8);
    fail(`No known recipe for "${item}".${item === "planks" ? " Name the wood, e.g. oak_planks." : ""}${similar.length ? " Similar: " + similar.join(", ") + "." : ""}`);
  }
  const table = recipe.table ? nearbyBlock(bot, "crafting_table") : undefined;
  if (recipe.table && !table) fail(`${item} needs a crafting table within reach. Craft a crafting_table (4 planks), place it, and stand next to it.`);
  const want = Math.max(1, Math.min(64, Number(args.count) || 1));
  const batches = Math.ceil(want / recipe.out);
  for (const [ingredient, n] of Object.entries(recipe.in)) {
    const have = countWhere(bot, (id) => matchesIngredient(ingredient, id));
    if (have < n * batches) {
      fail(`Not enough materials for ${want} ${item}: one craft makes ${recipe.out} and needs ${describeIngredients(recipe)}. You have ${have} of the ${n * batches} ${ingredient.replace(/^#/, "")} needed.`);
    }
  }
  try {
    new ItemStack("minecraft:" + item, 1);
  } catch {
    fail(`"${item}" is not a valid item in this version of Minecraft.`);
  }
  if (table) bot.lookAtBlock(table);
  await sleep(8);
  const before = inventoryTotals(bot);
  for (const [ingredient, n] of Object.entries(recipe.in)) removeWhere(bot, (id) => matchesIngredient(ingredient, id), n * batches);
  giveItem(bot, item, recipe.out * batches);
  const after = inventoryTotals(bot);
  return `Crafted ${item}: you now have ${after[item] ?? 0} (had ${before[item] ?? 0}).`;
}

// ---------- routine: harvest the cobblestone generator ----------

const hasPickaxe = (bot) => listInventory(bot).some((e) => /_pickaxe$/.test(e.id));

async function harvestGenerator(bot, args) {
  const generator = getIsland()?.generator;
  if (!generator) fail("No cobblestone generator is recorded for this island. Use observe to find one, or build one.");
  const want = Math.max(1, Math.min(128, Number(args.count) || 8));
  const cell = generator.cobble;
  if (!hasPickaxe(bot)) fail("You need a pickaxe to collect cobblestone (mining it by hand drops nothing). Look in the chest or craft one.");
  // Keep the lid over the trench in place: it is what stops you and monsters ending up in the water or the lava.
  coverGenerator(bot.dimension, generator);

  // Stand in the generator's mining spot if it has one.
  if (generator.stand) {
    const spot = generator.stand;
    // The notch must be open to stand in. If something filled it (it has happened), dig it out again:
    // it touches only the cobblestone cell and ground, never the water or lava.
    const cleared = [];
    for (const p of [spot, add(spot, 0, 1, 0)]) {
      if (!solidAt(bot, p) || touchesLiquid(bot, p)) continue;
      cleared.push(await mineOne(bot, p, true));
    }
    if (cleared.length) addNews(`The generator's standing spot at ${posStr(spot)} was blocked, so it was dug out first.`);
    try {
      await walkTo(bot, (c) => c.x === spot.x && c.y === spot.y && c.z === spot.z, spot, `Cannot walk to the generator's standing spot at ${posStr(spot)}.`);
    } catch (e) {
      if (!(e instanceof ActionError) || !bot.isValid || /Stopped by the player/.test(e.message)) throw e;
      // Still not reachable: mine from wherever the cobblestone can be reached. Some drops may be lost.
      addNews(`${e.message} Mining from beside it instead; some drops may fall where you cannot get them.`);
    }
  }
  const start = countItem(bot, "cobblestone");
  let broken = 0;
  let waited = 0;
  while (countItem(bot, "cobblestone") - start < want) {
    if (!bot.isValid) fail("You died while harvesting.");
    if (!hasPickaxe(bot)) break; // the pickaxe wore out
    const type = short(typeAt(bot, cell));
    if (type === "cobblestone" || type === "stone") {
      waited = 0;
      await mineOne(bot, cell, true, true);
      broken++;
      if (broken > want * 3 + 6) break; // drops keep getting lost; stop instead of looping forever
    } else {
      await sleep(10);
      waited += 10;
      if (waited > 300) {
        const got = countItem(bot, "cobblestone") - start;
        fail(`The generator stopped making cobblestone: ${posStr(cell)} has been ${type} for 15 seconds. Collected ${got} so far. Check the water and lava with observe.`);
      }
    }
  }
  await sleep(14); // the last drops
  const got = countItem(bot, "cobblestone") - start;
  if (got > 0) bump("#bot", "cobble", got);
  const lines = [`Broke the generator block ${broken} times; cobblestone in inventory went from ${start} to ${start + got} (+${got}, wanted ${want}).`];
  if (args.deposit !== false && got > 0) {
    const chest = args.chest ? toPos(args.chest) : getIsland().chest;
    lines.push(await putInChest(bot, { ...chest, item: "cobblestone", count: got }));
  }
  return lines.join("\n");
}

// ---------- other ----------

async function wait(bot, args) {
  const seconds = Math.max(1, Math.min(120, Number(args.seconds) || 5));
  await sleep(seconds * 20);
  return `Waited ${seconds} seconds.`;
}

function say(bot, args) {
  const text = String(args.message ?? "").slice(0, 400);
  if (!text) fail("say needs a message.");
  bot.chat(text);
  return "Message sent.";
}

function rememberPlace(bot, args) {
  const island = getIsland();
  const name = String(args.name ?? "").replace(/[^a-z0-9_ ]/gi, "").slice(0, 30);
  if (!name) fail("remember_place needs a name.");
  island.marks = island.marks ?? {};
  if (args.forget === true) delete island.marks[name];
  else if (/^main chest$/i.test(name)) {
    const p = toPos(args);
    if (!/chest$|barrel$/.test(short(typeAt(bot, p)))) fail(`There is no chest at ${posStr(p)}. Place one first, then name it "main chest".`);
    island.chest = p;
    delete island.marks["main chest"];
    setProp("skyai:island", island);
    return `The main chest is now ${posStr(p)}. bank, kit and the Stores line use it. ${landmarksText()}`;
  } else island.marks[name] = toPos(args);
  setProp("skyai:island", island);
  return `Known places updated. ${landmarksText()}`;
}

// ---------- using items ----------

/** Use a held item on a block: hoe on dirt, bone meal on plants, and so on. */
export async function useItemOn(bot, args) {
  if (typeof args.item !== "string") fail("use_item_on needs an item name.");
  const item = short(args.item);
  const pos = toPos(args);
  if (countItem(bot, item) < 1) fail(`You have no ${item}.`);
  if (item === "lava_bucket" && args.approved !== true) throw new ApprovalNeeded(`pour our lava near ${posStr(pos)}. If it touches water the wrong way it turns to obsidian and is lost`);
  const block = blockAt(bot, pos);
  if (block.isAir) fail(`${posStr(pos)} is empty; choose the block to use the item on.`);
  await approach(bot, pos);
  const slot = holdItem(bot, item);
  const above = add(pos, 0, 1, 0);
  const before = { here: describeBlock(blockAt(bot, pos)), above: describeBlock(blockAt(bot, above)), inv: inventoryTotals(bot) };
  bot.lookAtBlock(pos);
  await sleep(2);
  bot.useItemInSlotOnBlock(slot, pos, Direction.Up, { x: 0.5, y: 1, z: 0.5 });
  await sleep(8);
  const after = { here: describeBlock(blockAt(bot, pos)), above: describeBlock(blockAt(bot, above)), inv: inventoryTotals(bot) };
  const { gained, lost } = diffText(before.inv, after.inv);
  const changes = [];
  if (after.here !== before.here) changes.push(`the block changed from ${before.here} to ${after.here}`);
  if (after.above !== before.above) changes.push(`the space above changed from ${before.above} to ${after.above}`);
  if (lost.length) changes.push(`used up ${lost.join(", ")}`);
  if (gained.length) changes.push(`got ${gained.join(", ")}`);
  if (changes.length === 0) fail(`Using ${item} on the ${before.here} at ${posStr(pos)} did nothing.`);
  return `Used ${item} on ${posStr(pos)}: ${changes.join("; ")}.`;
}

/** Scoop a water or lava source into an empty bucket. */
async function fillBucket(bot, args) {
  const pos = toPos(args);
  if (countItem(bot, "bucket") < 1) fail("You have no empty bucket.");
  const block = blockAt(bot, pos);
  if (!isLiquidId(block.typeId)) fail(`${posStr(pos)} is ${short(block.typeId)}, not a liquid.`);
  if (!isSource(block)) fail(`${posStr(pos)} is flowing liquid. Only source blocks can be picked up.`);
  const lava = isLavaId(block.typeId);
  if (lava && args.approved !== true) throw new ApprovalNeeded(`pick up the lava source at ${posStr(pos)}. That stops the cobblestone generator until it is poured again`);
  await approach(bot, pos);
  const slot = holdItem(bot, "bucket");
  const before = inventoryTotals(bot);
  bot.lookAtBlock(pos);
  await sleep(3);
  bot.useItemInSlotOnBlock(slot, pos, Direction.Up, { x: 0.5, y: 0.5, z: 0.5 });
  await sleep(6);
  let { gained } = diffText(before, inventoryTotals(bot));
  if (gained.length === 0) {
    bot.useItemInSlot(holdItem(bot, "bucket"));
    await sleep(6);
    bot.stopUsingItem();
    ({ gained } = diffText(before, inventoryTotals(bot)));
  }
  if (gained.length === 0) fail(`Could not scoop the ${lava ? "lava" : "water"} at ${posStr(pos)}.`);
  return `Scooped it up: got ${gained.join(", ")}. ${posStr(pos)} is now ${describeBlock(blockAt(bot, pos))}.`;
}

async function eat(bot, args) {
  if (typeof args.item !== "string") fail("eat needs an item name.");
  const item = short(args.item);
  const have = countItem(bot, item);
  if (have < 1) fail(`You have no ${item}.`);
  const hungerBefore = attribute(bot, "minecraft:player.hunger");
  const slot = holdItem(bot, item);
  bot.useItemInSlot(slot);
  await sleep(40);
  bot.stopUsingItem();
  await sleep(4);
  const hungerAfter = attribute(bot, "minecraft:player.hunger");
  if (countItem(bot, item) >= have) fail(`Could not eat ${item} (hunger is ${hungerAfter}/20; food can only be eaten when hunger is below 20, and only food items work).`);
  return `Ate ${item}: hunger went from ${hungerBefore} to ${hungerAfter}.`;
}

// ---------- smelting in a real furnace ----------

async function smelt(bot, args) {
  if (typeof args.item !== "string") fail("smelt needs an item name.");
  const item = short(args.item);
  const result = smeltResult(item);
  if (!result) fail(`${item} cannot be smelted.`);
  let count = Math.max(1, Math.min(8, Number(args.count) || 1));
  if (countItem(bot, item) < count) fail(`You only have ${countItem(bot, item)} ${item}.`);
  const at = nearbyBlock(bot, "furnace") ?? nearbyBlock(bot, "lit_furnace");
  if (!at) fail("Smelting needs a furnace within reach. Craft a furnace (8 cobblestone), place it, and stand next to it.");
  const furnace = blockAt(bot, at).getComponent("minecraft:inventory")?.container;
  if (!furnace) fail("That furnace cannot be used.");
  if (furnace.getItem(0) || furnace.getItem(1) || furnace.getItem(2)) fail("The furnace already has items in it. Empty it first with take_from_chest on the furnace.");

  // Choose fuel: what was asked for, otherwise the best burnable thing that is not the input.
  const fuels = listInventory(bot)
    .filter((e) => fuelValue(e.id) > 0 && short(e.id) !== item && short(e.id) !== "lava_bucket" && !short(e.id).endsWith("_sapling") && (!args.fuel || short(e.id) === short(String(args.fuel))))
    .sort((a, b) => fuelValue(b.id) - fuelValue(a.id));
  // Smelt as many as one kind of fuel covers, instead of refusing the whole batch.
  let fuel = fuels.find((f) => f.amount * fuelValue(f.id) >= count);
  let asked;
  if (!fuel && fuels.length > 0) {
    fuel = fuels.sort((a, b) => b.amount * fuelValue(b.id) - a.amount * fuelValue(a.id))[0];
    const can = Math.floor(fuel.amount * fuelValue(fuel.id));
    if (can >= 1) {
      asked = count;
      count = can;
    } else fuel = undefined;
  }
  if (!fuel) fail(`No fuel for ${item}. Coal or charcoal smelts 8 each, logs or planks 1.5, sticks 0.5. chop_tree gives logs; the Trading Post sells coal.`);
  const fuelNeeded = Math.ceil(count / fuelValue(fuel.id));

  bot.lookAtBlock(at);
  try {
    bot.interactWithBlock(at);
  } catch {
    // opening is only for show
  }
  await sleep(6);
  const before = inventoryTotals(bot);
  removeWhere(bot, (id) => short(id) === item, count);
  removeWhere(bot, (id) => short(id) === short(fuel.id), fuelNeeded);
  furnace.setItem(0, new ItemStack("minecraft:" + item, count));
  furnace.setItem(1, new ItemStack(fuel.id, fuelNeeded));
  closeContainer(bot);

  // Each item takes 10 seconds in a real furnace.
  let done = 0;
  for (let t = 0; t < count * 220 + 100; t += 10) {
    await sleep(10);
    done = furnace.getItem(2)?.amount ?? 0;
    if (done >= count) break;
  }
  // Take everything back out.
  for (const slot of [2, 0, 1]) {
    const stack = furnace.getItem(slot);
    if (!stack) continue;
    const overflow = container(bot).addItem(stack);
    furnace.setItem(slot, overflow);
  }
  const { gained, lost } = diffText(before, inventoryTotals(bot));
  if (done === 0) fail(`The furnace did not smelt anything. Inventory change: ${[...gained.map((g) => "+" + g), ...lost.map((l) => "-" + l)].join(", ") || "none"}.`);
  bump("#bot", "smelted", done);
  return `Smelted in the furnace at ${posStr(at)}: got ${gained.join(", ") || "nothing"}; used ${lost.join(", ")}.${asked ? ` Only ${count} of the ${asked} asked for: the ${short(fuel.id)} ran out. Bring more fuel for the rest.` : ""}`;
}

// ---------- fighting ----------

const isMonster = (entity) => {
  try {
    return entity.matches({ families: ["monster"] });
  } catch {
    return false;
  }
};

/** Distance from the eyes in `cell` to the nearest part of a mob's body (not to its feet). */
function reachTo(cell, location) {
  const eye = eyePos(cell);
  return dist(eye, { x: location.x, y: Math.min(Math.max(eye.y, location.y), location.y + 1.8), z: location.z });
}

/** Loose one arrow at a target. Returns true if an arrow left the inventory. */
async function shootArrow(bot, target) {
  const before = countItem(bot, "arrow");
  const slot = holdItem(bot, "bow");
  bot.lookAtEntity(target);
  await sleep(2);
  bot.useItemInSlot(slot);
  await sleep(22);
  if (target.isValid) bot.lookAtEntity(target);
  await sleep(2);
  bot.stopUsingItem();
  await sleep(12);
  return countItem(bot, "arrow") < before;
}

async function attack(bot, args) {
  const target = world.getEntity(String(args.id));
  if (!target || !target.isValid) fail("No such entity (it may have died or moved away). Use observe to list entities.");
  if (target.typeId === "minecraft:player" || target.typeId === "minecraft:item") fail("You cannot attack that.");
  const monster = isMonster(target);
  const name = short(target.typeId);
  const hits = Math.max(1, Math.min(15, Number(args.hits) || 8));
  const healthAtStart = attribute(bot, "minecraft:health") ?? 20;
  const takeSword = () => {
    const swords = listInventory(bot).filter((e) => /_sword$/.test(e.id)).sort((x, y) => swordRank(y.id) - swordRank(x.id));
    if (swords.length) holdSlot(bot, swords[0].slot);
  };
  const killed = async (how) => {
    if (monster) bump("#bot", "kills");
    const before = inventoryTotals(bot);
    await sleep(20);
    const { gained } = diffText(before, inventoryTotals(bot));
    return `Killed the ${name} ${how}.${gained.length ? " Picked up " + gained.join(", ") + "." : ""}`;
  };
  takeSword();
  let done = 0;
  let shots = 0;
  let misses = 0;
  for (let i = 0; i < hits && target.isValid; i++) {
    // Losing the fight: stop while there is still health to get away with.
    const health = attribute(bot, "minecraft:health") ?? 20;
    if (monster && health <= 7 && health < healthAtStart) return `RETREAT: your health is ${health}/20 and the ${name} is still alive after ${done + shots} hits. Get away now: take_shelter, eat, heal, then come back.`;
    const t = target.location;
    const cell = { x: Math.floor(t.x), y: Math.floor(t.y), z: Math.floor(t.z) };
    if (reachTo(botCell(bot), t) > 3) {
      try {
        await walkTo(bot, (c) => reachTo(c, t) <= 2.9, cell, `Cannot get close enough to the ${name}.`);
      } catch (e) {
        if (!(e instanceof ActionError) || !bot.isValid) throw e;
        if (!target.isValid) break;
        // Out of reach on foot: use the bow if there is one.
        if (countItem(bot, "bow") > 0 && countItem(bot, "arrow") > 0) {
          if (await shootArrow(bot, target)) shots++;
          continue;
        }
        if (done === 0 && shots === 0) {
          const bow = countItem(bot, "bow") > 0;
          fail(`Cannot get close enough to the ${name} at ${posStr(cell)}, and ${bow ? "you have a bow but NO ARROWS (16 for 14 coins at the Trading Post)" : "you have no bow and arrows to shoot it"}. It is on a ledge, a roof or behind a wall you cannot walk to. Do not try again from here: either get arrows and shoot it, or leave it and do other work; it will come to you or burn at sunrise.`);
        }
        await sleep(30);
        if (!target.isValid) break;
        return `Hit the ${name} ${done} times; it is now out of reach at ${posStr(cell)} (knocked back or over the edge) and still alive.`;
      }
      takeSword();
    }
    if (!target.isValid) break;
    bot.lookAtEntity(target);
    await sleep(2);
    let landed = true;
    try {
      landed = bot.attackEntity(target) !== false;
    } catch {
      landed = false;
    }
    if (landed) {
      done++;
      misses = 0;
    } else if (++misses >= 4) {
      return `Swung at the ${name} but could not land a hit from here (${done} landed earlier). Move to a spot level with it, or use a bow.`;
    }
    await sleep(12);
  }
  if (!target.isValid) return killed(shots ? `with ${done} hits and ${shots} arrows` : `after ${done} hits`);
  return `Hit the ${name} ${done} times${shots ? ` and shot ${shots} arrows` : ""}; it is still alive.`;
}

const SWORD_RANK = { wooden: 1, golden: 1, stone: 2, iron: 3, diamond: 4, netherite: 5 };
const swordRank = (id) => SWORD_RANK[short(id).replace(/_sword$/, "")] ?? 0;

// ---------- reflexes: things a player does without thinking ----------

const ARMOR_RANK = { leather: 1, golden: 2, chainmail: 3, turtle: 3, iron: 4, diamond: 5, netherite: 6 };
const ARMOR_SLOTS = [["helmet", EquipmentSlot.Head], ["chestplate", EquipmentSlot.Chest], ["leggings", EquipmentSlot.Legs], ["boots", EquipmentSlot.Feet]];
const armorRank = (id) => ARMOR_RANK[short(id).split("_")[0]] ?? 0;

/** Put on any armor in the inventory that is better than what is worn, and a shield in the off hand. */
function wearBestArmor(bot) {
  const worn = [];
  let eq;
  try {
    eq = bot.getComponent("minecraft:equippable");
  } catch {
    eq = undefined;
  }
  if (!eq) return worn;
  const c = container(bot);
  const tryWear = (slot, wanted, better) => {
    for (let i = 0; i < c.size; i++) {
      const item = c.getItem(i);
      if (!item || !wanted(short(item.typeId))) continue;
      let current;
      try {
        current = eq.getEquipment(slot);
      } catch {
        return;
      }
      if (current && !better(item.typeId, current.typeId)) continue;
      try {
        if (!eq.setEquipment(slot, item)) continue;
      } catch {
        continue;
      }
      c.setItem(i, current);
      worn.push(short(item.typeId));
    }
  };
  for (const [piece, slot] of ARMOR_SLOTS) tryWear(slot, (id) => id.endsWith("_" + piece), (mine, old) => armorRank(mine) > armorRank(old));
  tryWear(EquipmentSlot.Offhand, (id) => id === "shield", () => false);
  return worn;
}

function armorText(bot) {
  try {
    const eq = bot.getComponent("minecraft:equippable");
    const parts = [];
    for (const [, slot] of ARMOR_SLOTS) {
      const item = eq?.getEquipment(slot);
      if (item) parts.push(short(item.typeId));
    }
    if (eq?.getEquipment(EquipmentSlot.Offhand)) parts.push(short(eq.getEquipment(EquipmentSlot.Offhand).typeId));
    return parts.length ? parts.join(", ") : "none";
  } catch {
    return "none";
  }
}

// Best first. The last three are also things to plant, so one of each is always kept.
const AUTO_FOOD = ["cooked_beef", "cooked_porkchop", "cooked_mutton", "cooked_chicken", "mushroom_stew", "bread", "baked_potato", "apple", "sweet_berries", "carrot", "melon_slice", "potato"];
const KEEP_ONE = new Set(["carrot", "melon_slice", "potato"]);

/** Eat without being told when hungry. Returns a note for the AI, or "". */
async function eatIfHungry(bot) {
  const hunger = attribute(bot, "minecraft:player.hunger");
  if (hunger === undefined || hunger > 12) return "";
  const food = AUTO_FOOD.find((f) => countItem(bot, f) > (KEEP_ONE.has(f) ? 1 : 0));
  if (!food) return "";
  try {
    const text = await eat(bot, { item: food });
    return `(You were hungry, so you ate first. ${text})`;
  } catch (e) {
    if (!(e instanceof ActionError)) throw e;
    return "";
  }
}

// ---------- stores: what is banked and what is wearing out ----------

/** One line on the main chest's contents, tool wear and pocket space, so no step is spent looking. */
function storesLine(bot) {
  const island = getIsland();
  let chest = "main chest not in view";
  try {
    const inv = island?.chest ? bot.dimension.getBlock(island.chest)?.getComponent("minecraft:inventory")?.container : undefined;
    if (inv) chest = `main chest holds ${totalsText(containerTotals(inv))}`;
  } catch {
    // out of loaded range
  }
  const c = container(bot);
  let used = 0;
  const wear = [];
  for (let i = 0; i < c.size; i++) {
    const item = c.getItem(i);
    if (!item) continue;
    used++;
    const d = item.getComponent("minecraft:durability");
    if (d && /_(pickaxe|sword|axe|hoe|shovel)$|^minecraft:(bow|shears|flint_and_steel)$/.test(item.typeId)) {
      const left = d.maxDurability - d.damage;
      wear.push(`${short(item.typeId)} ${left} uses left${left <= 15 ? " (NEARLY BROKEN: make the next one now)" : ""}`);
    }
  }
  const notes = [];
  if (used >= c.size - 4) notes.push(`POCKETS NEARLY FULL (${used}/${c.size} slots): use bank`);
  if (!AUTO_FOOD.some((f) => countItem(bot, f) > 0)) notes.push("you carry no food");
  // Hoarding check: stacks that are not part of a working kit.
  let loose = 0;
  for (let i = 0; i < c.size; i++) {
    const item = c.getItem(i);
    if (!item) continue;
    const s = short(item.typeId);
    if (/_(pickaxe|sword)$/.test(s) || AUTO_FOOD.includes(s) || ["bow", "arrow", "torch", "shield", "bed", "cobblestone"].includes(s)) continue;
    loose++;
  }
  if (loose >= 6 && used < c.size - 4) notes.push(`you are carrying ${loose} kinds of things you are not using: bank them (a death loses all of it)`);
  return `Stores: ${chest}. Tools: ${wear.join(", ") || "none"}. Pockets ${used}/${c.size} slots.${notes.length ? " " + notes.join("; ") + "." : ""}`;
}

/**
 * Under water with no air to breathe: get out before anything else. A real
 * player would swim up; the AI's player cannot swim, so it is lifted onto the
 * nearest ground. (Assisted, like chests and crafting.) Returns a note, or "".
 */
function scrambleOut(bot) {
  const c = botCell(bot);
  if (!isWaterId(typeAt(bot, c)) || !isWaterId(typeAt(bot, add(c, 0, 1, 0)))) return "";
  let best;
  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -3; dz <= 3; dz++) {
      for (let dy = 0; dy <= 4; dy++) {
        const p = add(c, dx, dy, dz);
        if (!solidAt(bot, add(p, 0, -1, 0)) || solidAt(bot, p) || solidAt(bot, add(p, 0, 1, 0))) continue;
        if (isLiquidId(typeAt(bot, p)) || isLiquidId(typeAt(bot, add(p, 0, 1, 0)))) continue;
        if (touchesLiquid(bot, p) === "lava") continue;
        if (!best || dist(p, c) < dist(best, c)) best = p;
      }
    }
  }
  if (!best) return "";
  try {
    bot.teleport({ x: best.x + 0.5, y: best.y, z: best.z + 0.5 });
  } catch {
    return "";
  }
  return `(You had fallen into deep water at ${posStr(c)} and scrambled out to ${posStr(best)}. Cover or fence that hole so it cannot happen again.)`;
}

// ---------- the wider world and missions, for observe ----------

let treeCache = { at: -99999, value: undefined };
function cachedTrees(bot) {
  if (system.currentTick - treeCache.at > 400) treeCache = { at: system.currentTick, value: treeStatus(bot) };
  return treeCache.value;
}

/** What the loot sitting in its spawners would sell for right now: { items, coins }. */
function spawnerWorth() {
  let items = 0;
  let worth = 0;
  for (const sp of spawnerList("#bot")) {
    for (const [item, amount] of Object.entries(sp.loot ?? {})) {
      const n = Math.floor(amount);
      items += n;
      const price = sellPrice(item);
      if (price) worth += Math.floor(n / price[0]) * price[1];
    }
  }
  return { items, coins: worth };
}

/**
 * Jobs that can be worked on now, most certain first: open contracts, loot waiting in
 * spawners, then missions that never depend on luck or on monsters turning up.
 */
function availableJobs(result) {
  const jobs = result.contracts.map((c) => ({ title: c.title, how: c.how, progress: c.progress, coins: c.coins }));
  const loot = spawnerWorth();
  if (loot.coins >= 20) jobs.splice(Math.min(1, jobs.length), 0, { title: "Sell what your spawners made", how: "spawner with action sell and no position sells the loot of every spawner you own from where it stands.", progress: `${loot.items} items waiting`, coins: loot.coins });
  for (const m of result.open) if (m.anytime) jobs.push({ title: m.title, how: m.how, progress: m.progress, coins: m.coins });
  for (const m of result.open) if (!m.anytime && jobs.length < 6) jobs.push({ title: m.title, how: m.how, progress: m.progress, coins: m.coins });
  return jobs.slice(0, 6);
}

function checkMissions(bot) {
  const here = botCell(bot);
  const news = [];
  const place = placeAt(here);
  const title = noteReached("#bot", place);
  if (title) news.push(`You reached ${title} for the first time: ${placeDef(place.id)?.what ?? ""}.`);
  const result = evaluateMissions(bot, "#bot", true, { trees: cachedTrees(bot) });
  for (const line of result.completed) news.push(/^contract /.test(line) ? `CONTRACT COMPLETE: ${line}.` : `MISSION COMPLETE: ${line}.`);
  for (const note of takeMail("#bot")) news.push(`AUCTION: your ${note}`);
  saveLedger();
  return { news, result };
}

function missionLine(bot) {
  try {
    const { result } = checkMissions(bot);
    return `Coins: ${coins("#bot")}. Market: ${marketNews()}\n${missionsText(result, 4)}`;
  } catch (e) {
    return `Missions: unavailable (${e}).`;
  }
}

function worldLine(bot) {
  const island = getIsland();
  const here = botCell(bot);
  const parts = [];
  for (const def of PLACE_DEFS) {
    const p = island?.places?.[def.id];
    if (!p) continue;
    const bridge = island.bridges?.[def.id];
    parts.push(`${def.title} [${def.id}] at ${posStr({ x: p.x, y: p.y, z: p.z })}, ${Math.round(Math.hypot(p.x - here.x, p.z - here.z))} blocks away${bridge ? " (bridge started)" : ""}`);
  }
  const spawners = spawnerList("#bot").map((sp) => {
    const ready = Object.values(sp.loot ?? {}).reduce((n, v) => n + Math.floor(v), 0);
    return `${sp.kind} x${sp.n} at (${sp.key}) holding ${ready} items`;
  });
  const loot = spawnerWorth();
  if (loot.coins >= 20) spawners.push(`TOTAL ${loot.items} items waiting, worth about ${loot.coins} coins right now: spawner with action sell (no position) sells it all from here`);
  return `Other islands (floor y=${island?.origin?.y ?? 64}; go_to walks there once a bridge exists, build_bridge makes one): ${parts.join("; ") || "none yet"}. Armor worn: ${armorText(bot)}. Your spawners: ${spawners.join("; ") || "none"}.`;
}

function missions(bot) {
  const { result } = checkMissions(bot);
  const lines = result.open.map((m) => `- ${m.title} [${m.progress}] ${m.how} Reward ${m.coins} coins.`);
  return `Coins: ${coins("#bot")}. ${contractsText(result.contracts, result.overtime)}\nMissions finished ${result.done}/${result.total}. They can be done in any order; the reward is paid by the game the moment the check passes.\n${lines.join("\n") || "All missions are done."}`;
}

// ---------- shelter: a routine in code, because a model placing 70 blocks one by one gets it wrong ----------

const isNight = () => {
  const t = world.getTimeOfDay();
  return t >= 12500 && t < 23500;
};
export const solidAt = (bot, pos) => {
  const id = typeAt(bot, pos);
  return short(id) !== "air" && !isLiquidId(id) && !isReplaceableId(id);
};

/** The cells of a hut with a 3x3 room whose floor-level corner (lowest x and z of the 5x5 footprint) is `corner`. */
function shelterCells(corner) {
  const floor = [];
  const walls = [];
  const roof = [];
  const ring = [];
  for (let dx = 0; dx < 5; dx++) {
    for (let dz = 0; dz < 5; dz++) {
      const x = corner.x + dx;
      const z = corner.z + dz;
      floor.push({ x, y: corner.y, z });
      roof.push({ x, y: corner.y + 3, z });
      const edge = dx === 0 || dx === 4 || dz === 0 || dz === 4;
      if (!edge) continue;
      const cornerCell = (dx === 0 || dx === 4) && (dz === 0 || dz === 4);
      ring.push({ x, z, cornerCell, out: { x: x + (dx === 0 ? -1 : dx === 4 ? 1 : 0), z: z + (dz === 0 ? -1 : dz === 4 ? 1 : 0) } });
      walls.push({ x, y: corner.y + 1, z }, { x, y: corner.y + 2, z });
    }
  }
  return { floor, walls, roof, ring, inside: { x: corner.x + 2, y: corner.y + 1, z: corner.z + 2 } };
}

/** Place `item` at every listed empty position, in whatever order has something to attach to. */
async function buildCells(bot, item, cells) {
  let left = cells.filter((p) => !solidAt(bot, p));
  let placed = 0;
  let lastError = "";
  for (let round = 0; round < 6 && left.length > 0; round++) {
    const before = left.length;
    // Nearest first, so the bot is not walking back and forth.
    const here = botCell(bot);
    left.sort((a, b) => dist(a, here) - dist(b, here));
    const next = [];
    for (const pos of left) {
      if (countItem(bot, item) < 1) return { placed, left: left.filter((p) => !solidAt(bot, p)), error: `ran out of ${item}` };
      try {
        await placeOne(bot, item, pos, false);
        placed++;
      } catch (e) {
        if (!(e instanceof ActionError) || !bot.isValid) throw e;
        if (/Stopped by the player/.test(e.message)) throw e;
        lastError = e.message;
        next.push(pos);
      }
    }
    left = next.filter((p) => !solidAt(bot, p));
    if (left.length === before) break;
  }
  return { placed, left, error: left.length ? lastError : "" };
}

/**
 * Build a small stone hut: 5x5 footprint, 3x3 room, 2 high inside, full roof,
 * one doorway. There is no door: take_shelter closes the doorway with two
 * blocks from the inside and leave_shelter opens it again.
 */
async function buildShelter(bot, args) {
  const island = getIsland();
  const item = typeof args.item === "string" ? short(args.item) : "cobblestone";
  const corner = toPos(args);
  const cells = shelterCells(corner);
  const room = [];
  for (let dx = 1; dx <= 3; dx++) for (let dz = 1; dz <= 3; dz++) for (let dy = 1; dy <= 2; dy++) room.push({ x: corner.x + dx, y: corner.y + dy, z: corner.z + dz });
  const inTheWay = [...room, ...cells.walls, ...cells.roof].filter((p) => solidAt(bot, p) && short(typeAt(bot, p)) !== item);
  if (inTheWay.length > 0) fail(`The site is not clear: ${short(typeAt(bot, inTheWay[0]))} at ${posStr(inTheWay[0])}${inTheWay.length > 1 ? ` and ${inTheWay.length - 1} more blocks` : ""} is in the way. Pick an empty 5x5 area (x ${corner.x}..${corner.x + 4}, z ${corner.z}..${corner.z + 4}, with ${corner.y} as the floor level), next to the island so it can be reached.`);
  const liquids = [...room, ...cells.floor, ...cells.walls].filter((p) => isLiquidId(typeAt(bot, p)));
  if (liquids.length > 0) fail(`There is ${short(typeAt(bot, liquids[0]))} at ${posStr(liquids[0])} inside that area. Choose a site away from the generator and any water.`);
  const need = [...cells.floor, ...cells.walls, ...cells.roof].filter((p) => !solidAt(bot, p)).length - 2;
  const have = countItem(bot, item);
  if (have < need) fail(`This shelter needs about ${need} ${item} and you have ${have}. Get ${need - have} more first (harvest_generator with deposit false, or take it from the chest).`);

  // The doorway: a wall cell whose outside has ground to stand on, nearest to where the bot is now.
  const here = botCell(bot);
  const doorways = cells.ring
    .filter((c) => !c.cornerCell)
    .filter((c) => {
      const out = { x: c.out.x, y: corner.y, z: c.out.z };
      return solidAt(bot, out) && !solidAt(bot, add(out, 0, 1, 0)) && !solidAt(bot, add(out, 0, 2, 0));
    })
    .sort((a, b) => dist({ x: a.x, y: here.y, z: a.z }, here) - dist({ x: b.x, y: here.y, z: b.z }, here));
  const doorway = doorways[0] ?? cells.ring.filter((c) => !c.cornerCell).sort((a, b) => dist({ x: a.x, y: here.y, z: a.z }, here) - dist({ x: b.x, y: here.y, z: b.z }, here))[0];
  const door = [{ x: doorway.x, y: corner.y + 1, z: doorway.z }, { x: doorway.x, y: corner.y + 2, z: doorway.z }];
  const isDoor = (p) => door.some((d) => samePos(d, p));

  const report = [];
  for (const [name, list] of [["floor", cells.floor], ["walls", cells.walls.filter((p) => !isDoor(p))], ["roof", cells.roof]]) {
    const result = await buildCells(bot, item, list);
    report.push(`${name}: ${list.length - result.left.length}/${list.length} in place${result.left.length ? ` (${result.left.length} missing, first at ${posStr(result.left[0])}: ${result.error})` : ""}`);
    if (result.left.length > 0 && name === "floor") break; // nothing can stand on a missing floor
  }
  const missing = [...cells.floor, ...cells.walls.filter((p) => !isDoor(p)), ...cells.roof].filter((p) => !solidAt(bot, p));
  if (missing.length === 0) {
    island.shelter = { corner, inside: cells.inside, door, item };
    setProp("skyai:island", island);
  }
  const torch = countItem(bot, "torch") > 0 ? " You have torches: place one inside." : " It is dark inside until a torch is placed there.";
  return `${report.join("; ")}.\n${missing.length === 0 ? `SHELTER COMPLETE and recorded: room centre ${posStr(cells.inside)}, doorway at ${posStr(door[0])}. Use take_shelter to go in and close it, leave_shelter to come out.${torch}` : `NOT FINISHED: ${missing.length} blocks are missing. Fix the cause and call build_shelter again with the same corner; it only places what is missing.`}`;
}

function shelterOrFail() {
  const shelter = getIsland()?.shelter;
  if (!shelter) fail("No shelter is recorded. Build one with build_shelter first.");
  return shelter;
}

const insideShelter = (bot, shelter) => {
  const c = botCell(bot);
  return Math.abs(c.x - shelter.inside.x) <= 1 && Math.abs(c.z - shelter.inside.z) <= 1 && Math.abs(c.y - shelter.inside.y) <= 1;
};

/** Walk into the shelter and close the doorway behind you. */
async function takeShelter(bot) {
  const shelter = shelterOrFail();
  const item = shelter.item ?? "cobblestone";
  const closed = shelter.door.every((p) => solidAt(bot, p));
  if (insideShelter(bot, shelter) && closed) return "You are already inside the closed shelter.";
  if (!insideShelter(bot, shelter)) {
    if (closed) for (const p of shelter.door) await mineOne(bot, p, true);
    const spot = shelter.inside;
    // All the way to the middle of the room, so nothing of you is left in the doorway.
    await walkTo(bot, (c) => c.x === spot.x && c.z === spot.z && c.y === spot.y, spot, `Cannot walk into the shelter at ${posStr(spot)}. Check the doorway at ${posStr(shelter.door[0])} with observe.`);
  } else {
    const spot = shelter.inside;
    const c = botCell(bot);
    if (c.x !== spot.x || c.z !== spot.z) await walkTo(bot, (cell) => cell.x === spot.x && cell.z === spot.z && cell.y === spot.y, spot, "Cannot reach the middle of the shelter.");
  }
  if (countItem(bot, item) < 2) return `You are inside, but the doorway at ${posStr(shelter.door[0])} is OPEN: you need 2 ${item} to close it and have ${countItem(bot, item)}.`;
  for (const p of shelter.door) if (!solidAt(bot, p)) await placeOne(bot, item, p, false);
  const sealed = shelter.door.every((p) => solidAt(bot, p));
  return sealed ? "You are inside the shelter and the doorway is closed. Monsters cannot reach you. Chests, the crafting table and the furnace within reach still work from here." : `You are inside, but the doorway at ${posStr(shelter.door[0])} could not be closed.`;
}

/** Open the doorway and step out. */
async function leaveShelter(bot) {
  const shelter = shelterOrFail();
  for (const p of [...shelter.door].reverse()) if (solidAt(bot, p)) await mineOne(bot, p, true, true);
  const open = shelter.door.every((p) => !solidAt(bot, p));
  return open ? `The doorway at ${posStr(shelter.door[0])} is open.${isNight() ? " It is still night: monsters may be outside." : ""}` : "The doorway could not be opened.";
}

/** Wait inside until morning, watching health. */
async function waitForDay(bot) {
  // With a bed, the night is over in seconds instead of minutes.
  const bed = getIsland()?.bed;
  if (bed && isNight() && short(typeAt(bot, bed)) === "bed") {
    try {
      return await EXTRA_ACTIONS.sleep_in_bed(bot, {});
    } catch (e) {
      if (!(e instanceof ActionError) || !bot.isValid || /Stopped by the player/.test(e.message)) throw e;
      addNews(`Tried the bed first: ${e.message}`);
    }
  }
  let waited = 0;
  const healthBefore = attribute(bot, "minecraft:health");
  while (isNight() && waited < 2400) {
    await sleep(40);
    waited += 40;
    if (!bot.isValid) fail("You died while waiting.");
    if ((attribute(bot, "minecraft:health") ?? 20) < (healthBefore ?? 20) - 4) return `Stopped waiting after ${Math.round(waited / 20)}s: you are being hurt (health ${attribute(bot, "minecraft:health")}/20). Deal with it.`;
  }
  return isNight() ? `Waited ${Math.round(waited / 20)}s; it is still night. Call wait_for_day again.` : `It is day now (waited ${Math.round(waited / 20)}s).`;
}

/** One line on how safe things are right now, for observe. */
function safetyLine(bot) {
  const t = world.getTimeOfDay();
  const phase = t >= 12500 && t < 23500 ? "NIGHT (monsters spawn in the dark)" : t >= 11000 && t < 12500 ? "DUSK (night in under a minute and a half)" : "day";
  const shelter = getIsland()?.shelter;
  let monsters = 0;
  try {
    monsters = bot.dimension.getEntities({ location: bot.location, maxDistance: 24, families: ["monster"] }).length;
  } catch {
    // unknown
  }
  let where = "no shelter built yet";
  if (shelter) where = insideShelter(bot, shelter) ? (shelter.door.every((p) => solidAt(bot, p)) ? "you are inside the closed shelter" : "you are inside the shelter with the doorway OPEN") : `shelter at ${posStr(shelter.inside)}, you are outside`;
  const sword = listInventory(bot).some((e) => /_sword$/.test(e.id));
  let armor = 0;
  try {
    const eq = bot.getComponent("minecraft:equippable");
    for (const [, slot] of ARMOR_SLOTS) if (eq?.getEquipment(slot)) armor++;
  } catch {
    // unknown
  }
  let torches = 0;
  const c = botCell(bot);
  for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) for (let dy = -2; dy <= 3; dy++) if (short(typeAt(bot, add(c, dx, dy, dz))) === "torch") torches++;
  const bed = getIsland()?.bed;
  const hasBed = bed && short(typeAt(bot, bed)) === "bed";
  // Fit to keep working outside after dark: armed. Armor and light make it safer, not possible.
  const fit = sword;
  return `Safety: ${phase}; ${where}; ${monsters} monsters within 24 blocks; ${sword ? "you have a sword" : "you have NO sword"}; ${armor} armor pieces worn; ${torches} torches within 8 blocks; ${hasBed ? `bed at ${posStr(bed)} (wait_for_day or sleep_in_bed skips the night in seconds)` : "no bed"}. Night work: ${fit ? `FIT (you are armed: keep working near home${armor < 2 && torches < 2 ? "; armor and torches would make it safer, get them soon" : ""})` : "NOT fit: you have no sword. Craft one now (stone_sword = 2 cobblestone + 1 stick, wooden_sword = 2 planks + 1 stick), then get on with work"}.`;
}

/**
 * The recorded main chest must be a chest. If it was broken or moved, adopt
 * the one the AI named "main chest", or else the nearest chest to home.
 */
export function ensureMainChest(bot) {
  const island = getIsland();
  if (!island) return undefined;
  const isChest = (p) => p && /chest$|barrel$/.test(short(typeAt(bot, p)));
  if (isChest(island.chest)) return island.chest;
  let found = isChest(island.marks?.["main chest"]) ? island.marks["main chest"] : undefined;
  if (!found) {
    const home = island.spawn;
    for (let dx = -12; dx <= 12; dx++) {
      for (let dz = -12; dz <= 12; dz++) {
        for (let dy = -3; dy <= 6; dy++) {
          const p = add(home, dx, dy, dz);
          if (isChest(p) && (!found || dist(p, home) < dist(found, home))) found = p;
        }
      }
    }
  }
  if (!found) return undefined;
  island.chest = found;
  if (island.marks) delete island.marks["main chest"];
  setProp("skyai:island", island);
  addNews(`The main chest is now the chest at ${posStr(found)} (the old one is gone). bank, kit and the Stores line use it.`);
  return found;
}

/**
 * Where a player should come back to life: solid ground, room to stand, and no
 * liquid beside it. Moves the recorded spawn point if the old one went bad.
 */
export function ensureSafeSpawn(bot) {
  const island = getIsland();
  if (!island) return;
  const safe = (p) => {
    if (!solidAt(bot, add(p, 0, -1, 0)) || solidAt(bot, p) || solidAt(bot, add(p, 0, 1, 0))) return false;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) if (isLiquidId(typeAt(bot, add(p, dx, dy, dz)))) return false;
    // Ground on at least three sides, so a first step cannot be off an edge.
    let ground = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (solidAt(bot, add(p, dx, -1, dz))) ground++;
    return ground >= 3;
  };
  if (safe(island.spawn)) return;
  const near = island.chest ?? island.spawn;
  let best;
  for (let dx = -10; dx <= 10; dx++) {
    for (let dz = -10; dz <= 10; dz++) {
      for (let dy = -2; dy <= 3; dy++) {
        const p = add(near, dx, dy, dz);
        if (safe(p) && (!best || dist(p, near) < dist(best, near))) best = p;
      }
    }
  }
  if (!best) return;
  island.spawn = best;
  setProp("skyai:island", island);
  try {
    bot.setSpawnPoint({ dimension: bot.dimension, x: best.x, y: best.y, z: best.z });
    bot.dimension.runCommand(`setworldspawn ${best.x} ${best.y} ${best.z}`);
  } catch {
    // the record is what the respawn code uses
  }
  addNews(`Your respawn point was beside water or lava; it is now ${posStr(best)}, on safe ground.`);
}

/** Maintenance and self-repair: mend the generator basin; with `ground`, also give the home island its floor back. */
async function repairHome(bot, args) {
  const island = getIsland();
  if (!island?.generator) fail("No generator is recorded.");
  const fixed = await repairGenerator(bot.dimension, island.generator);
  const ground = args.ground === true ? refillHome(bot.dimension, island) : 0;
  await sleep(60);
  ensureSafeSpawn(bot);
  return `Generator: ${fixed} blocks put right. Home ground: ${ground} blocks restored. Leaking now: ${generatorLeaks(bot.dimension, island.generator)}.`;
}

/**
 * Maintenance only: build the world out as if two months had passed (see timeskip.js),
 * move what was in the old main chest into the new one, and move the AI's player in.
 */
async function timeskipAction(bot, args) {
  const before = getIsland();
  const oldChest = before?.chest;
  const result = await timeskip(getBotName(), typeof args.only === "string" ? args.only : undefined);
  const moved = [];
  if (!args.only) {
    const island = getIsland();
    try {
      const from = oldChest ? bot.dimension.getBlock(oldChest)?.getComponent("minecraft:inventory")?.container : undefined;
      const targets = [island.chest, ...(island.estate?.storehouse?.chests ?? [])].map((p) => bot.dimension.getBlock(p)?.getComponent("minecraft:inventory")?.container).filter(Boolean);
      for (let i = 0; from && i < from.size; i++) {
        let item = from.getItem(i);
        if (!item) continue;
        for (const to of targets) {
          item = to.addItem(item);
          if (!item) break;
        }
        from.setItem(i, item);
        moved.push(1);
      }
    } catch {
      // the old chest stays as it is
    }
    // Bring the animals in with the AI's player standing in the pasture, so the place is loaded and stays so.
    let herd = 0;
    try {
      const p = island.estate?.pasture?.at;
      if (p) {
        bot.teleport({ x: p.x + 0.5, y: p.y, z: p.z + 0.5 });
        await sleep(60);
        herd = spawnHerd(bot.dimension, island.estate);
        await sleep(40);
      }
    } catch {
      // no animals this time
    }
    result.herd = herd;
    const s = island.spawn;
    try {
      bot.setSpawnPoint({ dimension: bot.dimension, x: s.x, y: s.y, z: s.z });
      bot.dimension.runCommand(`setworldspawn ${s.x} ${s.y} ${s.z}`);
      bot.teleport({ x: s.x + 0.5, y: s.y, z: s.z + 0.5 });
    } catch {
      // it will walk
    }
  }
  return JSON.stringify({ ...result, movedStacks: moved.length });
}

/** Maintenance only: put items straight into the AI's pockets (the server owner handing it something). */
function giveAction(bot, args) {
  const item = short(String(args.item ?? ""));
  const n = Math.max(1, Math.min(640, Number(args.count) || 1));
  giveItem(bot, item, n);
  return `Given ${item} x${n}.`;
}

/** Maintenance only: bring the herd into the pasture pens (again), and say what creatures are near. */
function herdAction(bot, args) {
  const errors = [];
  const count = args.count === true ? 0 : spawnHerd(bot.dimension, getIsland()?.estate, errors);
  const near = {};
  for (const e of bot.dimension.getEntities({ location: bot.location, maxDistance: 40 })) near[short(e.typeId)] = (near[short(e.typeId)] ?? 0) + 1;
  return JSON.stringify({ spawned: count, errors, near });
}

/** Maintenance only (not offered to the AI): every non-air block in a box, as compressed runs. */
function scan(bot, args) {
  const a = toPos(args.from);
  const b = toPos(args.to);
  const byType = new Map();
  for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) {
    for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) {
      for (let z = Math.min(a.z, b.z); z <= Math.max(a.z, b.z); z++) {
        let block;
        try {
          block = bot.dimension.getBlock({ x, y, z });
        } catch {
          continue;
        }
        if (!block || block.isAir) continue;
        const name = describeBlock(block);
        if (!byType.has(name)) byType.set(name, []);
        byType.get(name).push({ x, y, z });
      }
    }
  }
  return [...byType].map(([name, list]) => `${name} [${list.length}]: ${compressPositions(list)}`).join("\n") || "nothing but air";
}

const ACTIONS = {
  observe, move_to: moveTo, come_to_player: comeToPlayer, mine_block: mine, place_block: place, look_in_chest: lookInChest,
  take_from_chest: takeFromChest, put_in_chest: putInChest, craft, harvest_generator: harvestGenerator, wait, say,
  remember_place: rememberPlace, give_to_player: giveToPlayer, emergency_sapling: emergencySapling,
  build_shelter: buildShelter, take_shelter: takeShelter, leave_shelter: leaveShelter, wait_for_day: waitForDay, use_item_on: useItemOn, fill_bucket: fillBucket, eat, smelt, attack, missions, scan, repair_home: repairHome, timeskip: timeskipAction, herd: herdAction, give: giveAction,
};

/** A short machine-readable class for a failure, so the same wall is recognised the second time. */
function failureKind(message) {
  const m = String(message);
  if (/no walkable path|Cannot get within reach|Got stuck while walking|Cannot walk|no walkable way/i.test(m)) return "no_path";
  if (/You have no |Not enough|You only have|needs? .* in your inventory|ran out of|have none/.test(m)) return "missing_item";
  if (/needs a crafting table|needs a furnace|needs a hoe|needs water|No bed within reach|need a pickaxe/i.test(m)) return "missing_station_or_tool";
  if (/already occupied|not clear|in the way|has no solid block next to it|must be empty/.test(m)) return "bad_position";
  if (/Trading Post|costs .* coins|not on the shelf|does not (buy|sell)/.test(m)) return "trade";
  if (/No such entity|could not land a hit|Cannot get close enough/.test(m)) return "target";
  if (/Stopped by the player|interrupted/.test(m)) return "interrupted";
  if (/died|dead and respawning/i.test(m)) return "death";
  if (/No known recipe|not a valid item|cannot be smelted|Unknown action|must be/.test(m)) return "bad_request";
  return "other";
}

/** What the action did to the pockets, in one line. */
function changeLine(before, bot) {
  try {
    const { gained, lost } = diffText(before, inventoryTotals(bot));
    if (gained.length + lost.length === 0) return "Changed: nothing in your inventory.";
    return `Changed: ${[...gained.map((g) => "+" + g), ...lost.map((l) => "-" + l)].join(", ")}.`;
  } catch {
    return "";
  }
}

// Actions that only look: no inventory line is added to their result.
const READ_ONLY_ACTIONS = new Set(["missions", "market", "scan", "look_in_chest", "wait", "wait_for_day"]);

// Actions that must not be delayed or padded by the reflexes.
const NO_REFLEX = new Set(["observe", "say", "eat", "attack", "take_shelter", "missions", "market", "auction", "spawner", "bank", "scan", "repair_home", "timeskip", "herd", "give"]);

/**
 * Run one action. Always resolves to { ok, text } or, for risky actions,
 * { ok: false, needsApproval: "what the bot wants to do" }.
 */
export async function runAction(method, args) {
  if (method === "ping") {
    let extra = {};
    try {
      const b = peekBot();
      if (b) {
        const result = evaluateMissions(b, "#bot", true, { trees: cachedTrees(b) });
        const jobs = availableJobs(result);
        extra = { coins: coins("#bot"), missions: missionsText(result, 5), progress: progressScore("#bot"), jobs, nextJob: jobs[0] ?? null };
      }
    } catch {
      // only for the web page
    }
    return { ok: true, text: "pong", island: getIsland() ?? null, night: isNight(), players: world.getAllPlayers().filter((p) => !isBot(p)).map((p) => p.name), ...extra };
  }
  if (method === "config") {
    if (args.name) setBotName(args.name);
    getBot();
    return { ok: true, text: `Bot name: ${getBotName()}` };
  }
  const handler = ACTIONS[method] ?? EXTRA_ACTIONS[method] ?? ROUTINE_ACTIONS[method];
  if (!handler) return { ok: false, text: `Unknown action "${method}".` };
  let bot;
  setBusy(true);
  /** What happened around the action itself: armor put on, a meal, places reached, missions finished. */
  const aside = () => {
    const lines = [];
    try {
      const b = getBot();
      const worn = wearBestArmor(b);
      if (worn.length) lines.push(`(You put on: ${worn.join(", ")}.)`);
      lines.push(...checkMissions(b).news);
    } catch {
      // dead, or no island yet
    }
    return lines;
  };
  try {
    bot = getBot();
    try {
      ensureMainChest(bot);
      // A leaking generator floods home with water and lava: mend it before anything else.
      const g = getIsland()?.generator;
      if (g && method !== "repair_home" && generatorLeaks(bot.dimension, g)) {
        const n = await repairGenerator(bot.dimension, g);
        ensureSafeSpawn(bot);
        addNews(`The generator was leaking water or lava; its walls were rebuilt (${n} blocks). Check the area with observe before walking there: liquid that already escaped takes a little while to drain.`);
      }
    } catch {
      // never let upkeep stop the action
    }
    const before = takeNews();
    const out = scrambleOut(bot);
    if (out) before.push(out);
    if (!NO_REFLEX.has(method)) {
      const ate = await eatIfHungry(bot);
      if (ate) before.push(ate);
    }
    const pockets = inventoryTotals(bot);
    const text = await handler(bot, args ?? {});
    const news = before.concat(takeNews(), method === "observe" || method === "missions" ? [] : aside());
    saveInventory();
    const quiet = method === "observe" || method === "say" || READ_ONLY_ACTIONS.has(method);
    const tail = method === "observe" || method === "say" ? "" : (quiet ? "" : "\n" + changeLine(pockets, getBot())) + "\n" + statusLine(getBot());
    return { ok: true, text: (news.length ? news.join("\n") + "\n" : "") + text + tail };
  } catch (e) {
    try {
      if (bot && bot.isValid) bot.stopMoving();
    } catch {
      // ignore
    }
    if (e instanceof ApprovalNeeded) return { ok: false, needsApproval: e.message, text: "" };
    const news = takeNews().concat(aside());
    const prefix = news.length ? news.join("\n") + "\n" : "";
    let tail = "";
    try {
      tail = "\n" + statusLine(getBot());
    } catch {
      // dead or no island
    }
    if (e instanceof ActionError) return { ok: false, kind: failureKind(e.message), text: `${prefix}FAILED (${failureKind(e.message)}): ${e.message}${tail}` };
    return { ok: false, text: `${prefix}The action "${method}" was interrupted (${e}).${tail}` };
  } finally {
    setBusy(false);
  }
}
