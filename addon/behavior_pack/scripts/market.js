// The Trading Post. Three ways to trade, used by humans (chat or the tap
// menu) and by the AI (its own actions) through the same functions:
//   - the shop: staples that are always there, plus a shelf that turns over
//     every hour with one item on sale;
//   - selling to the post: fixed prices per lot, with a few goods "in demand"
//     each hour that pay double;
//   - the auction house: players list items for each other at their own price.
import { ItemStack } from "@minecraft/server";
import { account, addCoins, bump, coins, markDirty } from "./ledger.js";
import { giveSpawners, kindFromItemName, SPAWNER_KINDS, spawnerItemName } from "./spawners.js";
import { getProp, setProp, short } from "./util.js";

// item -> [lot size, coins paid per lot]
const SELL = {
  cobblestone: [16, 2], stone: [16, 4], stone_bricks: [16, 6], glass: [8, 6], charcoal: [8, 6], coal: [8, 8],
  melon_slice: [16, 5], pumpkin: [4, 5], sugar_cane: [8, 5], cactus: [8, 5], wheat: [8, 8], bread: [4, 8],
  carrot: [8, 6], potato: [8, 6], red_mushroom: [8, 5], brown_mushroom: [8, 5], apple: [4, 6], bamboo: [16, 4],
  cocoa_beans: [8, 6], snowball: [16, 3], rotten_flesh: [8, 4], bone: [4, 6], string: [4, 6], gunpowder: [4, 10],
  spider_eye: [4, 6], arrow: [8, 4], ender_pearl: [1, 15], raw_iron: [4, 16], iron_ingot: [1, 6], raw_copper: [8, 8],
  copper_ingot: [8, 10], raw_gold: [1, 10], gold_ingot: [1, 12], redstone: [8, 8], lapis_lazuli: [8, 8], diamond: [1, 60],
  oak_log: [8, 5], birch_log: [8, 5], spruce_log: [8, 5], jungle_log: [8, 6],
  feather: [8, 4], chicken: [8, 6], beef: [8, 8], leather: [4, 8],
};

// Always on sale. item -> [lot size, coins charged per lot]
const STAPLES = {
  torch: [16, 10], coal: [4, 8], bone_meal: [8, 8], wheat_seeds: [4, 6], oak_sapling: [1, 10], dirt: [4, 10],
  iron_ingot: [1, 14], arrow: [16, 14], bed: [1, 30], bread: [4, 8],
  // Getting back on your feet after a death should never depend on luck: tools, weapons and armor are always here.
  stone_pickaxe: [1, 6], stone_sword: [1, 5], iron_pickaxe: [1, 45], iron_sword: [1, 30], bow: [1, 30], shield: [1, 30],
  iron_helmet: [1, 70], iron_chestplate: [1, 110], iron_leggings: [1, 100], iron_boots: [1, 60],
  // For machines.
  redstone: [8, 12], quartz: [4, 16],
};

// The shelf: a few of these are on sale each hour.
const SHELF = {
  carrot: [2, 8], potato: [2, 8], birch_sapling: [1, 15], spruce_sapling: [1, 15], jungle_sapling: [1, 15], cherry_sapling: [1, 20],
  grass_block: [1, 8], sand: [8, 8], gravel: [8, 8], glass: [8, 10], flint: [2, 6], feather: [4, 8],
  string: [4, 10], leather: [4, 12], white_wool: [3, 15], cooked_beef: [4, 12], diamond_pickaxe: [1, 400], diamond_sword: [1, 260],
  bucket: [1, 45], water_bucket: [1, 55], lava_bucket: [1, 150], obsidian: [2, 30],
  flint_and_steel: [1, 24], piston: [2, 30], observer: [2, 40], hopper: [1, 75], ender_pearl: [1, 40], golden_apple: [1, 80], diamond: [1, 120],
  chicken_spawn_egg: [1, 60], sheep_spawn_egg: [1, 70], cow_spawn_egg: [1, 80],
};

// Spawners are always on sale, one at a time: skeleton_spawner, zombie_spawner...
for (const [kind, def] of Object.entries(SPAWNER_KINDS)) STAPLES[spawnerItemName(kind)] = [1, def.price];

const CATEGORY = {
  Spawners: Object.keys(SPAWNER_KINDS).map(spawnerItemName),
  Building: ["dirt", "grass_block", "sand", "gravel", "glass", "obsidian", "torch", "bed"],
  Farming: ["wheat_seeds", "bone_meal", "carrot", "potato", "oak_sapling", "birch_sapling", "spruce_sapling", "jungle_sapling", "cherry_sapling", "chicken_spawn_egg", "sheep_spawn_egg", "cow_spawn_egg"],
  Gear: ["stone_pickaxe", "stone_sword", "iron_pickaxe", "iron_sword", "bow", "arrow", "shield", "iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots", "diamond_pickaxe", "diamond_sword", "iron_ingot", "bucket", "water_bucket", "lava_bucket", "flint_and_steel", "golden_apple"],
  Food: ["bread", "cooked_beef"],
  Materials: ["coal", "flint", "feather", "string", "leather", "white_wool", "redstone", "quartz", "piston", "observer", "hopper", "ender_pearl", "diamond"],
};

export const ROTATE_MINUTES = 60;
const SHELF_SIZE = 8;
const HOT_COUNT = 3;

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(list, count, random) {
  const pool = [...list];
  const out = [];
  while (out.length < count && pool.length > 0) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  return out;
}

let cached = { turn: -1 };

/** What the market looks like this hour. The same hour always gives the same market, so nothing has to be saved. */
export function rotation(now = Date.now()) {
  const turn = Math.floor(now / (ROTATE_MINUTES * 60000));
  if (cached.turn !== turn) {
    const random = seeded(turn * 2654435761);
    const shelf = pick(Object.keys(SHELF), SHELF_SIZE, random);
    const deal = shelf[Math.floor(random() * shelf.length)];
    const hot = pick(Object.keys(SELL), HOT_COUNT, random);
    cached = { turn, shelf, deal, hot };
  }
  return { ...cached, minutesLeft: Math.max(1, Math.ceil(((cached.turn + 1) * ROTATE_MINUTES * 60000 - now) / 60000)) };
}

/** [lot, coins paid] for selling an item right now, or undefined. Goods in demand pay double. */
export function sellPrice(item) {
  const s = short(item);
  const base = SELL[s];
  if (!base) return undefined;
  return rotation().hot.includes(s) ? [base[0], base[1] * 2] : base;
}

/** [lot, coins charged] for an item on sale right now, or undefined if the post does not have it this hour. */
export function buyPrice(item) {
  const s = short(item);
  if (STAPLES[s]) return STAPLES[s];
  const r = rotation();
  if (!SHELF[s] || !r.shelf.includes(s)) return undefined;
  return s === r.deal ? [SHELF[s][0], Math.max(1, Math.round(SHELF[s][1] * 0.7))] : SHELF[s];
}

const categoryOf = (item) => Object.keys(CATEGORY).find((c) => CATEGORY[c].includes(item)) ?? "Materials";

export function sellList() {
  const hot = rotation().hot;
  return Object.keys(SELL).map((item) => ({ item, lot: sellPrice(item)[0], coins: sellPrice(item)[1], hot: hot.includes(item) }));
}

export function buyList() {
  const r = rotation();
  return [...Object.keys(STAPLES), ...r.shelf].map((item) => ({ item, lot: buyPrice(item)[0], coins: buyPrice(item)[1], deal: item === r.deal, category: categoryOf(item) }));
}

export const categories = () => Object.keys(CATEGORY);

const line = (list) => list.map((e) => `${e.item} x${e.lot}=${e.coins}c${e.deal ? " (SALE)" : ""}${e.hot ? " (IN DEMAND, double)" : ""}`).join(", ");

export function marketNews() {
  const r = rotation();
  return `In demand this hour (pays double): ${r.hot.join(", ")}. On the shelf: ${r.shelf.join(", ")}; on sale: ${r.deal}. The market turns over in ${r.minutesLeft} min.`;
}

export const priceText = () =>
  `${marketNews()}\nBUY, always there: ${line(buyList().filter((e) => STAPLES[e.item] && !kindFromItemName(e.item)))}.\nBUY, spawners (always there; placed, they make their mob's drops by themselves): ${line(buyList().filter((e) => kindFromItemName(e.item)))}.\nBUY, this hour's shelf: ${line(buyList().filter((e) => !STAPLES[e.item]))}.\nSometimes on the shelf (not now): ${Object.keys(SHELF).filter((i) => !rotation().shelf.includes(i)).join(", ")}.\nSELL (what the post pays per lot): ${line(sellList())}.`;

const MARKET_RANGE = 7;

/** Is this position at the Trading Post? */
export function atMarket(location) {
  const p = getProp("skyai:island", undefined)?.places?.market;
  if (!p) return false;
  return Math.abs(location.x - p.x - 0.5) <= MARKET_RANGE && Math.abs(location.z - p.z - 0.5) <= MARKET_RANGE && Math.abs(location.y - p.y) <= 6;
}

const NOT_HERE = "Trading only works at the Trading Post. Go there first.";

function inventoryOf(player) {
  const c = player.getComponent("minecraft:inventory")?.container;
  if (!c) throw new Error("no inventory");
  return c;
}

function countOf(container, item) {
  let n = 0;
  for (let i = 0; i < container.size; i++) {
    const stack = container.getItem(i);
    if (stack && short(stack.typeId) === item) n += stack.amount;
  }
  return n;
}

function remove(container, item, amount) {
  let left = amount;
  for (let i = 0; i < container.size && left > 0; i++) {
    const stack = container.getItem(i);
    if (!stack || short(stack.typeId) !== item) continue;
    const take = Math.min(left, stack.amount);
    if (take === stack.amount) container.setItem(i, undefined);
    else {
      stack.amount -= take;
      container.setItem(i, stack);
    }
    left -= take;
  }
}

/** Hand items to a player; what does not fit drops at their feet. Throws if the item does not exist. */
function hand(player, item, amount) {
  const spawner = kindFromItemName(item);
  if (spawner) return giveSpawners(player, spawner, amount);
  const container = inventoryOf(player);
  let left = amount;
  while (left > 0) {
    const stack = new ItemStack("minecraft:" + item, 1);
    const n = Math.min(left, stack.maxAmount);
    stack.amount = n;
    const overflow = container.addItem(stack);
    if (overflow) player.dimension.spawnItem(overflow, player.location);
    left -= n;
  }
}

/**
 * Sell `count` items (rounded down to whole lots; everything if count is omitted).
 * Returns { ok, text }. `key` is the ledger key of the seller.
 */
export function sell(player, key, itemName, count) {
  const item = short(String(itemName ?? ""));
  if (item === "all" || item === "everything") return sellAll(player, key);
  const price = sellPrice(item);
  if (!price) return { ok: false, text: `The Trading Post does not buy ${item || "that"}. It buys: ${Object.keys(SELL).join(", ")}.` };
  if (!atMarket(player.location)) return { ok: false, text: NOT_HERE };
  const [lot, pay] = price;
  const container = inventoryOf(player);
  const have = countOf(container, item);
  const want = Math.min(have, Math.max(0, Number(count) || have));
  const lots = Math.floor(want / lot);
  if (lots < 1) return { ok: false, text: `The post buys ${item} in lots of ${lot} and you have ${have}.` };
  remove(container, item, lots * lot);
  const balance = addCoins(key, lots * pay);
  bump(key, "sold", lots);
  return { ok: true, text: `Sold ${item} x${lots * lot} for ${lots * pay} coins${rotation().hot.includes(item) ? " (in demand: double price)" : ""}. Balance: ${balance} coins. ${item} left: ${have - lots * lot}.` };
}

// Things a player carries on purpose; "sell everything" leaves them alone.
const KEEP = new Set(["iron_ingot", "diamond", "arrow", "coal", "charcoal", "bread", "apple", "carrot", "potato", "melon_slice", "ender_pearl"]);

/** Sell every full lot of everything the post buys, except tools of the trade (food, arrows, ingots). */
export function sellAll(player, key) {
  if (!atMarket(player.location)) return { ok: false, text: NOT_HERE };
  const sold = [];
  let total = 0;
  for (const offer of sellable(player)) {
    if (KEEP.has(offer.item)) continue;
    const r = sell(player, key, offer.item);
    if (r.ok) {
      sold.push(`${offer.item} x${offer.lots * sellPrice(offer.item)[0]}`);
      total += offer.coins;
    }
  }
  if (sold.length === 0) return { ok: false, text: "You carry no full lot of anything the post buys (food, arrows, coal, ingots and diamonds are kept; sell those by name)." };
  return { ok: true, text: `Sold ${sold.join(", ")} for ${total} coins. Balance: ${coins(key)} coins.` };
}

/** Buy `count` lots. Returns { ok, text }. */
export function buy(player, key, itemName, count) {
  const item = short(String(itemName ?? ""));
  const price = buyPrice(item);
  if (!price) {
    const r = rotation();
    if (SHELF[item]) return { ok: false, text: `${item} is not on the shelf this hour. The market turns over in ${r.minutesLeft} min. On the shelf now: ${r.shelf.join(", ")}. Always there: ${Object.keys(STAPLES).join(", ")}. A player may have listed some in the auction house.` };
    return { ok: false, text: `The Trading Post never sells ${item || "that"}. Always there: ${Object.keys(STAPLES).join(", ")}. On the shelf now: ${r.shelf.join(", ")}.` };
  }
  if (!atMarket(player.location)) return { ok: false, text: NOT_HERE };
  const [lot, cost] = price;
  const lots = Math.max(1, Math.min(32, Math.floor(Number(count) || 1)));
  const have = coins(key);
  if (have < lots * cost) return { ok: false, text: `${item} x${lot} costs ${cost} coins a lot; ${lots} lot(s) is ${lots * cost} and you have ${have}. Sell something or finish a mission first.` };
  try {
    hand(player, item, lots * lot);
  } catch (e) {
    return { ok: false, text: `The post could not hand over ${item} (${e}). Nothing was charged.` };
  }
  const balance = addCoins(key, -lots * cost);
  bump(key, "bought", lots);
  return { ok: true, text: `Bought ${item} x${lots * lot} for ${lots * cost} coins. Balance: ${balance} coins.` };
}

/** What a player could sell right now: [{ item, have, lots, coins, hot }]. */
export function sellable(player) {
  const container = inventoryOf(player);
  const out = [];
  for (const item of Object.keys(SELL)) {
    const [lot, pay] = sellPrice(item);
    const have = countOf(container, item);
    if (have >= lot) out.push({ item, have, lots: Math.floor(have / lot), coins: Math.floor(have / lot) * pay, hot: rotation().hot.includes(item) });
  }
  return out;
}

// ---------- the auction house: players trade with each other ----------

const AUCTION = "skyai:auction";
const MAX_LISTINGS = 8; // per seller
const loadListings = () => getProp(AUCTION, { next: 1, items: [] });
const saveListings = (data) => setProp(AUCTION, data);

/** Every open listing: [{ id, seller, sellerName, item, count, price }]. */
export const listings = () => loadListings().items;

export function auctionText(key) {
  const all = listings();
  if (all.length === 0) return "The auction house is empty. Anyone can list items there for other players at their own price.";
  return "Auction house:\n" + all.map((l) => `#${l.id} ${l.item} x${l.count} for ${l.price} coins, from ${l.seller === key ? "you" : l.sellerName}`).join("\n");
}

/** Put `count` of an item up for sale at a total price. The items leave the inventory until sold or taken back. */
export function auctionList(player, key, sellerName, itemName, count, price) {
  const item = short(String(itemName ?? ""));
  if (!atMarket(player.location)) return { ok: false, text: NOT_HERE };
  const container = inventoryOf(player);
  const have = countOf(container, item);
  const n = Math.max(1, Math.floor(Number(count) || have));
  const cost = Math.floor(Number(price));
  if (!item || have < 1) return { ok: false, text: `You have no ${item || "such item"} to list.` };
  if (have < n) return { ok: false, text: `You have ${have} ${item}, not ${n}.` };
  if (!(cost >= 1 && cost <= 100000)) return { ok: false, text: "Give a total price in coins (1 or more)." };
  const data = loadListings();
  if (data.items.filter((l) => l.seller === key).length >= MAX_LISTINGS) return { ok: false, text: `You already have ${MAX_LISTINGS} listings. Take one back first.` };
  // Tools and armor lose their wear and enchantments if rebuilt from a name, so only plain stackable goods are listed.
  let stackable = false;
  try {
    stackable = new ItemStack("minecraft:" + item, 1).maxAmount > 1;
  } catch {
    stackable = false;
  }
  if (item === "mob_spawner" || item === "paper") return { ok: false, text: "Labelled items (spawners, seed mixes) cannot be listed: the listing would lose what kind they are. Hand them over directly." };
  if (!stackable) return { ok: false, text: `${item} cannot be listed: only stackable goods (blocks, food, ingots, drops) go in the auction house. Hand tools and armor over directly.` };
  remove(container, item, n);
  const id = data.next++;
  data.items.push({ id, seller: key, sellerName, item, count: n, price: cost });
  saveListings(data);
  bump(key, "listed");
  return { ok: true, text: `Listed #${id}: ${item} x${n} for ${cost} coins. It stays there until someone buys it or you take it back.` };
}

/** Buy a listing, or take your own back for free. */
export function auctionBuy(player, key, id) {
  if (!atMarket(player.location)) return { ok: false, text: NOT_HERE };
  const data = loadListings();
  const entry = data.items.find((l) => l.id === Math.floor(Number(id)));
  if (!entry) return { ok: false, text: `There is no listing #${id}. ${auctionText(key)}` };
  const own = entry.seller === key;
  if (!own && coins(key) < entry.price) return { ok: false, text: `Listing #${entry.id} costs ${entry.price} coins and you have ${coins(key)}.` };
  try {
    hand(player, entry.item, entry.count);
  } catch (e) {
    return { ok: false, text: `Could not hand over ${entry.item} (${e}). Nothing changed.` };
  }
  data.items = data.items.filter((l) => l !== entry);
  saveListings(data);
  if (own) return { ok: true, text: `Took back #${entry.id}: ${entry.item} x${entry.count}.` };
  const balance = addCoins(key, -entry.price);
  addCoins(entry.seller, entry.price);
  bump(entry.seller, "auction_sales");
  // Tell the seller the next time they are looked at.
  account(entry.seller).mail = [...(account(entry.seller).mail ?? []), `${entry.item} x${entry.count} sold in the auction house for ${entry.price} coins.`].slice(-5);
  markDirty();
  return { ok: true, text: `Bought #${entry.id}: ${entry.item} x${entry.count} for ${entry.price} coins from ${entry.sellerName}. Balance: ${balance} coins.` };
}

/** Messages waiting for a player (auction sales while they were busy or away). Clears them. */
export function takeMail(key) {
  const a = account(key);
  const mail = a.mail ?? [];
  if (mail.length) {
    a.mail = [];
    markDirty();
  }
  return mail;
}
