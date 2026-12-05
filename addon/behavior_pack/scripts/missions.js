// Missions: goals with a check that code reads from the world (never the
// AI's own say-so) and a coin reward paid the moment the check passes.
// Each player, and the AI, has their own progress.
import { world, EquipmentSlot } from "@minecraft/server";
import { account, addCoins, markDirty, stat } from "./ledger.js";
import { spawnersOwned } from "./spawners.js";
import { labelOf } from "./labels.js";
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

  // The long game: what there is to do once the first thirty are behind you.
  { id: "ironclad", title: "Ironclad", how: "Wear iron armor (or better) in all four slots.", coins: 150, check: (c) => n(c.ironWorn, 4) },
  { id: "arsenal", title: "Arsenal", how: "Own a bow, a shield and 32 arrows.", coins: 80, check: (c) => n(Math.min(c.have("bow"), 1) + Math.min(c.have("shield") + c.shieldWorn, 1) + (c.have("arrow") >= 32 ? 1 : 0), 3) },
  { id: "granary", title: "Granary", how: "Hold 64 pieces of food (pockets plus the main chest).", coins: 100, check: (c) => n(FOOD.concat(["cooked_chicken", "cooked_beef", "beetroot"]).reduce((sum, f) => sum + c.have(f), 0), 64) },
  { id: "harvest100", title: "Four seasons", how: "Harvest 100 ripe crops from your farm.", coins: 150, bot: true, check: (c) => n(c.stat("harvested"), 100) },
  { id: "orchard", title: "Orchard", how: "Have 5 saplings planted and growing at home.", coins: 60, bot: true, check: (c) => (c.trees ? n(c.trees.planted, 5) : [false, "?"]) },
  { id: "everywhere", title: "Seven islands", how: "Stand on every island: market, sand, forest, frost, mine, jungle, mushroom.", coins: 150, check: (c) => n(["market", "sand", "forest", "frost", "mine", "jungle", "mushroom"].filter((id) => c.reached(id)).length, 7) },
  { id: "fields", title: "Greener pastures", how: "Reach the Farm Fields, south-west of home (build_bridge with place fields).", coins: 60, check: (c) => flag(c.reached("fields")) },
  { id: "fieldfarm", title: "Breaking ground", how: "Lay out a farm on the Farm Fields (farm with action make beside the pond there).", coins: 80, bot: true, check: (c) => flag(c.farmOnFields) },
  { id: "seedbank", title: "Seed bank", how: "Hold 32 seeds and Seed Mixes in all (pockets plus the main chest). Bone meal on a grass block grows grass; breaking it gives them: farm with action forage.", coins: 80, check: (c) => n(c.haveWhere((id) => /_seeds$|_seed_mix$/.test(id)), 32) },
  { id: "hunter50", title: "Night watch", how: "Kill 50 monsters.", coins: 150, check: (c) => n(c.stat("kills"), 50) },
  { id: "hunter150", title: "Scourge of the night", how: "Kill 150 monsters.", coins: 300, check: (c) => n(c.stat("kills"), 150) },
  { id: "spawners10", title: "Factory floor", how: "Own 10 placed spawners (stacked counts).", coins: 250, check: (c) => n(c.spawners, 10) },
  { id: "spawners25", title: "Magnate", how: "Own 25 placed spawners.", coins: 600, check: (c) => n(c.spawners, 25) },
  { id: "golem", title: "Iron works", how: "Own an iron golem spawner.", coins: 400, check: (c) => n(c.golems, 1) },
  { id: "builder", title: "Master builder", how: "Place 2000 blocks with build_structure and build_bridge (harvest_generator with deposit false gives the cobblestone).", coins: 250, bot: true, anytime: true, check: (c) => n(c.stat("placed"), 2000) },
  { id: "towers4", title: "Skyline", how: "Finish 4 towers.", coins: 250, bot: true, check: (c) => n(builds(c, "tower"), 4) },
  { id: "diamond", title: "Diamond edge", how: "Own a diamond pickaxe.", coins: 200, check: (c) => n(c.have("diamond_pickaxe"), 1) },
  { id: "contracts10", title: "Reliable", how: "Complete 10 daily contracts.", coins: 150, check: (c) => n(c.stat("contracts"), 10) },
  { id: "contracts40", title: "Pillar of the market", how: "Complete 40 daily contracts.", coins: 500, check: (c) => n(c.stat("contracts"), 40) },
  { id: "rich5k", title: "Fortune", how: "Earn 5000 coins in total.", coins: 300, check: (c) => n(c.earned, 5000) },
  { id: "engineer", title: "Engineer", how: "Build an automatic machine yourself with build_machine (a sugar cane or bamboo farm, or an auto-smelter). read_manual redstone first.", coins: 300, bot: true, check: (c) => n(c.machinesBuilt, 1) },
  { id: "automation", title: "Automation", how: "Build 3 automatic machines yourself.", coins: 800, bot: true, check: (c) => n(c.machinesBuilt, 3) },
  // For a player who already has a castle.
  { id: "legend_coins", title: "Dynasty", how: "Earn 100000 coins in total.", coins: 2500, anytime: true, check: (c) => n(c.earned, 100000) },
  { id: "legend_kills", title: "Warden of the sky", how: "Kill 1000 monsters.", coins: 1500, check: (c) => n(c.stat("kills"), 1000) },
  { id: "legend_spawners", title: "Industrial age", how: "Own 60 placed spawners (stacked counts).", coins: 2000, check: (c) => n(c.spawners, 60) },
  { id: "legend_harvest", title: "Breadbasket", how: "Harvest 10000 ripe crops.", coins: 1500, bot: true, anytime: true, check: (c) => n(c.stat("harvested"), 10000) },
  { id: "legend_builder", title: "Architect", how: "Place 30000 blocks with build_structure and build_bridge: a village outside the gate, a second ring of walls, whatever you want to exist.", coins: 2000, bot: true, anytime: true, check: (c) => n(c.stat("placed"), 30000) },
  { id: "legend_contracts", title: "Institution", how: "Complete 300 daily contracts.", coins: 1500, anytime: true, check: (c) => n(c.stat("contracts"), 300) },
  { id: "rich20k", title: "Empire", how: "Earn 20000 coins in total (sell spawner loot, cobblestone, crops, whatever is in demand).", coins: 1000, anytime: true, check: (c) => n(c.earned, 20000) },
];

// Daily contracts: three small paid jobs, new every day, measured from the counters the game keeps.
// `human` marks the ones a human player's counters can measure too.
const CONTRACTS = [
  { id: "quarry", title: "Quarry order", how: "Harvest 128 cobblestone from the generator (harvest_generator).", stat: "cobble", need: 128, coins: 30 },
  { id: "trade", title: "Market day", how: "Sell 10 lots at the Trading Post or straight from spawners.", stat: "sold", need: 10, coins: 30, human: true },
  { id: "guard", title: "Night guard", how: "Kill 4 monsters.", stat: "kills", need: 4, coins: 45, human: true },
  { id: "reap", title: "Harvest time", how: "Harvest 12 ripe crops (farm with action tend).", stat: "harvested", need: 12, coins: 40 },
  { id: "raise", title: "Raise the walls", how: "Place 150 blocks with build_structure or build_bridge.", stat: "placed", need: 150, coins: 60 },
  { id: "timber", title: "Timber", how: "Cut 10 logs with chop_tree.", stat: "logs", need: 10, coins: 30 },
  { id: "forage", title: "Forager", how: "Break 20 wild grass plants (farm with action forage).", stat: "foraged", need: 20, coins: 30 },
  { id: "smelter", title: "Smelter", how: "Smelt 16 items in a furnace.", stat: "smelted", need: 16, coins: 30 },
  { id: "rounds", title: "Collection round", how: "Collect 60 items from your spawners (spawner with action collect).", stat: "loot", need: 60, coins: 35 },
  { id: "lamplighter", title: "Lamplighter", how: "Place 8 torches.", stat: "torches", need: 8, coins: 25, human: true },
];
const CONTRACTS_PER_DAY = 3;

const dayNumber = (now = Date.now()) => Math.floor(now / 86400000);

// When the day's three are done there is overtime: another three, at 60% pay, up to this many extra rounds.
const OVERTIME_ROUNDS = 4;
const OVERTIME_PAY = 0.6;

function todaysContracts(isBot, day, round = 0, avoid = []) {
  let pool = CONTRACTS.filter((c) => isBot || c.human);
  const fresh = pool.filter((c) => !avoid.includes(c.id));
  if (fresh.length >= CONTRACTS_PER_DAY) pool = fresh; // overtime does not repeat the round just finished
  let seed = ((day * 2654435761) ^ (round * 40503)) >>> 0;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const left = [...pool];
  const out = [];
  while (out.length < Math.min(CONTRACTS_PER_DAY, pool.length)) out.push(left.splice(Math.floor(random() * left.length), 1)[0]);
  return out;
}

/** Check today's contracts for one player, paying the ones just finished. Returns { completed: [text], open: [...] }. */
function evaluateContracts(player, key, isBot) {
  const a = account(key);
  const day = dayNumber();
  const start = (round, avoid) => {
    const set = todaysContracts(isBot, day, round, avoid);
    a.contracts = { day, round, ids: set.map((c) => c.id), base: Object.fromEntries(set.map((c) => [c.id, stat(key, c.stat)])), done: [] };
    markDirty();
  };
  // A new day: progress counts from where each counter stands now.
  if (a.contracts?.day !== day || !Array.isArray(a.contracts.ids)) start(0, []);
  const completed = [];
  const open = [];
  const pay = (c) => (a.contracts.round > 0 ? Math.max(5, Math.round(c.coins * OVERTIME_PAY)) : c.coins);
  for (const id of a.contracts.ids) {
    const c = CONTRACTS.find((x) => x.id === id);
    if (!c || a.contracts.done.includes(c.id)) continue;
    const progress = Math.max(0, stat(key, c.stat) - (a.contracts.base[c.id] ?? 0));
    if (progress >= c.need) {
      a.contracts.done.push(c.id);
      a.stats.contracts = (a.stats.contracts ?? 0) + 1;
      markDirty();
      const balance = addCoins(key, pay(c));
      completed.push(`contract "${c.title}" (+${pay(c)} coins, balance ${balance})`);
      try {
        world.sendMessage(`§6Contract done:§r ${player.name} finished "${c.title}" §e+${pay(c)} coins`);
      } catch {
        // chat is best effort
      }
    } else {
      open.push({ id: c.id, title: c.title, how: c.how, coins: pay(c), progress: `${progress}/${c.need}` });
    }
  }
  // All done: overtime, so there is always paid work.
  if (open.length === 0 && a.contracts.round < OVERTIME_ROUNDS) {
    start(a.contracts.round + 1, a.contracts.ids);
    for (const id of a.contracts.ids) {
      const c = CONTRACTS.find((x) => x.id === id);
      open.push({ id: c.id, title: c.title, how: c.how, coins: pay(c), progress: `0/${c.need}` });
    }
  }
  return { completed, open, overtime: a.contracts.round > 0 };
}

export function contractsText(open, overtime = false) {
  if (open.length === 0) return "Today's contracts: all done, overtime included. New ones tomorrow.";
  return `Today's contracts (${overtime ? "overtime round: the day's three are done, these pay a little less" : "new every day, paid on the spot"}):\n` + open.map((c) => `- ${c.title} [${c.progress}] ${c.how} Pays ${c.coins} coins.`).join("\n");
}

/**
 * One number that only goes up when something real was achieved: coins earned,
 * missions and contracts finished, and every counted unit of work. Used to
 * tell an agent that is busy from one that is getting somewhere.
 */
export function progressScore(key) {
  const a = account(key);
  let score = a.earned + 50 * a.done.length;
  for (const name of ["kills", "sold", "harvested", "placed", "cobble", "logs", "foraged", "smelted", "loot", "torches", "contracts", "bought", "spawners_placed", "slept"]) score += a.stats[name] ?? 0;
  return score + a.reached.length * 20;
}

/** Every mission that is not one of the open-ended ones: what a long-established player has behind them. */
export const ESTABLISHED = () => MISSIONS.filter((m) => !/^legend_|^engineer$|^automation$/.test(m.id)).map((m) => m.id);

function containerCount(container, predicate) {
  let total = 0;
  if (!container) return 0;
  for (let i = 0; i < container.size; i++) {
    const item = container.getItem(i);
    if (item && predicate(labelOf(item))) total += item.amount;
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
  let ironWorn = 0;
  let shieldWorn = 0;
  try {
    const eq = player.getComponent("minecraft:equippable");
    for (const slot of [EquipmentSlot.Head, EquipmentSlot.Chest, EquipmentSlot.Legs, EquipmentSlot.Feet]) {
      const item = eq?.getEquipment(slot);
      if (!item) continue;
      worn++;
      if (/^minecraft:(iron|diamond|netherite)_/.test(item.typeId)) ironWorn++;
    }
    if (eq?.getEquipment(EquipmentSlot.Offhand)?.typeId === "minecraft:shield") shieldWorn = 1;
  } catch {
    // unknown
  }
  const haveWhere = (predicate) => containerCount(own, predicate) + containerCount(chest, predicate);
  return {
    island: isl,
    trees: extra?.trees,
    earned: a.earned,
    spawners: spawnersOwned(key),
    golems: spawnersOwned(key, "iron_golem"),
    machinesBuilt: Object.values(isl?.machines ?? {}).filter((m) => m.by === "bot").length,
    farmOnFields: Boolean(isl?.farm?.water && isl?.places?.fields && Math.abs(isl.farm.water.x - isl.places.fields.x) <= 10 && Math.abs(isl.farm.water.z - isl.places.fields.z) <= 10),
    worn,
    ironWorn,
    shieldWorn,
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
      open.push({ id: m.id, title: m.title, how: m.how, coins: m.coins, progress, anytime: Boolean(m.anytime) });
    }
  }
  const contracts = evaluateContracts(player, key, isBot);
  completed.push(...contracts.completed);
  return { completed, open, contracts: contracts.open, overtime: contracts.overtime, done: a.done.length, total: MISSIONS.filter((m) => isBot || !m.bot).length };
}

/** A short text of the next few missions. */
export function missionsText(result, count = 4) {
  const lines = result.open.slice(0, count).map((m) => `- ${m.title} [${m.progress}] ${m.how} Reward ${m.coins} coins.`);
  const more = result.open.length - Math.min(count, result.open.length);
  return `${contractsText(result.contracts ?? [], result.overtime)}\nMissions finished ${result.done}/${result.total}.${lines.length ? "\n" + lines.join("\n") : " All done!"}${more > 0 ? `\n(${more} more after these.)` : ""}`;
}

/** Record that a player stood on a place for the first time. Returns the place title, or "". */
export function noteReached(key, place) {
  const a = account(key);
  if (!place || a.reached.includes(place.id)) return "";
  a.reached.push(place.id);
  markDirty();
  return place.title;
}
