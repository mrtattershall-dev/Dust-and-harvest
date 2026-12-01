// Some items are a plain game item with a label on it that says what it
// really is: a spawner cage of a certain kind, a seed packet of a certain
// season. Everything that lists or counts items uses these names, so a
// "skeleton_spawner" or a "spring_seed_mix" reads as itself, not as
// "mob_spawner" or "paper".
import { mixName, mixSeasonOf } from "./seasons.js";
import { kindOfStack, spawnerItemName } from "./spawners.js";
import { short } from "./util.js";

/** The name to show and match for an item stack. */
export function labelOf(stack) {
  const kind = kindOfStack(stack);
  if (kind) return spawnerItemName(kind);
  const season = mixSeasonOf(stack);
  if (season) return mixName(season);
  return short(stack.typeId);
}
