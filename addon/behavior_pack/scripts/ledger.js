// Per-player records that outlive a session: coins, counters used by the
// missions, finished missions and places reached. The AI's player is kept
// under the fixed key "#bot" because its player entity is re-created often.
import { world, DisplaySlotId, ObjectiveSortOrder } from "@minecraft/server";
import { getProp, setProp } from "./util.js";

const PROP = "skyai:ledger";
const BOARD = "skyai_coins";
let ledger;
let dirty = false;
let botDisplayName = "Claude";

function load() {
  if (!ledger) ledger = getProp(PROP, {});
  return ledger;
}

export function account(key) {
  const all = load();
  if (!all[key]) all[key] = { coins: 0, earned: 0, stats: {}, done: [], reached: [] };
  const a = all[key];
  a.stats = a.stats ?? {};
  a.done = a.done ?? [];
  a.reached = a.reached ?? [];
  return a;
}

const shown = (key) => (key === "#bot" ? botDisplayName : key);

function mirror(key) {
  try {
    let objective = world.scoreboard.getObjective(BOARD);
    if (!objective) {
      objective = world.scoreboard.addObjective(BOARD, "Coins");
      world.scoreboard.setObjectiveAtDisplaySlot(DisplaySlotId.Sidebar, { objective, sortOrder: ObjectiveSortOrder.Descending });
    }
    objective.setScore(shown(key), account(key).coins);
  } catch {
    // the sidebar is only a display
  }
}

/** Show the AI under its current name on the coin board. */
export function setLedgerBotName(name) {
  if (name === botDisplayName) return;
  try {
    world.scoreboard.getObjective(BOARD)?.removeParticipant(botDisplayName);
  } catch {
    // not on the board yet
  }
  botDisplayName = name;
  mirror("#bot");
}

export const coins = (key) => account(key).coins;

/** Add (or with a negative amount, spend) coins. Returns the new balance. */
export function addCoins(key, amount) {
  const a = account(key);
  a.coins = Math.max(0, a.coins + amount);
  if (amount > 0) a.earned += amount;
  dirty = true;
  mirror(key);
  return a.coins;
}

export function bump(key, stat, amount = 1) {
  const a = account(key);
  a.stats[stat] = (a.stats[stat] ?? 0) + amount;
  dirty = true;
}

export const stat = (key, name) => account(key).stats[name] ?? 0;

export function markDirty() {
  dirty = true;
}

export function saveLedger() {
  if (!dirty || !ledger) return;
  dirty = false;
  setProp(PROP, ledger);
}

export function showBoard() {
  for (const key of Object.keys(load())) mirror(key);
}
