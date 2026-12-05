// The human side of the market, missions and places: chat commands, a tap
// menu (no typing needed on a phone), and the periodic checks that pay
// missions and notice when someone reaches a new island.
import { world, system } from "@minecraft/server";
import { ActionFormData, ModalFormData } from "@minecraft/server-ui";
import { isBot } from "./bot.js";
import { bump, coins, saveLedger } from "./ledger.js";
import { atMarket, auctionBuy, auctionList, auctionText, buy, buyList, categories, listings, marketNews, rotation, sell, sellable, sellAll, sellList, sellPrice, takeMail } from "./market.js";
import { evaluateMissions, missionsText, noteReached } from "./missions.js";
import { PLACE_DEFS, placeAt, regrowOre } from "./places.js";
import { seasonText } from "./seasons.js";
import { getProp, setProp, short } from "./util.js";

const COMMANDS = ["menu", "missions", "coins", "market", "prices", "shop", "places", "buy", "sell", "ah", "season"];

const tell = (player, text) => {
  try {
    player.sendMessage(text);
  } catch {
    // they left
  }
};

function placesText(player) {
  const island = getProp("skyai:island", undefined);
  const l = player.location;
  const lines = [];
  for (const def of PLACE_DEFS) {
    const p = island?.places?.[def.id];
    if (!p) continue;
    lines.push(`${def.title}: x ${p.x}, z ${p.z} (${Math.round(Math.hypot(p.x - l.x, p.z - l.z))} blocks). ${def.what}.`);
  }
  return lines.join("\n") || "No other islands yet.";
}

const marketHint = (player) => (atMarket(player.location) ? "" : " You are not at the Trading Post: follow the stone bridge north from the home island.");
const priceTag = (e) => `${e.item} x${e.lot}=${e.coins}c${e.deal ? " SALE" : ""}${e.hot ? " x2" : ""}`;

/** Handle a "!" chat line meant for the game itself. Returns true if it was one. */
export function playerCommand(player, message) {
  const words = message.slice(1).trim().split(/\s+/);
  const command = (words[0] ?? "").toLowerCase();
  if (!COMMANDS.includes(command)) return false;
  system.run(() => {
    try {
      const name = player.name;
      if (command === "menu") openMenu(player);
      else if (command === "missions") tell(player, `Coins: ${coins(name)}. ${missionsText(evaluateMissions(player, name, false), 5)}`);
      else if (command === "coins") tell(player, `You have ${coins(name)} coins.`);
      else if (command === "places") tell(player, placesText(player));
      else if (command === "season") tell(player, `§a${seasonText()} Bone meal on a grass block grows grass; break it for a Seed Mix; use the mix on farmland.`);
      else if (command === "market" || command === "prices" || command === "shop") {
        tell(player, `§e${marketNews()}`);
        tell(player, `Buy: ${buyList().map(priceTag).join(", ")}`);
        tell(player, `Sell: ${sellList().map(priceTag).join(", ")}`);
        tell(player, `You have ${coins(name)} coins. !sell <item> [count], !sell all, !buy <item> [lots], !ah, or !menu.${marketHint(player)}`);
      } else if (command === "sell" || command === "buy") {
        if (!words[1]) return tell(player, command === "sell" ? "Say what: !sell <item> [count], or !sell all" : "Say what: !buy <item> [lots]");
        const r = (command === "sell" ? sell : buy)(player, name, words[1].toLowerCase(), Number(words[2]) || undefined);
        tell(player, r.text);
      } else if (command === "ah") {
        const sub = (words[1] ?? "").toLowerCase();
        if (sub === "sell") tell(player, words[4] ? auctionList(player, name, name, words[2].toLowerCase(), Number(words[3]), Number(words[4])).text : "Say: !ah sell <item> <count> <total price>");
        else if (sub === "buy" || sub === "take") tell(player, auctionBuy(player, name, Number(String(words[2] ?? "").replace("#", ""))).text);
        else tell(player, `${auctionText(name)}\n!ah buy <number>, !ah take <number> (your own), !ah sell <item> <count> <price>.${marketHint(player)}`);
      }
      saveLedger();
    } catch (e) {
      tell(player, `That did not work: ${e}`);
    }
  });
  return true;
}

// ---------- tap menu ----------

/** Show a form, waiting out the moment the chat screen is still closing. */
async function show(form, player) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await form.show(player);
    if (response.canceled && String(response.cancelationReason) === "UserBusy") {
      await new Promise((resolve) => system.runTimeout(() => resolve(undefined), 10));
      continue;
    }
    return response;
  }
  return { canceled: true };
}

const AWAY = "You have to be at the Trading Post for this. Follow the stone bridge north from the home island.";

export async function openMenu(player) {
  try {
    const here = atMarket(player.location);
    const form = new ActionFormData()
      .title("Skyblock")
      .body(`Coins: ${coins(player.name)}\n${seasonText()}\n${marketNews()}${here ? "" : "\nTrading works at the Trading Post."}`)
      .button("Shop")
      .button("Sell")
      .button("Auction house")
      .button("Missions")
      .button("Islands");
    const r = await show(form, player);
    if (r.canceled) return;
    if (r.selection === 0) return shopMenu(player);
    if (r.selection === 1) return sellMenu(player);
    if (r.selection === 2) return auctionMenu(player);
    if (r.selection === 3) return info(player, "Missions", `Coins: ${coins(player.name)}\n\n${missionsText(evaluateMissions(player, player.name, false), 8)}`);
    if (r.selection === 4) return info(player, "Islands", placesText(player));
  } catch (e) {
    tell(player, `The menu could not open (${e}). Chat commands still work: !missions, !market, !sell, !buy, !ah, !places.`);
  }
}

async function info(player, title, body, back = openMenu) {
  const r = await show(new ActionFormData().title(title).body(body).button("Back"), player);
  if (!r.canceled) return back(player);
}

async function sellMenu(player) {
  if (!atMarket(player.location)) return info(player, "Sell", AWAY);
  const offers = sellable(player);
  if (offers.length === 0) return info(player, "Sell", "You are not carrying a full lot of anything the post buys. The Shop page and !market show the prices.");
  const form = new ActionFormData().title("Sell").body(`Coins: ${coins(player.name)}\n${marketNews()}`).button("Sell everything\n(keeps food, arrows, ingots)");
  for (const o of offers) form.button(`${o.item} x${o.have}\n+${o.coins} coins${o.hot ? " (double)" : ""}`);
  const r = await show(form, player);
  if (r.canceled) return;
  const result = r.selection === 0 ? sellAll(player, player.name) : sell(player, player.name, offers[r.selection - 1].item);
  saveLedger();
  tell(player, result.text);
  return sellMenu(player);
}

async function shopMenu(player) {
  if (!atMarket(player.location)) return info(player, "Shop", `${AWAY}\n\nOn sale now:\n${buyList().map(priceTag).join("\n")}`);
  const list = buyList();
  const cats = categories().filter((c) => list.some((e) => e.category === c));
  const form = new ActionFormData().title("Shop").body(`Coins: ${coins(player.name)}\n${marketNews()}`);
  for (const c of cats) form.button(`${c}${list.some((e) => e.category === c && e.deal) ? "\nSALE inside" : ""}`);
  const r = await show(form, player);
  if (r.canceled) return openMenu(player);
  return shopCategory(player, cats[r.selection]);
}

async function shopCategory(player, category) {
  const list = buyList().filter((e) => e.category === category);
  const form = new ActionFormData().title(category).body(`Coins: ${coins(player.name)}`);
  for (const o of list) form.button(`${o.item} x${o.lot}\n${o.coins} coins${o.deal ? " SALE" : ""}`);
  const r = await show(form, player);
  if (r.canceled) return shopMenu(player);
  const chosen = list[r.selection];
  const most = Math.max(1, Math.min(16, Math.floor(coins(player.name) / chosen.coins)));
  let lots = 1;
  if (most > 1) {
    const amount = await show(new ModalFormData().title(`Buy ${chosen.item}`).slider(`Lots of ${chosen.lot} at ${chosen.coins} coins`, 1, most, { defaultValue: 1 }), player);
    if (amount.canceled) return shopCategory(player, category);
    lots = Number(amount.formValues?.[0]) || 1;
  }
  const result = buy(player, player.name, chosen.item, lots);
  saveLedger();
  tell(player, result.text);
  return shopCategory(player, category);
}

async function auctionMenu(player) {
  if (!atMarket(player.location)) return info(player, "Auction house", `${AWAY}\n\n${auctionText(player.name)}`);
  const all = listings();
  const form = new ActionFormData().title("Auction house").body(`Coins: ${coins(player.name)}\nPlayers sell to each other here. Tap a listing to buy it (or take your own back).`).button("List something of mine");
  for (const l of all) form.button(`${l.item} x${l.count}\n${l.seller === player.name ? "yours: take back" : `${l.price} coins from ${l.sellerName}`}`);
  const r = await show(form, player);
  if (r.canceled) return openMenu(player);
  if (r.selection === 0) return auctionListMenu(player);
  const result = auctionBuy(player, player.name, all[r.selection - 1].id);
  saveLedger();
  tell(player, result.text);
  return auctionMenu(player);
}

async function auctionListMenu(player) {
  const container = player.getComponent("minecraft:inventory")?.container;
  const totals = new Map();
  for (let i = 0; container && i < container.size; i++) {
    const item = container.getItem(i);
    if (item && item.maxAmount > 1) totals.set(short(item.typeId), (totals.get(short(item.typeId)) ?? 0) + item.amount);
  }
  const have = [...totals.entries()];
  if (have.length === 0) return info(player, "List an item", "You carry nothing that can be listed (stackable goods only).", auctionMenu);
  const form = new ActionFormData().title("List an item").body("What do you want to sell to other players?");
  for (const [item, n] of have) form.button(`${item} x${n}`);
  const r = await show(form, player);
  if (r.canceled) return auctionMenu(player);
  const [item, n] = have[r.selection];
  const post = sellPrice(item);
  const hint = post ? `The post pays ${post[1]} coins per ${post[0]}.` : "The post does not buy this.";
  const details = await show(new ModalFormData().title(`List ${item}`).slider("How many", 1, n, { defaultValue: n }).textField(`Total price in coins. ${hint}`, "10"), player);
  if (details.canceled) return auctionMenu(player);
  const result = auctionList(player, player.name, player.name, item, Number(details.formValues?.[0]) || n, Number(details.formValues?.[1]));
  saveLedger();
  tell(player, result.text);
  return auctionMenu(player);
}

// ---------- periodic checks ----------

const MONSTER = { families: ["monster"] };
const lastTap = new Map();
const inBed = new Set();

export function startPlayers() {
  // Missions and new places for the humans (the AI's own are checked after each of its actions).
  system.runInterval(() => {
    try {
      for (const player of world.getAllPlayers()) {
        if (isBot(player)) continue;
        const l = player.location;
        const title = noteReached(player.name, placeAt({ x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) }));
        if (title) world.sendMessage(`§b${player.name} reached ${title}!`);
        // A night slept through: in bed a moment ago, up now, and it is morning.
        if (player.isSleeping) inBed.add(player.name);
        else if (inBed.delete(player.name) && world.getTimeOfDay() < 3000) bump(player.name, "slept");
        evaluateMissions(player, player.name, false);
        for (const note of takeMail(player.name)) tell(player, `§a${note}`);
      }
      saveLedger();
    } catch {
      // keep checking
    }
  }, 100);

  // When the market turns over, tell whoever is online what is new.
  let turn = rotation().turn;
  system.runInterval(() => {
    try {
      const now = rotation().turn;
      if (now === turn) return;
      turn = now;
      if (world.getAllPlayers().some((p) => !isBot(p))) world.sendMessage(`§eThe market has turned over. ${marketNews()}`);
    } catch {
      // keep going
    }
  }, 200);

  // The herd keeper. The game quietly removes animals that were not born in the world once nobody is
  // near them, so whenever a player (or the AI) comes near the pasture, every named animal that is
  // missing is brought back to its pen. One that was actually killed stays dead.
  system.runInterval(() => {
    try {
      const island = getProp("skyai:island", undefined);
      const pasture = island?.estate?.pasture;
      if (!pasture?.herd?.length) return;
      const players = world.getAllPlayers();
      const near = players.find((p) => Math.abs(p.location.x - pasture.at.x) <= 44 && Math.abs(p.location.z - pasture.at.z - 8) <= 44);
      if (!near) return;
      const present = new Set();
      for (const e of near.dimension.getEntities({ location: { x: pasture.at.x, y: pasture.at.y, z: pasture.at.z + 8 }, maxDistance: 34 })) if (e.nameTag) present.add(`${short(e.typeId)}|${e.nameTag}`);
      for (const animal of pasture.herd) {
        if (present.has(`${animal.kind}|${animal.name}`)) continue;
        const entity = near.dimension.spawnEntity("minecraft:" + animal.kind, animal.at);
        entity.nameTag = animal.name;
      }
    } catch {
      // try again next time
    }
  }, 100);
  world.afterEvents.entityDie.subscribe((event) => {
    try {
      const dead = event.deadEntity;
      if (!dead.nameTag) return;
      const island = getProp("skyai:island", undefined);
      const herd = island?.estate?.pasture?.herd;
      const index = herd?.findIndex((a) => a.name === dead.nameTag && a.kind === short(dead.typeId)) ?? -1;
      if (index < 0) return;
      herd.splice(index, 1);
      setProp("skyai:island", island);
      world.sendMessage(`§7${dead.nameTag} the ${short(dead.typeId)} has died.`);
    } catch {
      // not recorded
    }
  });

  // Ore Rock grows back a little every five minutes.
  system.runInterval(() => {
    try {
      regrowOre(world.getAllPlayers().map((p) => p.location));
    } catch {
      // keep going
    }
  }, 6000);

  // Counters for the humans' missions.
  world.afterEvents.entityDie.subscribe((event) => {
    try {
      const killer = event.damageSource?.damagingEntity;
      if (!killer || killer.typeId !== "minecraft:player" || isBot(killer)) return;
      if (event.deadEntity.matches(MONSTER)) bump(/** @type {any} */ (killer).name, "kills");
    } catch {
      // not counted
    }
  });
  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    try {
      if (isBot(event.player)) return;
      if (short(event.block.typeId) === "torch") bump(event.player.name, "torches");
    } catch {
      // not counted
    }
  });

  // Tapping the emerald block at the Trading Post opens the menu. The event repeats while the
  // finger is held down, so one tap opens it once.
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (isBot(player) || short(event.block.typeId) !== "emerald_block" || !atMarket(event.block.location)) return;
      const now = system.currentTick;
      if (now - (lastTap.get(player.name) ?? -999) < 30) return;
      lastTap.set(player.name, now);
      system.run(() => openMenu(player));
    } catch {
      // ignore
    }
  });
}
