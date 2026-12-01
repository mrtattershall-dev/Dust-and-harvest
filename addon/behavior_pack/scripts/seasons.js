// Seasons in the game. The year turns with the world's own day count. Wild
// grass sometimes drops the current season's Seed Mix; a mix planted on
// farmland becomes one random crop from that season's pool; and planted crops
// grow faster, slower or not at all depending on the season. All the numbers
// and rules live in farmconfig.js.
import { world, system, BlockPermutation, ItemStack } from "@minecraft/server";
import { isBot } from "./bot.js";
import {
  CROPS, cropByBlock, dropsMix, nextStage, rating, rollMix, SEASON_DAYS, SEASON_NAMES, seasonForDay, seasonSummary, title, MIX_POOLS,
} from "./farmconfig.js";
import { getProp, setProp, short } from "./util.js";

const GRASS = new Set(["short_grass", "tall_grass", "fern", "large_fern"]);
export const isWildGrass = (id) => GRASS.has(short(id));
const MIX_ITEM = "minecraft:paper"; // a seed packet

function today() {
  try {
    return world.getDay();
  } catch {
    return 0;
  }
}

/** { name: "spring", title: "Spring", day (1-based within the season), daysLeft, next } */
export function seasonNow() {
  const day = today();
  const name = seasonForDay(day);
  const within = day % SEASON_DAYS;
  return { name, title: title(name), day: within + 1, daysLeft: SEASON_DAYS - within, next: title(SEASON_NAMES[(SEASON_NAMES.indexOf(name) + 1) % 4]) };
}

export function seasonText() {
  const s = seasonNow();
  return `Season: ${s.title}, day ${s.day} of ${SEASON_DAYS} (${s.next} in ${s.daysLeft} days). Crops now: ${seasonSummary(s.name)}. Wild grass can drop a ${s.title} Seed Mix (plants as one of: ${Object.keys(MIX_POOLS[s.name]).join(", ")}).`;
}

// ---------- the Seed Mix item ----------

export const mixName = (season) => `${season}_seed_mix`;
export const seasonFromMixName = (name) => SEASON_NAMES.find((s) => mixName(s) === String(name));

export function mixStack(season, amount = 1) {
  const stack = new ItemStack(MIX_ITEM, amount);
  stack.nameTag = `§a${title(season)} Seed Mix`;
  stack.setLore([`§7mix: ${season}`, "§7Use on farmland: grows one random", `§7${season} crop. Its harvest gives that`, "§7crop's own seeds."]);
  return stack;
}

/** The season of a Seed Mix item, or undefined if the item is not one. */
export function mixSeasonOf(stack) {
  if (!stack || stack.typeId !== MIX_ITEM) return undefined;
  try {
    const season = stack.getLore().find((l) => l.includes("mix: "))?.split("mix: ")[1]?.trim();
    return SEASON_NAMES.includes(season) ? season : undefined;
  } catch {
    return undefined;
  }
}

/** What one broken wild grass plant gives right now: a Seed Mix stack or undefined. */
export function grassFind() {
  const season = seasonNow().name;
  return dropsMix(season) ? mixStack(season, 1) : undefined;
}

// ---------- planted crops: a record of where they are, and the seasonal growth engine ----------

const PROP = "skyai:crops";
let crops; // "x,y,z" -> stage at the last check
const record = () => (crops ??= getProp(PROP, {}));
let dirty = false;
const keyOf = (p) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;

export function registerCrop(pos) {
  const key = keyOf(pos);
  if (key in record()) return;
  record()[key] = -1; // stage not seen yet
  dirty = true;
}

export const cropCount = () => Object.keys(record()).length;

/**
 * Plant a Seed Mix in the air block above farmland: it becomes one random crop
 * from that mix's season. Returns the crop name, or undefined if nothing could grow there.
 */
export function plantMix(dimension, pos, season) {
  let block;
  try {
    block = dimension.getBlock(pos);
    if (!block?.isAir || short(dimension.getBlock({ x: pos.x, y: pos.y - 1, z: pos.z })?.typeId ?? "") !== "farmland") return undefined;
  } catch {
    return undefined;
  }
  const crop = rollMix(season);
  block.setType("minecraft:" + CROPS[crop].block);
  registerCrop(pos);
  return crop;
}

function growthTick() {
  const season = seasonNow().name;
  const overworld = world.getDimension("overworld");
  for (const key of Object.keys(record())) {
    const [x, y, z] = key.split(",").map(Number);
    let block;
    try {
      block = overworld.getBlock({ x, y, z });
    } catch {
      block = undefined;
    }
    if (!block) continue; // not loaded: leave it for later
    const crop = cropByBlock(short(block.typeId));
    if (!crop) {
      delete record()[key];
      dirty = true;
      continue;
    }
    let stage;
    try {
      stage = block.permutation.getState("growth");
    } catch {
      continue;
    }
    if (typeof stage !== "number") continue;
    const last = record()[key] >= 0 ? record()[key] : undefined;
    const want = Math.max(0, Math.min(7, nextStage(crop, season, stage, last)));
    if (want !== stage) {
      try {
        block.setPermutation(BlockPermutation.resolve(block.typeId, { ...block.permutation.getAllStates(), growth: want }));
      } catch {
        // leave it as it is
      }
    }
    if (record()[key] !== want) {
      record()[key] = want;
      dirty = true;
    }
  }
  if (dirty) {
    dirty = false;
    setProp(PROP, record());
  }
}

/** For tests and the console: run the growth engine once, now. */
export const runGrowthTick = growthTick;

function give(player, stack) {
  const overflow = player.getComponent("minecraft:inventory")?.container?.addItem(stack);
  if (overflow) player.dimension.spawnItem(overflow, player.location);
}

export function startSeasons(getBotPlayer) {
  // Humans: wild grass they break may drop the season's Seed Mix where it stood. (The AI's own breaking is handled in its mining code.)
  world.afterEvents.playerBreakBlock.subscribe((event) => {
    try {
      if (isBot(event.player) || !isWildGrass(event.brokenBlockPermutation.type.id)) return;
      const found = grassFind();
      if (!found) return;
      const l = event.block.location;
      event.block.dimension.spawnItem(found, { x: l.x + 0.5, y: l.y + 0.3, z: l.z + 0.5 });
    } catch {
      // no drop
    }
  });

  // Humans: crops they plant are recorded so the seasons apply to them.
  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    try {
      if (!isBot(event.player) && cropByBlock(short(event.block.typeId))) registerCrop(event.block.location);
    } catch {
      // not recorded
    }
  });

  // Humans: using a Seed Mix on farmland plants one random crop of that mix's season.
  const lastUse = new Map();
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (isBot(player)) return;
      const season = mixSeasonOf(event.itemStack);
      if (!season) return;
      if (short(event.block.typeId) !== "farmland") return;
      event.cancel = true;
      const now = system.currentTick;
      if (now - (lastUse.get(player.name) ?? -99) < 4) return;
      lastUse.set(player.name, now);
      const above = { x: event.block.location.x, y: event.block.location.y + 1, z: event.block.location.z };
      system.run(() => {
        try {
          const container = player.getComponent("minecraft:inventory").container;
          const slot = player.selectedSlotIndex;
          const stack = container.getItem(slot);
          if (mixSeasonOf(stack) !== season) return;
          const crop = plantMix(player.dimension, above, season);
          if (!crop) return;
          if (stack.amount <= 1) container.setItem(slot, undefined);
          else {
            stack.amount -= 1;
            container.setItem(slot, stack);
          }
          const r = rating(crop, seasonNow().name);
          player.sendMessage(`§aThe ${title(season)} mix sprouted: ${crop}.§r ${r === "good" ? "It loves this season." : r === "ok" ? "It grows normally now." : r === "slow" ? "It grows slowly in this season." : "It will not grow until the season changes."}`);
        } catch {
          // nothing planted
        }
      });
    } catch {
      // ignore
    }
  });

  // The growth engine and the turn of the season.
  system.runInterval(() => {
    try {
      growthTick();
    } catch {
      // keep going
    }
  }, 600);
  let last = seasonNow().name;
  system.runInterval(() => {
    try {
      const now = seasonNow();
      if (now.name === last) return;
      last = now.name;
      world.sendMessage(`§a${now.title} has come. ${seasonText()}`);
    } catch {
      // keep going
    }
  }, 200);

  // Server console only: "scriptevent skyai:mix <season> <amount> [player name]" hands out Seed Mixes
  // (to the AI's player when no name is given); "scriptevent skyai:grow" runs the growth engine once.
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.sourceType !== "Server") return;
      if (event.id === "skyai:grow") {
        growthTick();
        console.warn(`[SkyAI] growth engine ran: ${cropCount()} crops on record, season ${seasonNow().name}`);
        return;
      }
      if (event.id !== "skyai:mix") return;
      const [season, amount, ...who] = event.message.trim().split(/\s+/);
      if (!SEASON_NAMES.includes(season)) return console.warn(`[SkyAI] season must be one of ${SEASON_NAMES.join(", ")}`);
      const name = who.join(" ");
      const target = name ? world.getAllPlayers().find((p) => p.name === name) : getBotPlayer();
      if (!target) return console.warn("[SkyAI] no such player online");
      give(target, mixStack(season, Math.max(1, Math.min(64, Number(amount) || 1))));
      console.warn(`[SkyAI] gave ${amount || 1} ${season} seed mix`);
    } catch (e) {
      console.warn(`[SkyAI] ${e}`);
    }
  });
}
