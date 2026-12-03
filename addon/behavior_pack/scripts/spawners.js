// Spawners that work like a loot machine instead of a mob cage: a placed
// spawner spawns nothing, it quietly builds up its mob's drops (and a little
// experience) over time. Open it to collect or sell what it has made. More
// spawners of the same kind placed onto one block stack up and multiply the
// output. Breaking it gives the whole stack back.
//
// The block is the game's own (empty) spawner cage; what kind it is, how many
// are stacked and what it has made are kept in world data by position.
import { world, system, ItemStack } from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";
import { isBot } from "./bot.js";
import { addCoins, bump, coins, saveLedger } from "./ledger.js";
import { getProp, setProp, short } from "./util.js";

// kind -> { title, price (coins each), per hour for ONE spawner: drops and xp }
export const SPAWNER_KINDS = {
  chicken: { title: "Chicken", price: 250, drops: { feather: 10, chicken: 8 }, xp: 4 },
  zombie: { title: "Zombie", price: 300, drops: { rotten_flesh: 16, carrot: 1, potato: 1 }, xp: 6 },
  cow: { title: "Cow", price: 350, drops: { leather: 6, beef: 10 }, xp: 4 },
  skeleton: { title: "Skeleton", price: 400, drops: { bone: 12, arrow: 12 }, xp: 6 },
  spider: { title: "Spider", price: 400, drops: { string: 12, spider_eye: 4 }, xp: 6 },
  creeper: { title: "Creeper", price: 600, drops: { gunpowder: 12 }, xp: 6 },
  iron_golem: { title: "Iron Golem", price: 2500, drops: { iron_ingot: 6, poppy: 2 }, xp: 0 },
};

const PROP = "skyai:spawners";
const BLOCK = "minecraft:mob_spawner";
const STORE_HOURS = 6; // a spawner holds at most this many hours of output
const MAX_STACK = 64;

let cache;
const all = () => (cache ??= getProp(PROP, {}));
const save = () => setProp(PROP, cache ?? {});
const keyOf = (p) => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
const posOf = (key) => {
  const [x, y, z] = key.split(",").map(Number);
  return { x, y, z };
};

export const spawnerItemName = (kind) => `${kind}_spawner`;
export const kindFromItemName = (name) => (String(name).endsWith("_spawner") && SPAWNER_KINDS[String(name).slice(0, -8)] ? String(name).slice(0, -8) : undefined);

/** The item a player carries: a spawner cage labelled with its kind. */
export function spawnerStack(kind, amount = 1) {
  const stack = new ItemStack(BLOCK, amount);
  stack.nameTag = `§e${SPAWNER_KINDS[kind].title} Spawner`;
  stack.setLore([`§7kind: ${kind}`, "§7Place it, then tap it to collect.", "§7Tap it with another to stack."]);
  return stack;
}

/** Which kind of spawner an item is, or undefined. */
export function kindOfStack(stack) {
  if (!stack || stack.typeId !== BLOCK) return undefined;
  try {
    const line = stack.getLore().find((l) => l.includes("kind: "));
    const kind = line?.split("kind: ")[1]?.trim();
    return SPAWNER_KINDS[kind] ? kind : undefined;
  } catch {
    return undefined;
  }
}

/** Bring a spawner's stored output up to date. */
function settle(sp, now = Date.now()) {
  const def = SPAWNER_KINDS[sp.kind];
  const hours = Math.max(0, (now - sp.t) / 3600000);
  sp.t = now;
  if (!def || hours === 0) return sp;
  sp.loot = sp.loot ?? {};
  for (const [item, rate] of Object.entries(def.drops)) sp.loot[item] = Math.min(rate * sp.n * STORE_HOURS, (sp.loot[item] ?? 0) + rate * sp.n * hours);
  sp.xp = Math.min(def.xp * sp.n * STORE_HOURS, (sp.xp ?? 0) + def.xp * sp.n * hours);
  return sp;
}

const whole = (sp) => Object.entries(sp.loot ?? {}).map(([item, n]) => [item, Math.floor(n)]).filter(([, n]) => n > 0);
const lootText = (sp) => whole(sp).map(([item, n]) => `${item} x${n}`).join(", ") || "nothing yet";

export function describe(key, sp) {
  const def = SPAWNER_KINDS[sp.kind];
  const perHour = Object.entries(def.drops).map(([item, rate]) => `${item} ${rate * sp.n}`).join(", ");
  return `${def.title} spawner x${sp.n} at (${key}), owner ${sp.ownerName}: holds ${lootText(sp)}; makes per hour ${perHour}`;
}

/** Every spawner, settled: [{ key, pos, ...record }]. */
export function spawnerList(ownerKey) {
  const out = [];
  for (const [key, sp] of Object.entries(all())) {
    if (ownerKey && sp.owner !== ownerKey) continue;
    out.push({ key, pos: posOf(key), ...settle(sp) });
  }
  return out;
}

export const spawnerAt = (pos) => {
  const sp = all()[keyOf(pos)];
  return sp ? settle(sp) : undefined;
};

export const spawnersOwned = (ownerKey, kind) => Object.values(all()).reduce((n, sp) => n + (sp.owner === ownerKey && (!kind || sp.kind === kind) ? sp.n : 0), 0);

/** Record a freshly placed spawner block. */
export function registerSpawner(pos, kind, ownerKey, ownerName) {
  all()[keyOf(pos)] = { kind, n: 1, owner: ownerKey, ownerName, t: Date.now(), loot: {}, xp: 0 };
  save();
}

/** Add spawners to the stack at pos. Returns how many were added. */
export function stackSpawner(pos, amount) {
  const sp = spawnerAt(pos);
  if (!sp) return 0;
  const added = Math.max(0, Math.min(amount, MAX_STACK - sp.n));
  sp.n += added;
  save();
  return added;
}

/** Take the stored drops out. Returns [[item, amount]]. */
export function takeLoot(pos) {
  const sp = spawnerAt(pos);
  if (!sp) return [];
  const taken = whole(sp);
  for (const [item, n] of taken) sp.loot[item] -= n;
  save();
  return taken;
}

/** Sell the stored drops at the post's prices without carrying them there. Returns { coins, sold: [text], kept: [[item, n]] }. */
export function sellLoot(pos, ownerKey, priceOf) {
  const sp = spawnerAt(pos);
  const result = { coins: 0, sold: [], unsold: [] };
  if (!sp) return result;
  for (const [item, n] of whole(sp)) {
    const price = priceOf(item);
    const lots = price ? Math.floor(n / price[0]) : 0;
    if (lots < 1) {
      result.unsold.push(`${item} x${n}`);
      continue;
    }
    sp.loot[item] -= lots * price[0];
    result.coins += lots * price[1];
    result.sold.push(`${item} x${lots * price[0]}`);
    bump(ownerKey, "sold", lots);
  }
  if (result.coins > 0) addCoins(ownerKey, result.coins);
  save();
  return result;
}

export function takeXp(pos) {
  const sp = spawnerAt(pos);
  if (!sp) return 0;
  const xp = Math.floor(sp.xp ?? 0);
  sp.xp -= xp;
  save();
  return xp;
}

/** Remove the record and return it (the caller removes the block and hands the items back). */
export function removeSpawner(pos) {
  const sp = spawnerAt(pos);
  if (!sp) return undefined;
  delete all()[keyOf(pos)];
  save();
  return sp;
}

function give(player, stack) {
  const overflow = player.getComponent("minecraft:inventory")?.container?.addItem(stack);
  if (overflow) player.dimension.spawnItem(overflow, player.location);
}

function giveItems(player, item, amount) {
  let left = amount;
  while (left > 0) {
    const stack = new ItemStack("minecraft:" + item, 1);
    const n = Math.min(left, stack.maxAmount);
    stack.amount = n;
    give(player, stack);
    left -= n;
  }
}

/** Hand a whole stack of spawners back as items. */
export function giveSpawners(player, kind, amount) {
  for (let left = amount; left > 0; left -= 64) give(player, spawnerStack(kind, Math.min(64, left)));
}

// ---------- the human side: tap to open, tap with a spawner to stack, break to pick up ----------

const tell = (player, text) => {
  try {
    player.sendMessage(text);
  } catch {
    // they left
  }
};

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

async function openSpawner(player, pos, priceOf) {
  const sp = spawnerAt(pos);
  if (!sp) return;
  const def = SPAWNER_KINDS[sp.kind];
  const mine = sp.owner === player.name;
  const worth = whole(sp).reduce((sum, [item, n]) => {
    const price = priceOf(item);
    return sum + (price ? Math.floor(n / price[0]) * price[1] : 0);
  }, 0);
  const body = `${def.title} spawner x${sp.n}\nOwner: ${sp.ownerName}\n\nHolds: ${lootText(sp)}\nExperience: ${Math.floor(sp.xp ?? 0)}\n\nMakes per hour: ${Object.entries(def.drops).map(([item, rate]) => `${item} ${rate * sp.n}`).join(", ")}\nHolds up to ${STORE_HOURS} hours of output.${mine ? "\n\nTap it holding another " + def.title + " spawner to stack. Break it to pick the stack up." : "\n\nOnly the owner can use it."}`;
  const form = new ActionFormData().title(`${def.title} Spawner`).body(body);
  if (!mine) {
    form.button("Close");
    await show(form, player);
    return;
  }
  form.button("Collect loot").button(`Sell loot\n+${worth} coins`).button("Collect experience");
  const r = await show(form, player);
  if (r.canceled) return;
  if (r.selection === 0) {
    const taken = takeLoot(pos);
    for (const [item, n] of taken) giveItems(player, item, n);
    tell(player, taken.length ? `Collected ${taken.map(([item, n]) => `${item} x${n}`).join(", ")}.` : "Nothing to collect yet.");
  } else if (r.selection === 1) {
    const sold = sellLoot(pos, player.name, priceOf);
    saveLedger();
    tell(player, sold.coins ? `Sold ${sold.sold.join(", ")} for ${sold.coins} coins. Balance: ${coins(player.name)}.${sold.unsold.length ? ` Left inside (less than a lot, or not bought by the post): ${sold.unsold.join(", ")}.` : ""}` : "Not a full lot of anything the post buys yet.");
  } else if (r.selection === 2) {
    const xp = takeXp(pos);
    if (xp > 0) player.addExperience(xp);
    tell(player, xp > 0 ? `Collected ${xp} experience.` : "No experience yet.");
  }
  return openSpawner(player, pos, priceOf);
}

const pending = new Map(); // player name -> { kind, tick }: the labelled spawner they are about to place
const lastTap = new Map();

/** Start the event handlers. `priceOf(item)` gives [lot, coins] at the post right now. */
export function startSpawners(priceOf) {
  world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
    try {
      const player = event.player;
      if (isBot(player)) return;
      const held = kindOfStack(event.itemStack);
      const tapped = event.block.typeId === BLOCK ? all()[keyOf(event.block.location)] : undefined;
      if (!tapped) {
        // About to place a labelled spawner somewhere: remember its kind for the place event.
        if (held) pending.set(player.name, { kind: held, tick: system.currentTick });
        return;
      }
      event.cancel = true; // never place a block against, or use an egg on, one of our spawners
      const now = system.currentTick;
      if (now - (lastTap.get(player.name) ?? -999) < 12) return;
      lastTap.set(player.name, now);
      const pos = { ...event.block.location };
      const sneaking = player.isSneaking;
      system.run(() => {
        try {
          const sp = spawnerAt(pos);
          if (!sp) return;
          if (held && held === sp.kind && sp.owner === player.name) {
            // Stack: one per tap, the whole hand when sneaking.
            const container = player.getComponent("minecraft:inventory").container;
            const slot = player.selectedSlotIndex;
            const stack = container.getItem(slot);
            if (kindOfStack(stack) !== held) return;
            const added = stackSpawner(pos, sneaking ? stack.amount : 1);
            if (added < 1) return tell(player, `That stack is full (${MAX_STACK}).`);
            if (added >= stack.amount) container.setItem(slot, undefined);
            else {
              stack.amount -= added;
              container.setItem(slot, stack);
            }
            tell(player, `Stacked: ${SPAWNER_KINDS[held].title} spawner x${spawnerAt(pos).n}.`);
          } else {
            openSpawner(player, pos, priceOf);
          }
        } catch (e) {
          tell(player, `The spawner did not respond (${e}).`);
        }
      });
    } catch {
      // ignore
    }
  });

  world.afterEvents.playerPlaceBlock.subscribe((event) => {
    try {
      if (isBot(event.player) || event.block.typeId !== BLOCK) return;
      const player = event.player;
      const note = pending.get(player.name);
      pending.delete(player.name);
      let kind = note && system.currentTick - note.tick <= 5 ? note.kind : undefined;
      if (!kind) kind = kindOfStack(player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex));
      if (!kind) return; // a plain spawner cage, nothing to do with this system
      registerSpawner(event.block.location, kind, player.name, player.name);
      bump(player.name, "spawners_placed");
      tell(player, `§e${SPAWNER_KINDS[kind].title} spawner placed. Tap it to collect what it makes; tap it with another to stack.`);
    } catch {
      // ignore
    }
  });

  // Breaking one of our spawners hands the whole stack and its loot back instead of destroying it.
  world.beforeEvents.playerBreakBlock.subscribe((event) => {
    try {
      if (event.block.typeId !== BLOCK) return;
      const pos = { ...event.block.location };
      const sp = all()[keyOf(pos)];
      if (!sp) return;
      event.cancel = true;
      const player = event.player;
      if (isBot(player)) return; // the AI picks its own up through its spawner action
      system.run(() => {
        try {
          if (sp.owner !== player.name) return tell(player, `That is ${sp.ownerName}'s spawner.`);
          const loot = takeLoot(pos);
          const gone = removeSpawner(pos);
          if (!gone) return;
          player.dimension.setBlockType(pos, "minecraft:air");
          giveSpawners(player, gone.kind, gone.n);
          for (const [item, n] of loot) giveItems(player, item, n);
          tell(player, `Picked up ${SPAWNER_KINDS[gone.kind].title} spawner x${gone.n}${loot.length ? " and its loot" : ""}.`);
        } catch (e) {
          tell(player, `Could not pick the spawner up (${e}).`);
        }
      });
    } catch {
      // ignore
    }
  });

  // Server console only: "scriptevent skyai:coins <player or #bot> <amount>" and, for tests, "scriptevent skyai:age <minutes>".
  system.afterEvents.scriptEventReceive.subscribe((event) => {
    try {
      if (event.sourceType !== "Server") return;
      const words = event.message.trim().split(/\s+/);
      if (event.id === "skyai:coins" && words.length >= 2) {
        const amount = Math.floor(Number(words[words.length - 1]) || 0);
        const who = words.slice(0, -1).join(" ");
        console.warn(`[SkyAI] ${who} now has ${addCoins(who, amount)} coins`);
        saveLedger();
      } else if (event.id === "skyai:age") {
        const ms = (Number(words[0]) || 0) * 60000;
        for (const sp of Object.values(all())) sp.t -= ms;
        save();
        console.warn(`[SkyAI] spawners aged by ${words[0]} minutes`);
      }
    } catch {
      // ignore
    }
  });
}
