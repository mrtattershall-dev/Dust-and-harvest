// Missions: goals with a check that code reads from the world (never the
// AI's own say-so) and a coin reward paid the moment the check passes.
// Each player, and the AI, has their own progress.
import { world, EquipmentSlot } from "@minecraft/server";
import { account, addCoins, markDirty, stat } from "./ledger.js";
import { spawnersOwned } from "./spawners.js";
import { getProp, short } from "./util.js";

const island = () => getProp("skyai:island", undefined);
const n = (have, need) => [have >= need, `${Math.min(have, need)}/${need}`];
const flag = (ok) => [Boolean(ok), ok ? "done" : "not yet"];
const builds = (c, kind) => Object.values(c.island?.builds ?? {}).filter((b) => b.kind === kind && b.done).length;
const PICKS = ["stone_pickaxe", "iron_pickaxe", "golden_pickaxe", "diamond_pickaxe", "netherite_pickaxe"];
const FOOD = ["melon_slice", "bread", "wheat", "baked_potato", "carrot", "potato", "apple", "mushroom_stew", "sweet_berries"];

// `bot: true` marks missions that only the AI can earn, because the proof is something its own actions record.
const MISSIONS = [
  { id: "roots", title: "Put down roots", how: "Have 2 saplings planted and growing on the home island.", coins: 10, bot: true, check: (c) => (c.trees ? n(c.trees.planted, 2) : [false, "?"]) },
  { id: "tools", title: "Stone age", how: "Own a stone pickaxe (or better).", coins: 10, check: (c) => flag(PICKS.some((p) => c.have(p) > 0)) },
  { id: "stock", title: "Stockpile", how: "Hold 64 cobblestone (pockets plus the main chest).", coins: 15, check: (c) => n(c.have("cobblestone"), 64) },
  { id: "shelter", title: "A roof overhead", how: "Build a shelter (build_shelter).", coins: 25, bot: true, check: (c) => flag(c.island?.shelter) },
  { id: "sword", title: "Armed", how: "Own a sword.", coins: 10, check: (c) => flag(c.haveWhere((id) => id.endsWith("_sword")) > 0) },
  { id: "post", title: "Go to market", how: "Walk to the Trading Post (the stone bridge north of the home island).", coins: 10, check: (c) => flag(c.reached("market")) },
  { id: "sale", title: "First sale", how: "Sell anything at the Trading Post.", coins: 10, check: (c) => n(c.stat("sold"), 1) },
  { id: "light", title: "Let there be light", how: "Place 8 torches.", coins: 20, check: (c) => n(c.stat("torches"), 8) },
  { id: "rim", title: "Hold the line", how: "Finish a wall or rim around your ground (build_structure kind wall).", coins: 40, bot: true, check: (c) => n(builds(c, "wall"), 1) },
  { id: "food", title: "Green thumb", how: "Hold 8 pieces of food you grew or made.", coins: 25, check: (c) => n(FOOD.reduce((sum, f) => sum + c.have(f), 0), 8) },
  { id: "earn", title: "Merchant", how: "Earn 100 coins in total.", coins: 25, check: (c) => n(c.earned, 100) },
  { id: "sand", title: "Desert run", how: "Reach the Sand Island, 64 blocks west.", coins: 30, check: (c) => flag(c.reached("sand")) },
  { id: "forest", title: "Into the woods", how: "Reach Forest Isle, east of home.", coins: 40, check: (c) => flag(c.reached("forest")) },
  { id: "frost", title: "Cold feet", how: "Reach Frost Isle, south of home.", coins: 40, check: (c) => flag(c.reached("frost")) },
  { id: "mine", title: "Strike ore", how: "Reach Ore Rock, north beyond the Trading Post.", coins: 50, check: (c) => flag(c.reached("mine")) },
  { id: "iron", title: "Iron age", how: "Hold 8 iron ingots.", coins: 40, check: (c) => n(c.have("iron_ingot"), 8) },
  { id: "ironpick", title: "Better tools", how: "Own an iron pickaxe (or better).", coins: 30, check: (c) => flag(PICKS.slice(1).some((p) => c.have(p) > 0)) },
  { id: "armor", title: "Suit up", how: "Wear armor in all four slots.", coins: 80, check: (c) => n(c.worn, 4) },
  { id: "hunter", title: "Monster hunter", how: "Kill 5 monsters.", coins: 30, check: (c) => n(c.stat("kills"), 5) },
  { id: "bed", title: "Sweet dreams", how: "Sleep through a night in a bed.", coins: 40, check: (c) => n(c.stat("slept"), 1) },
  { id: "spawner", title: "Loot machine", how: "Buy a spawner at the Trading Post and place it.", coins: 60, check: (c) => n(c.spawners, 1) },
  { id: "tower", title: "Reach for the sky", how: "Finish a tower (build_structure kind tower).", coins: 100, bot: true, check: (c) => n(builds(c, "tower"), 1) },
  { id: "jungle", title: "Deep green", how: "Reach Jungle Isle, far to the south-east.", coins: 60, check: (c) => flag(c.reached("jungle")) },
  { id: "mushroom", title: "Spore country", how: "Reach Mushroom Isle, far to the south-west.", coins: 60, check: (c) => flag(c.reached("mushroom")) },
  { id: "hall", title: "Great hall", how: "Finish a hall (build_structure kind hall).", coins: 150, bot: true, check: (c) => n(builds(c, "hall"), 1) },
  { id: "slayer", title: "Slayer", how: "Kill 25 monsters.", coins: 80, check: (c) => n(c.stat("kills"), 25) },
  { id: "portal", title: "Gate to the Nether", how: "Build and light a Nether portal (build_portal).", coins: 200, bot: true, check: (c) => flag(c.island?.portal?.lit) },
  { id: "castle", title: "Castle", how: "Finish 2 towers, a hall and a wall.", coins: 300, bot: true, check: (c) => n(Math.min(builds(c, "tower"), 2) + Math.min(builds(c, "hall"), 1) + Math.min(builds(c, "wall"), 1), 4) },
  { id: "spawners", title: "Industrialist", how: "Own 5 placed spawners (stacked counts).", coins: 150, check: (c) => n(c.spawners, 5) },
  { id: "tycoon", title: "Tycoon", how: "Earn 1000 coins in total.", coins: 100, check: (c) => n(c.earned, 1000) },
];

function containerCount(container, predicate) {
  let total = 0;
  if (!container) return 0;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item && predicate(short(item.typeId))) total += item.amount;
  }
  return total;
}

function context(player, key, isBot, extra) {
  const isl = island();
  const a = account(key);
  const own = player.getComponent("minecraft:inventory")?.container;
  let chest;
  if (isBot && isl?.chest) {
    try {
      chest = player.dimension.getBlock(isl.chest)?.getComponent("minecraft:inventory")?.container;
    } catch {
      chest = undefined;
    }
  }
  let worn = 0;
  try {
    const eq = player.getComponent("minecraft:equippable");
    for (const slot of [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet]) if (eq?.getEquipment(slot)) worn++;
  } catch {
    // unknown
  }
  const haveWhere = (predicate) => containerCount(own, predicate) + containerCount(chest, predicate);
  return {
    island: isl,
    trees: extra?.trees,
    earned: a.earned,
    spawners: spawnersOwned(key),
    worn,
    haveWhere,
    have: (item) => haveWhere((id) => id === item),
    stat: (name) => stat(key, name),
    reached: (id) => a.reached.includes(id),
  };
}

/**
 * Check every unfinished mission for one player. Pays and announces the ones
 * that just passed. Returns { completed: [titles with reward], open: [...] }.
 */
export function evaluateMissions(player, key, isBot, extra) {
  const a = account(key);
  const c = context(player, key, isBot, extra);
  const completed = [];
  const open = [];
  for (const m of MISSIONS) {
    if (a.done.includes(m.id) || (m.bot && !isBot)) continue;
    let done = false;
    let progress = "?";
    try {
      [done, progress] = m.check(c);
    } catch {
      // a check that cannot be read counts as not done
    }
    if (done) {
      a.done.push(m.id);
      markDirty();
      const balance = addCoins(key, m.coins);
      completed.push(`${m.title} (+${m.coins} coins, balance ${balance})`);
      try {
        world.sendMessage(`§6Mission complete:§r ${player.name} finished "${m.title}" §e+${m.coins} coins`);
      } catch {
        // chat is best effort
      }
    } else {
      open.push({ id: m.id, title: m.title, how: m.how, coins: m.coins, progress });
    }
  }
  return { completed, open, done: a.done.length, total: MISSIONS.filter((m) => isBot || !m.bot).length };
}

/** A short text of the next few missions. */
export function missionsText(result, count = 4) {
  const lines = result.open.slice(0, count).map((m) => `- ${m.title} [${m.progress}] ${m.how} Reward ${m.coins} coins.`);
  const more = result.open.length - Math.min(count, result.open.length);
  return `Missions finished ${result.done}/${result.total}.${lines.length ? "\n" + lines.join("\n") : " All done!"}${more > 0 ? `\n(${more} more after these.)` : ""}`;
}

/** Record that a player stood on a place for the first time. Returns the place title, or "". */
export function noteReached(key, place) {
  const a = account(key);
  if (!place || a.reached.includes(place.id)) return "";
  a.reached.push(place.id);
  markDirty();
  return place.title;
}
