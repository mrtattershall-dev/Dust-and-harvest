// Bigger jobs done as routines in code, because a model placing hundreds of
// blocks one call at a time gets them wrong: bridges to other islands,
// buildings from plans, lighting, a Nether portal, sleeping, and trading.
// Every block is still placed by the AI's player from its own inventory.
import { system, world, Direction } from "@minecraft/server";
import { nearbyBlock, placeOne, solidAt, typeAt } from "./actions.js";
import { blueprint, KINDS, outsideOf, portalPlan, SIDES } from "./blueprints.js";
import { botCell, countItem, getIsland, holdItem, walkTo } from "./bot.js";
import { bump, coins } from "./ledger.js";
import { auctionBuy, auctionList, auctionText, buy, priceText, sell } from "./market.js";
import { getBotName } from "./bot.js";
import { findPlace, PLACE_DEFS } from "./places.js";
import { describe, giveSpawners, kindOfStack, registerSpawner, removeSpawner, sellLoot, SPAWNER_KINDS, spawnerAt, spawnerList, stackSpawner, takeLoot } from "./spawners.js";
import { sellPrice } from "./market.js";
import { approach, container, countLabel, giveItem, listInventory, removeWhere } from "./bot.js";
import { MACHINE_KINDS, machinePlan, PART_SOURCES, partsText, placeMachine } from "./machines.js";
import { addNews } from "./bot.js";
import { add, dist, fail, posStr, setProp, short, sleep, toPos, ActionError } from "./util.js";

const BUDGET_TICKS = 4400; // stay well inside the backend's 5-minute wait for one action

function saveIsland(change) {
  // Read the record fresh: other code may have saved it while this action was running.
  const island = getIsland();
  change(island);
  setProp("skyai:island", island);
  return island;
}

/**
 * Place every missing cell, lowest layer first and nearest first within a
 * layer. Cells that cannot be placed yet are retried after their neighbours.
 * Returns { placed, missing: [cells], error, outOf, timeUp }.
 */
async function placeCells(bot, item, cells, started, afterLayer) {
  const need = (c) => !solidAt(bot, c);
  const heights = [...new Set(cells.map((c) => c.y))].sort((a, b) => a - b);
  let placed = 0;
  let error = "";
  const result = (extra) => ({ placed, missing: cells.filter(need), error, ...extra });
  for (const y of heights) {
    let layer = cells.filter((c) => c.y === y && need(c));
    for (let pass = 0; pass < 4 && layer.length > 0; pass++) {
      const before = layer.length;
      const later = [];
      while (layer.length > 0) {
        if (system.currentTick - started > BUDGET_TICKS) return result({ timeUp: true });
        const here = botCell(bot);
        let pick = 0;
        for (let i = 1; i < layer.length; i++) if (dist(layer[i], here) < dist(layer[pick], here)) pick = i;
        const cell = layer.splice(pick, 1)[0];
        const using = cell.use ?? item;
        if (countItem(bot, using) < 1) {
          if (cell.use) continue; // optional material (glass): leave the opening
          return result({ outOf: item });
        }
        try {
          await placeOne(bot, using, cell, false);
          placed++;
          bump("#bot", "placed");
        } catch (e) {
          if (!(e instanceof ActionError) || !bot.isValid || /Stopped by the player/.test(e.message)) throw e;
          error = e.message;
          later.push(cell);
          await sleep(1); // a failed search for a way must not be followed by another in the same tick
        }
      }
      layer = later.filter(need);
      if (layer.length === before) break;
    }
    if (afterLayer) await afterLayer(y);
  }
  return result({});
}

// ---------- bridges ----------

/** The cells of a flat path from one column to another: along the longer axis first, then the other. */
export function lineCells(from, to, y, width) {
  const cells = [];
  const xFirst = Math.abs(to.x - from.x) >= Math.abs(to.z - from.z);
  let x = from.x;
  let z = from.z;
  const lane = (axis) => {
    cells.push({ x, y, z });
    if (width >= 2) cells.push(axis === "x" ? { x, y, z: z + 1 } : { x: x + 1, y, z });
  };
  const walk = (axis) => {
    const goal = axis === "x" ? to.x : to.z;
    while ((axis === "x" ? x : z) !== goal) {
      if (axis === "x") x += Math.sign(goal - x);
      else z += Math.sign(goal - z);
      lane(axis);
    }
  };
  walk(xFirst ? "x" : "z");
  walk(xFirst ? "z" : "x");
  return cells;
}

/** Build (or carry on building) a flat bridge toward a place or a position. */
async function buildBridge(bot, args) {
  const started = system.currentTick;
  const item = typeof args.item === "string" ? short(args.item) : "cobblestone";
  const width = Number(args.width) >= 2 ? 2 : 1;
  const here = botCell(bot);
  const island = getIsland();
  let name;
  let target;
  if (typeof args.place === "string" && args.place) {
    const place = findPlace(args.place);
    if (!place) fail(`No place called "${args.place}". Places: ${PLACE_DEFS.map((d) => d.id).join(", ")}.`);
    name = place.id;
    // Aim at the nearest point of the island's top.
    const reach = Math.max(0, place.half - 1);
    target = { x: Math.max(place.x - reach, Math.min(place.x + reach, here.x)), y: place.y, z: Math.max(place.z - reach, Math.min(place.z + reach, here.z)) };
  } else {
    if (![args.x, args.z].every((v) => typeof v === "number")) fail("build_bridge needs a place name, or x and z of where the bridge should end.");
    target = { x: Math.floor(args.x), y: typeof args.y === "number" ? Math.floor(args.y) : here.y - 1, z: Math.floor(args.z) };
    name = `${target.x},${target.z}`;
  }
  // Carrying on with a bridge that was started earlier keeps its original line.
  const saved = island.bridges?.[name];
  let from;
  if (saved && saved.y === target.y) {
    from = saved.from;
    target = saved.to;
  } else {
    if (here.y - 1 !== target.y) fail(`Bridges are flat. The target floor is at y=${target.y} but you are standing on y=${here.y - 1}. Start from a floor at y=${target.y}.`);
    if (!solidAt(bot, add(here, 0, -1, 0))) fail("Stand on solid ground at the spot the bridge should start from.");
    from = { x: here.x, z: here.z };
    saveIsland((isl) => {
      isl.bridges = { ...(isl.bridges ?? {}), [name]: { from, to: target, y: target.y, width } };
    });
  }
  const cells = lineCells(from, target, target.y, saved?.width ?? width);
  const todo = cells.filter((c) => !solidAt(bot, c));
  if (todo.length === 0) return `The bridge to ${name} is complete: ${cells.length} cells from ${posStr({ ...from, y: target.y })} to ${posStr(target)}. Walk across with go_to or move_to.`;
  const have = countItem(bot, item);
  if (have < 1) fail(`You have no ${item}. This bridge still needs ${todo.length}.`);
  const result = await placeCells(bot, item, cells, started);
  const left = result.missing.length;
  const end = cells.filter((c) => solidAt(bot, c)).pop();
  const why = left === 0 ? "" : result.outOf ? ` Ran out of ${item}: bring ${left} more.` : result.timeUp ? " Time for one call ran out: call build_bridge again with the same target to carry on." : ` Stopped: ${result.error}`;
  return `Placed ${result.placed} ${item}. ${left === 0 ? `BRIDGE COMPLETE to ${posStr(target)}.` : `Bridge reaches ${end ? posStr(end) : "its start"}; ${left} cells to go.`}${why}`;
}

// ---------- buildings from plans ----------

async function buildStructure(bot, args) {
  const started = system.currentTick;
  const island = getIsland();
  const builds = island.builds ?? {};
  let name = String(args.name ?? "").replace(/[^A-Za-z0-9 _-]/g, "").trim().slice(0, 30);
  let record = name ? builds[name] : undefined;
  if (!record) {
    const kind = String(args.kind ?? "");
    if (!KINDS.includes(kind)) fail(`build_structure needs a kind: ${KINDS.join(", ")}.${name ? ` There is no building named "${name}" yet; known: ${Object.keys(builds).join(", ") || "none"}.` : ""}`);
    const origin = toPos(args);
    if (!name) {
      let i = 1;
      while (builds[`${kind} ${i}`]) i++;
      name = `${kind} ${i}`;
    }
    record = { kind, origin, item: typeof args.item === "string" ? short(args.item) : "cobblestone", width: args.width, length: args.length, height: args.height, done: false };
    // The door goes on a side that has ground outside it (the nearest such side), so the building can be walked into.
    const size = blueprint(kind, origin, record);
    const here = botCell(bot);
    const sides = SIDES.map((side) => {
      const out = outsideOf(side, origin, size.w, size.l);
      return { side, out, ground: solidAt(bot, out) && !solidAt(bot, add(out, 0, 1, 0)) && !solidAt(bot, add(out, 0, 2, 0)) };
    }).sort((a, b) => Number(b.ground) - Number(a.ground) || dist(a.out, here) - dist(b.out, here));
    record.door = SIDES.includes(args.door) ? args.door : sides[0].side;
  }
  const plan = blueprint(record.kind, record.origin, record);
  const item = record.item;
  const isNew = !builds[name];
  if (isNew) {
    // The space the building will stand in must be empty, or it would bury things.
    const planned = new Set(plan.cells.map((c) => `${c.x},${c.y},${c.z}`));
    const blocked = [];
    for (let x = record.origin.x; x < record.origin.x + plan.w; x++) {
      for (let z = record.origin.z; z < record.origin.z + plan.l; z++) {
        for (let y = record.origin.y + 1; y <= plan.top; y++) {
          const p = { x, y, z };
          if (solidAt(bot, p) && !(planned.has(`${x},${y},${z}`) && short(typeAt(bot, p)) === item)) blocked.push(p);
        }
      }
    }
    if (blocked.length > 0 && record.kind !== "wall" && record.kind !== "platform") {
      fail(`The site is not clear: ${short(typeAt(bot, blocked[0]))} at ${posStr(blocked[0])}${blocked.length > 1 ? ` and ${blocked.length - 1} more blocks` : ""} is in the way. This ${record.kind} covers x ${record.origin.x}..${record.origin.x + plan.w - 1}, z ${record.origin.z}..${record.origin.z + plan.l - 1}, from floor y=${record.origin.y} up to y=${plan.top}. Pick empty ground or clear it.`);
    }
    saveIsland((isl) => {
      isl.builds = { ...(isl.builds ?? {}), [name]: record };
    });
  }
  const needed = plan.cells.filter((c) => !c.use && !solidAt(bot, c)).length;
  if (needed > 0 && countItem(bot, item) < 1) fail(`"${name}" still needs ${needed} ${item} and you have none. Get more first (harvest_generator with deposit false, the chest, or the Trading Post).`);
  // Once the floor is down, stand inside: walls, stairs and roof are all designed to be placed from within.
  const interior = record.kind === "tower" || record.kind === "house" || record.kind === "hall";
  const middle = { x: record.origin.x + Math.floor(plan.w / 2), y: record.origin.y + 1, z: record.origin.z + Math.floor(plan.l / 2) };
  const insideNow = () => {
    const c = botCell(bot);
    return c.x > record.origin.x && c.x < record.origin.x + plan.w - 1 && c.z > record.origin.z && c.z < record.origin.z + plan.l - 1;
  };
  const stepInside = async (y) => {
    if (!interior || y !== record.origin.y || insideNow()) return;
    try {
      await walkTo(bot, (c) => Math.abs(c.x - middle.x) <= 1 && Math.abs(c.z - middle.z) <= 1 && c.y === middle.y, middle, "cannot get inside");
    } catch (e) {
      if (!(e instanceof ActionError) || !bot.isValid || /Stopped by the player/.test(e.message)) throw e;
    }
  };
  if (interior && !insideNow() && plan.cells.every((c) => c.y !== record.origin.y || solidAt(bot, c))) await stepInside(record.origin.y);
  const result = await placeCells(bot, item, plan.cells, started, stepInside);
  const missing = result.missing.filter((c) => !c.use);
  const windows = result.missing.filter((c) => c.use).length;
  const total = plan.cells.filter((c) => !c.use).length;
  if (missing.length === 0) {
    saveIsland((isl) => {
      if (isl.builds?.[name]) isl.builds[name].done = true;
    });
  }
  const head = `"${name}" (${record.kind}, ${plan.size}, corner ${posStr(record.origin)}): ${total - missing.length}/${total} blocks in place; placed ${result.placed} this call.`;
  if (missing.length === 0) {
    const door = plan.open[0] ? ` The doorway is at ${posStr(plan.open[0])}.` : "";
    return `${head}\nBUILDING COMPLETE.${door}${windows ? ` ${windows} window openings are empty: carry glass and call again to glaze them.` : ""} Light it with torches so nothing spawns inside.`;
  }
  const why = result.outOf ? `ran out of ${item}: ${missing.length} more needed` : result.timeUp ? "time for one call ran out" : `stuck at ${posStr(missing[0])}: ${result.error}`;
  return `${head}\nNOT FINISHED (${why}). Call build_structure again with name "${name}" to carry on; it only places what is missing.`;
}

// ---------- light ----------

/** Put torches on a grid over the ground around you, so monsters stop spawning there. */
async function lightArea(bot, args) {
  const radius = Math.max(3, Math.min(16, Number(args.radius) || 8));
  const have = countItem(bot, "torch");
  if (have < 1) fail("You have no torches. charcoal or coal + stick makes 4; the Trading Post sells 16 for 10 coins.");
  const here = botCell(bot);
  const spots = [];
  const mod = (v) => ((v % 5) + 5) % 5;
  for (let x = here.x - radius; x <= here.x + radius; x++) {
    for (let z = here.z - radius; z <= here.z + radius; z++) {
      if (mod(x) !== 0 || mod(z) !== 0) continue;
      for (let y = here.y + 3; y >= here.y - 4; y--) {
        if (!solidAt(bot, { x, y: y - 1, z }) || short(typeAt(bot, { x, y, z })) !== "air") continue;
        spots.push({ x, y, z });
        break;
      }
    }
  }
  const lit = (p) => {
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = -1; dy <= 1; dy++) if (short(typeAt(bot, add(p, dx, dy, dz))) === "torch") return true;
    return false;
  };
  let placed = 0;
  let skipped = 0;
  for (const spot of spots.sort((a, b) => dist(a, here) - dist(b, here))) {
    if (countItem(bot, "torch") < 1) break;
    if (lit(spot)) continue;
    try {
      await placeOne(bot, "torch", spot, false);
      placed++;
    } catch (e) {
      if (!(e instanceof ActionError) || !bot.isValid || /Stopped by the player/.test(e.message)) throw e;
      skipped++;
      await sleep(1);
    }
  }
  if (placed === 0 && skipped === 0) return `Nothing to do: every grid spot within ${radius} blocks already has a torch nearby.`;
  return `Placed ${placed} torches within ${radius} blocks${skipped ? ` (${skipped} spots could not be reached)` : ""}. Torches left: ${countItem(bot, "torch")}.`;
}

// ---------- Nether portal ----------

async function buildPortal(bot, args) {
  const started = system.currentTick;
  const origin = toPos(args);
  const plan = portalPlan(origin);
  const frame = [...plan.obsidian, ...plan.corners];
  const portalThere = () => plan.inside.some((p) => short(typeAt(bot, p)) === "portal");
  if (portalThere()) {
    saveIsland((isl) => {
      isl.portal = { origin, lit: true };
    });
    return `The portal at ${posStr(origin)} is already lit.`;
  }
  for (let dx = 0; dx < 4; dx++) if (!solidAt(bot, { x: origin.x + dx, y: origin.y, z: origin.z })) fail(`A portal needs floor under it: ${posStr({ x: origin.x + dx, y: origin.y, z: origin.z })} is empty. Give the corner with the lowest x, and y = the floor level; the frame runs 4 blocks along x.`);
  const blocked = plan.inside.filter((p) => solidAt(bot, p));
  if (blocked.length) fail(`The inside of the frame must be empty: ${short(typeAt(bot, blocked[0]))} is at ${posStr(blocked[0])}.`);
  const needObsidian = plan.obsidian.filter((p) => short(typeAt(bot, p)) !== "obsidian").length;
  if (countItem(bot, "obsidian") < needObsidian) fail(`The frame needs ${needObsidian} more obsidian and you have ${countItem(bot, "obsidian")}. The Sand Island chest holds 10; the Trading Post sells 2 for 30 coins.`);
  const needCorners = plan.corners.filter((p) => !solidAt(bot, p)).length;
  if (countItem(bot, "cobblestone") < needCorners) fail(`The frame's 4 corners are plain blocks: bring ${needCorners} cobblestone.`);
  if (countItem(bot, "flint_and_steel") < 1) fail("Lighting the portal needs flint_and_steel (1 iron_ingot + 1 flint, or 24 coins at the Trading Post). Get it before placing the frame.");

  // Bottom row first, then up both sides, then the top; each layer rests on the one below.
  const cells = frame.map((p) => ({ ...p, use: plan.obsidian.includes(p) ? "obsidian" : "cobblestone" }));
  for (const y of [...new Set(cells.map((c) => c.y))].sort((a, b) => a - b)) {
    // Corners first: the top row hangs from them.
    for (const cell of cells.filter((c) => c.y === y).sort((p, q) => Number(q.use === "cobblestone") - Number(p.use === "cobblestone"))) {
      if (solidAt(bot, cell)) continue;
      if (system.currentTick - started > BUDGET_TICKS) return "Time for one call ran out with the frame part built. Call build_portal again with the same corner.";
      await placeOne(bot, cell.use, cell, false);
    }
  }
  saveIsland((isl) => {
    isl.portal = { origin, lit: false };
  });
  const slot = holdItem(bot, "flint_and_steel");
  for (let attempt = 0; attempt < 3 && !portalThere(); attempt++) {
    bot.lookAtBlock(plan.light);
    await sleep(3);
    bot.useItemInSlotOnBlock(slot, plan.light, Direction.Up, { x: 0.5, y: 1, z: 0.5 });
    await sleep(15);
  }
  if (!portalThere()) return `The frame is complete at ${posStr(origin)} but it did NOT light. Check with observe that the 2x3 space inside is empty, then call build_portal again.`;
  saveIsland((isl) => {
    isl.portal = { origin, lit: true };
  });
  return `PORTAL LIT at ${posStr(origin)}: the frame is complete and the purple portal blocks are there. Do not walk into it yet: the Nether is a real, dangerous dimension and going through is not supported for you.`;
}

// ---------- sleeping ----------

const night = () => {
  const t = world.getTimeOfDay();
  return t >= 12500 && t < 23500;
};

async function sleepInBed(bot) {
  const recorded = getIsland()?.bed;
  const bed = nearbyBlock(bot, "bed") ?? (recorded && short(typeAt(bot, recorded)) === "bed" ? recorded : undefined);
  if (!bed) fail("No bed within reach. Place one first (place_block with item bed; it needs two free floor cells in a row). 3 wool + 3 planks craft one, or the Trading Post sells one for 30 coins.");
  if (!night()) fail("You can only sleep at night.");
  // A bed only lets you in from right beside it.
  await approach(bot, bed, [bed], 2.4);
  bot.lookAtBlock(bed);
  await sleep(2);
  try {
    bot.interactWithBlock(bed, Direction.Up);
  } catch {
    // checked below
  }
  let asleep = false;
  for (let t = 0; t < 2400; t += 10) {
    await sleep(10);
    if (!bot.isValid) fail("You died in bed.");
    if (bot.isSleeping) asleep = true;
    if (!night()) {
      if (asleep) bump("#bot", "slept");
      return asleep ? "You slept through the night. It is morning." : "It became day, but you were never actually asleep.";
    }
    if (!asleep && t >= 100) fail("Could not get into the bed (a monster may be too close, or the bed is blocked). Deal with that, or take_shelter instead.");
  }
  try {
    bot.stopInteracting();
  } catch {
    // ignore
  }
  return "You were in bed for 2 minutes but the night did not pass: another player is still awake. The night only skips when everyone online sleeps.";
}

// ---------- travel and trade ----------

async function goTo(bot, args) {
  const place = findPlace(args.place);
  if (!place) fail(`No place called "${args.place}". Places: ${PLACE_DEFS.map((d) => `${d.id} (${d.title})`).join(", ")}.`);
  const inside = (c) => Math.abs(c.x - place.x) <= place.half - 1 && Math.abs(c.z - place.z) <= place.half - 1 && Math.abs(c.y - place.y) <= 5;
  const target = { x: place.x, y: place.y + 1, z: place.z };
  const steps = await walkTo(bot, inside, target, `There is no walkable way to ${place.title} at ${posStr(target)} yet. Bridge to it first: stand at the edge nearest to it and use build_bridge with place "${place.id}".`);
  return `Walked ${steps} blocks. You are at ${place.title}: ${place.what}.`;
}

function market(bot) {
  return `Your balance: ${coins("#bot")} coins.\n${priceText()}\nTrading works only while you stand at the Trading Post (go_to market).`;
}

function sellAction(bot, args) {
  const r = sell(bot, "#bot", args.item, args.count);
  if (!r.ok) fail(r.text);
  return r.text;
}

function buyAction(bot, args) {
  const r = buy(bot, "#bot", args.item, args.count);
  if (!r.ok) fail(r.text);
  return r.text;
}

/** The auction house, where players list things for each other. */
function auction(bot, args) {
  const action = String(args.action ?? "browse");
  if (action === "browse") return `Your balance: ${coins("#bot")} coins.\n${auctionText("#bot")}\nListing, buying and taking back work only at the Trading Post.`;
  const r = action === "list" ? auctionList(bot, "#bot", getBotName(), args.item, args.count, args.price) : action === "buy" || action === "take_back" ? auctionBuy(bot, "#bot", args.id) : { ok: false, text: 'action must be "browse", "list", "buy" or "take_back".' };
  if (!r.ok) fail(r.text);
  return r.text;
}

// ---------- automatic machines ----------

/** Build a redstone farm or an auto-smelter from parts the AI carries. */
async function buildMachine(bot, args) {
  const kind = String(args.kind ?? "");
  if (!MACHINE_KINDS.includes(kind)) fail(`build_machine needs a kind: ${MACHINE_KINDS.join(", ")}. read_manual redstone explains each.`);
  const origin = toPos(args);
  const plan = machinePlan(kind, origin, args.length);
  const island = getIsland();
  let name = String(args.name ?? "").replace(/[^A-Za-z0-9 _-]/g, "").trim().slice(0, 30);
  if (!name) {
    let i = 1;
    while (island.machines?.[`${kind} ${i}`]) i++;
    name = `${kind} ${i}`;
  }
  if (island.machines?.[name]) fail(`There is already a machine called "${name}". Choose another name.`);
  // The site: solid ground under the whole footprint, nothing standing on it.
  const { x0, x1, z0, z1, top } = plan.size;
  for (let x = x0; x <= x1; x++) {
    for (let z = z0; z <= z1; z++) {
      if (!solidAt(bot, { x, y: origin.y, z })) fail(`The machine needs solid ground under all of it: ${posStr({ x, y: origin.y, z })} is not. It covers x ${x0}..${x1}, z ${z0}..${z1} on floor level y=${origin.y}. Lay a platform first (build_structure kind platform) or pick flat ground.`);
      for (let y = origin.y + 1; y <= top; y++) if (solidAt(bot, { x, y, z })) fail(`The site is not clear: ${short(typeAt(bot, { x, y, z }))} at ${posStr({ x, y, z })} is in the way. The machine covers x ${x0}..${x1}, z ${z0}..${z1}, up to y=${top}.`);
    }
  }
  // The parts: every one of them must be in the pockets.
  const missing = Object.entries(plan.parts).filter(([item, n]) => countLabel(bot, item) < n).map(([item, n]) => `${item} (have ${countLabel(bot, item)} of ${n}; ${PART_SOURCES[item] ?? "see the manual"})`);
  if (missing.length) fail(`This ${kind} needs: ${partsText(plan.parts)}.\nStill missing:\n- ${missing.join("\n- ")}`);
  await walkTo(bot, (c) => c.x >= x0 - 2 && c.x <= x1 + 2 && c.z >= z0 - 2 && c.z <= z1 + 2 && !(c.x >= x0 && c.x <= x1 && c.z >= z0 && c.z <= z1) && Math.abs(c.y - origin.y - 1) <= 1, { x: x0, y: origin.y + 1, z: z0 }, `Cannot walk up to the site at ${posStr(origin)}.`);
  for (const [item, n] of Object.entries(plan.parts)) removeWhere(bot, (id) => short(id) === item, n);
  if (plan.parts.water_bucket) giveItem(bot, "bucket", plan.parts.water_bucket);
  const placed = await placeMachine(bot.dimension, kind, plan, sleep);
  if (placed.failed.length) addNews(`Some parts of the machine could not be set: ${placed.failed.slice(0, 3).join("; ")}`);
  const fresh = getIsland();
  fresh.machines = { ...(fresh.machines ?? {}), [name]: { kind, origin, length: plan.L, chest: plan.chest, chests: plan.chests, by: "bot" } };
  setProp("skyai:island", fresh);
  if (kind === "auto_smelter") return `"${name}" is built at ${posStr(origin)}. Put what is to be smelted in the top chest at ${posStr(plan.chests.input)}, fuel in the side chest at ${posStr(plan.chests.fuel)}, and take the results from the chest at ${posStr(plan.chests.output)} (put_in_chest and take_from_chest). It runs by itself.`;
  return `"${name}" is built at ${posStr(origin)}: ${plan.L} plants, each with a piston to cut it and an observer to notice when it is tall. It needs nothing more from you. What it cuts floats to the chest at ${posStr(plan.chest)}: empty it with take_from_chest whenever you pass.`;
}

// ---------- spawners ----------

/** Spawners in the inventory by kind: { skeleton: [{ slot, amount }] }. */
function carriedSpawners(bot) {
  const c = container(bot);
  const out = {};
  for (let i = 0; i < c.size; i++) {
    const kind = kindOfStack(c.getItem(i));
    if (kind) (out[kind] ??= []).push({ slot: i, amount: c.getItem(i).amount });
  }
  return out;
}

function takeCarried(bot, slot, amount) {
  const c = container(bot);
  const stack = c.getItem(slot);
  if (stack.amount <= amount) c.setItem(slot, undefined);
  else {
    stack.amount -= amount;
    c.setItem(slot, stack);
  }
}

async function spawner(bot, args) {
  const action = String(args.action ?? "list");
  const kinds = Object.keys(SPAWNER_KINDS).join(", ");
  if (action === "list") {
    const mine = spawnerList("#bot");
    const carried = Object.entries(carriedSpawners(bot)).map(([kind, stacks]) => `${kind} x${stacks.reduce((n, s) => n + s.amount, 0)}`);
    return `Your placed spawners: ${mine.length ? "\n" + mine.map((sp) => "- " + describe(sp.key, sp)).join("\n") : "none."}\nIn your inventory, not placed: ${carried.join(", ") || "none"}.\nKinds sold at the Trading Post: ${Object.entries(SPAWNER_KINDS).map(([kind, def]) => `${kind}_spawner ${def.price}c`).join(", ")}.`;
  }
  // collect and sell work on every spawner of yours (or every one of a kind) when no position is given.
  if ((action === "collect" || action === "sell") && ![args.x, args.y, args.z].every((v) => typeof v === "number")) {
    const kind = args.kind ? String(args.kind).replace(/_spawner$/, "") : undefined;
    const mine = spawnerList("#bot").filter((sp) => !kind || sp.kind === kind);
    if (mine.length === 0) fail(`You have no ${kind ? kind + " " : ""}spawner placed. Use spawner with action list.`);
    const lines = [];
    for (const sp of mine) {
      try {
        lines.push(`${sp.kind} at (${sp.key}): ${await spawner(bot, { action, ...sp.pos })}`);
      } catch (e) {
        if (!(e instanceof ActionError) || !bot.isValid || /Stopped by the player/.test(e.message)) throw e;
        lines.push(`${sp.kind} at (${sp.key}): ${e.message}`);
      }
    }
    return lines.join("\n");
  }
  const pos = toPos(args);
  if (action === "place") {
    const kind = String(args.kind ?? "").replace(/_spawner$/, "");
    if (!SPAWNER_KINDS[kind]) fail(`spawner place needs a kind: ${kinds}.`);
    const stacks = carriedSpawners(bot)[kind];
    if (!stacks) fail(`You carry no ${kind} spawner. Buy one at the Trading Post (buy ${kind}_spawner).`);
    const there = spawnerAt(pos);
    if (there) {
      if (there.kind !== kind) fail(`The spawner at ${posStr(pos)} is a ${there.kind} spawner. Only the same kind stacks.`);
      if (there.owner !== "#bot") fail(`The spawner at ${posStr(pos)} belongs to ${there.ownerName}.`);
      await approach(bot, pos);
      const added = stackSpawner(pos, Math.min(stacks[0].amount, Math.max(1, Number(args.count) || 1)));
      if (added < 1) fail("That stack is full.");
      takeCarried(bot, stacks[0].slot, added);
      return `Stacked ${added}: ${describe(`${pos.x},${pos.y},${pos.z}`, spawnerAt(pos))}.`;
    }
    // Make the wanted kind the first spawner stack in the inventory, so it is the one that gets placed.
    const first = listInventory(bot).find((e) => short(e.id) === "mob_spawner");
    if (first && first.slot !== stacks[0].slot) container(bot).swapItems(first.slot, stacks[0].slot, container(bot));
    await placeOne(bot, "mob_spawner", pos, false);
    registerSpawner(pos, kind, "#bot", getBotName());
    bump("#bot", "spawners_placed");
    return `Placed: ${describe(`${pos.x},${pos.y},${pos.z}`, spawnerAt(pos))}. It makes drops by itself, even while you are away; come back to collect or sell them. Place more ${kind} spawners at the same position to stack them.`;
  }
  const sp = spawnerAt(pos);
  if (!sp) fail(`There is no spawner of yours at ${posStr(pos)}. Use spawner with action list.`);
  if (sp.owner !== "#bot") fail(`The spawner at ${posStr(pos)} belongs to ${sp.ownerName}.`);
  await approach(bot, pos);
  if (action === "collect") {
    const taken = takeLoot(pos);
    for (const [item, n] of taken) giveItem(bot, item, n);
    bump("#bot", "loot", taken.reduce((sum, [, n]) => sum + n, 0));
    return taken.length ? `Collected ${taken.map(([item, n]) => `${item} x${n}`).join(", ")}.` : "Nothing to collect yet: it has not made a whole item since last time.";
  }
  if (action === "sell") {
    const sold = sellLoot(pos, "#bot", sellPrice);
    if (!sold.coins) fail(`Not a full lot of anything the post buys yet. Inside: ${sold.unsold.join(", ") || "nothing"}.`);
    return `Sold ${sold.sold.join(", ")} straight from the spawner for ${sold.coins} coins. Balance: ${coins("#bot")} coins.${sold.unsold.length ? ` Left inside: ${sold.unsold.join(", ")}.` : ""}`;
  }
  if (action === "pick_up") {
    const loot = takeLoot(pos);
    const gone = removeSpawner(pos);
    bot.dimension.setBlockType(pos, "minecraft:air");
    giveSpawners(bot, gone.kind, gone.n);
    for (const [item, n] of loot) giveItem(bot, item, n);
    return `Picked up ${gone.kind} spawner x${gone.n}${loot.length ? ` and its loot (${loot.map(([item, n]) => `${item} x${n}`).join(", ")})` : ""}.`;
  }
  fail('action must be "list", "place", "collect", "sell" or "pick_up".');
}

export const EXTRA_ACTIONS = {
  build_bridge: buildBridge, build_structure: buildStructure, light_area: lightArea, build_portal: buildPortal,
  sleep_in_bed: sleepInBed, go_to: goTo, market, sell: sellAction, buy: buyAction, auction, spawner, build_machine: buildMachine,
};
