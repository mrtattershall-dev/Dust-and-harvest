// Fast, plain-code awareness: things that cannot wait for the AI model.
// A few times a second this looks at every human player and at the AI's own
// player and reports what matters: a monster close by (the AI's player shouts
// a warning at once), a builder running out of blocks, low health, deaths.
import { world, system } from "@minecraft/server";
import { getBot, idleTicks, isBot, parkBot, peekBot } from "./bot.js";
import { sendEvent } from "./net.js";
import { dist, short } from "./util.js";

const BUILDING = /^(cobblestone|stone|dirt|sandstone|stone_bricks|cobbled_deepslate|glass|[a-z_]+_planks)$/;
const playerState = new Map(); // name -> { item, peak, lowAt, hurtAt }
const warned = new Map(); // "player|mobId" -> tick

function cell(l) {
  return { x: Math.floor(l.x), y: Math.floor(l.y), z: Math.floor(l.z) };
}

function monstersNear(entity, range) {
  try {
    return entity.dimension.getEntities({ location: entity.location, maxDistance: range, families: ["monster"] }).filter((e) => e.isValid);
  } catch {
    return [];
  }
}

/** "behind you", "to your left"... from where the player is looking. */
function bearing(player, target) {
  try {
    const view = player.getViewDirection();
    const dx = target.x - player.location.x;
    const dz = target.z - player.location.z;
    const len = Math.hypot(dx, dz) || 1;
    const forward = (view.x * dx + view.z * dz) / len;
    if (forward < -0.3) return "behind you";
    if (forward > 0.7) return "in front of you";
    return view.x * dz - view.z * dx > 0 ? "on your right" : "on your left";
  } catch {
    return "near you";
  }
}

function heldStack(player) {
  try {
    return player.getComponent("minecraft:inventory")?.container?.getItem(player.selectedSlotIndex);
  } catch {
    return undefined;
  }
}

function countOf(player, typeId) {
  let n = 0;
  try {
    const c = player.getComponent("minecraft:inventory").container;
    for (let i = 0; i < c.size; i++) {
      const item = c.getItem(i);
      if (item && item.typeId === typeId) n += item.amount;
    }
  } catch {
    // ignore
  }
  return n;
}

/** One line about a human player, used by observe. */
export function describePlayer(player) {
  const parts = [];
  const held = heldStack(player);
  if (held) parts.push(`holding ${short(held.typeId)} (has ${countOf(player, held.typeId)})`);
  try {
    const health = player.getComponent("minecraft:health");
    if (health) parts.push(`health ${Math.round(health.currentValue)}/20`);
  } catch {
    // ignore
  }
  return parts.join(", ");
}

function check() {
  const tick = system.currentTick;
  const humans = world.getAllPlayers().filter((p) => !isBot(p));
  // Nobody is playing and nothing has needed the AI's player for a minute: take it
  // out of the world so it cannot be killed overnight. It comes back on demand.
  if (humans.length === 0 && peekBot() && idleTicks() > 1200) {
    if (parkBot()) console.warn("[SkyAI] nobody online: AI player parked (inventory kept)");
    return;
  }
  const bot = peekBot();

  for (const player of humans) {
    // Monsters close to the human: warn in chat right away, then tell the backend.
    for (const mob of monstersNear(player, 9)) {
      const key = `${player.name}|${mob.id}`;
      if (tick - (warned.get(key) ?? -9999) < 300) continue;
      warned.set(key, tick);
      const name = short(mob.typeId).replace(/_/g, " ");
      if (bot) {
        try {
          bot.chat(`${player.name}, ${name} ${bearing(player, mob.location)}!`);
        } catch {
          // chat is best effort
        }
      }
      sendEvent({ type: "threat", near: player.name, mob: short(mob.typeId), id: mob.id, at: cell(mob.location), distance: Math.round(dist(player.location, mob.location)) });
    }

    const state = playerState.get(player.name) ?? { item: "", peak: 0, lowAt: -9999, hurtAt: -9999 };
    playerState.set(player.name, state);

    // Running out of the block they are building with.
    const held = heldStack(player);
    if (held && BUILDING.test(short(held.typeId))) {
      const n = countOf(player, held.typeId);
      if (held.typeId !== state.item) {
        state.item = held.typeId;
        state.peak = n;
      }
      state.peak = Math.max(state.peak, n);
      if (n <= 6 && state.peak >= 12 && tick - state.lowAt > 2400) {
        state.lowAt = tick;
        state.peak = n;
        sendEvent({ type: "low", player: player.name, item: short(held.typeId), count: n, at: cell(player.location) });
      }
    }

    // Badly hurt.
    try {
      const health = player.getComponent("minecraft:health")?.currentValue ?? 20;
      if (health <= 6 && tick - state.hurtAt > 1200) {
        state.hurtAt = tick;
        sendEvent({ type: "hurt", player: player.name, health: Math.round(health), at: cell(player.location) });
      }
    } catch {
      // ignore
    }
  }

  // Monsters close to the AI's own player.
  if (bot) {
    for (const mob of monstersNear(bot, 7)) {
      const key = `#bot|${mob.id}`;
      if (tick - (warned.get(key) ?? -9999) < 300) continue;
      warned.set(key, tick);
      sendEvent({ type: "threat", near: "", mob: short(mob.typeId), id: mob.id, at: cell(mob.location), distance: Math.round(dist(bot.location, mob.location)) });
    }
  }
  if (warned.size > 200) for (const [key, at] of warned) if (tick - at > 1200) warned.delete(key);
}

export function startWatch() {
  system.runInterval(() => {
    try {
      check();
    } catch {
      // keep watching
    }
  }, 10);

  world.afterEvents.entityDie.subscribe((event) => {
    const dead = event.deadEntity;
    if (dead.typeId !== "minecraft:player") return;
    const killer = event.damageSource?.damagingEntity;
    if (isBot(dead)) return; // reported with its position by the bot's own death handler
    sendEvent({
      type: "death",
      player: /** @type {any} */ (dead).name ?? "?",
      cause: String(event.damageSource?.cause ?? "unknown"),
      by: killer ? short(killer.typeId) : "",
    });
  });
}
