// The actions offered to the AI model, in a provider-neutral shape.
// Each one is carried out by the add-on with the AI's real player.

const xyz = {
  x: { type: "integer", description: "Block x (east is +x)" },
  y: { type: "integer", description: "Block y (up is +y)" },
  z: { type: "integer", description: "Block z (south is +z)" },
};
const positions = {
  type: "array",
  description: "Several block positions as [x,y,z] triples, handled in order (max 24). Use instead of x/y/z to do many blocks in one call.",
  items: { type: "array", items: { type: "integer" }, minItems: 3, maxItems: 3 },
};
import { manualTopics } from "./manual.js";

const obj = (properties, required = []) => ({ type: "object", properties, required });
const confirm = { type: "boolean", description: "Only when you play solo and the game answered that this exact action is RISKY: send the same call again with confirm true to go ahead on your own judgment." };
const PLACES = "market (Trading Post), sand, forest, frost, mine (Ore Rock), jungle, mushroom, fields (Farm Fields)";

export const TOOLS = [
  {
    name: "observe",
    description: "Look around. Returns your position, health, hunger, inventory, known places, every non-air block near you with exact coordinates, and nearby entities and players. Use it before acting on coordinates you have not seen this task.",
    parameters: obj({ radius: { type: "integer", description: "How far to scan, 2-12 blocks. Default 7." } }),
  },
  {
    name: "move_to",
    description: "Walk to stand in the block column x,z with your feet at height y. You walk like a player: on solid ground, stepping up 1 block and dropping at most 3. Paths never touch lava or cross gaps. Most other actions walk into reach on their own.",
    parameters: obj(xyz, ["x", "y", "z"]),
  },
  {
    name: "come_to_player",
    description: "Walk to the human player (or to the named player).",
    parameters: obj({ name: { type: "string" } }),
  },
  {
    name: "mine_block",
    description: "Break one or more blocks with your best tool and pick up the drops. Walks into reach first. Takes real time. Stone-type blocks drop nothing without a pickaxe. The result says what was actually picked up; drops can be lost over the edge. Risky blocks (touching water or lava, or a log when there is no sapling) are sent to the human for approval automatically.",
    parameters: obj({ ...xyz, positions, confirm }),
  },
  {
    name: "place_block",
    description: "Place a block item from your inventory at one or more empty positions. Each position must touch an existing solid block (extend sideways from an edge to build a bridge). Also plants saplings on dirt or grass. The result says what block is actually there afterwards.",
    parameters: obj({ item: { type: "string", description: "Item name without namespace, e.g. cobblestone, dirt, oak_sapling, crafting_table" }, ...xyz, positions, confirm }, ["item"]),
  },
  {
    name: "look_in_chest",
    description: "Walk to a chest and list what is in it.",
    parameters: obj(xyz, ["x", "y", "z"]),
  },
  {
    name: "take_from_chest",
    description: "Take items out of a chest. Omit item (or use \"all\") to take everything.",
    parameters: obj({ ...xyz, item: { type: "string" }, count: { type: "integer" } }, ["x", "y", "z"]),
  },
  {
    name: "put_in_chest",
    description: "Store items from your inventory in a chest. Omit count to store all of that item. The result gives the chest's count before and after.",
    parameters: obj({ ...xyz, item: { type: "string" }, count: { type: "integer" } }, ["x", "y", "z", "item"]),
  },
  {
    name: "craft",
    description: "Craft an item using normal Minecraft recipes and your inventory. Small recipes (planks, sticks, crafting_table, torch) work anywhere; the rest need a placed crafting_table within reach. count is how many items you want. Name the wood for planks (oak_planks).",
    parameters: obj({ item: { type: "string" }, count: { type: "integer", description: "Default 1" } }, ["item"]),
  },
  {
    name: "harvest_generator",
    description: "Routine: collect cobblestone from the island's recorded cobblestone generator until you have gained `count`, then (unless deposit is false) store it in the main chest. Needs a pickaxe in your inventory. One call does the whole job and reports real before/after counts.",
    parameters: obj({ count: { type: "integer", description: "How many cobblestone to collect (max 128). Default 8." }, deposit: { type: "boolean", description: "Store the cobblestone in the main chest afterwards. Default true." } }),
  },
  {
    name: "use_item_on",
    description: "Use an item from your inventory on a block: a hoe on dirt or grass makes farmland; bone_meal on a crop, sapling or grass makes it grow. The result says what actually changed. To plant seeds or pour a bucket use place_block instead.",
    parameters: obj({ item: { type: "string", description: "e.g. wooden_hoe, bone_meal" }, ...xyz, confirm }, ["item", "x", "y", "z"]),
  },
  {
    name: "fill_bucket",
    description: "Scoop a water or lava SOURCE block into an empty bucket from your inventory. Picking up lava needs the human's approval. To pour a bucket out, use place_block with item water_bucket or lava_bucket at the empty position.",
    parameters: obj({ ...xyz, confirm }, ["x", "y", "z"]),
  },
  {
    name: "eat",
    description: "Eat a food item from your inventory (bread, apple, melon_slice, baked_potato, cooked meat...). Only works when hunger is below 20. The result gives hunger before and after.",
    parameters: obj({ item: { type: "string" } }, ["item"]),
  },
  {
    name: "smelt",
    description: "Smelt items in a placed furnace within reach, waiting until they are done and taking the results back (about 10 seconds per item, max 8 per call). cobblestone -> stone, any log -> charcoal, sand -> glass, raw meat or potato -> cooked food, raw_iron -> iron_ingot. Needs fuel in your inventory: coal or charcoal smelts 8 each, a log or plank 1.5, a stick 0.5.",
    parameters: obj({ item: { type: "string" }, count: { type: "integer", description: "Default 1, max 8" }, fuel: { type: "string", description: "Optional: which fuel item to burn" } }, ["item"]),
  },
  {
    name: "attack",
    description: "Fight a mob: walk up to it and hit it with your best sword until it dies or the hits run out. If it cannot be reached on foot and you carry a bow and arrows, it is shot instead. Stops with RETREAT when your health gets low. Take the id from the Entities line of observe. Picks up what it drops.",
    parameters: obj({ id: { type: "string", description: "Entity id from observe, e.g. -8589934585" }, hits: { type: "integer", description: "Default 8, max 15" } }, ["id"]),
  },
  {
    name: "give_to_player",
    description: "Walk to the human player and hand them items from your inventory (they land at their feet). Use it when they need something you have, e.g. more blocks while they build.",
    parameters: obj({ item: { type: "string" }, count: { type: "integer", description: "Default: all you have of it" }, name: { type: "string", description: "Player name; default the human who is online" } }, ["item"]),
  },
  {
    name: "journal",
    description: "Write one entry in your adventure journal: something worth remembering weeks from now. Firsts (first cobblestone, first melon), mishaps and near-death moments, who built what, finished projects, a joke that landed, something the human said they like. One or two sentences, written as you would tell the story later. Only things that really happened. Not for routine progress (use set_notes).",
    parameters: obj({ entry: { type: "string" } }, ["entry"]),
  },
  {
    name: "recall",
    description: "Search your whole adventure journal by keywords (the task message only shows the latest entries). Use it when the human asks 'remember when...' or before telling a story from the past.",
    parameters: obj({ query: { type: "string" } }, ["query"]),
  },
  {
    name: "project",
    description: "Manage your own long-term projects (a warehouse, a second platform, a tree farm...). action 'start' creates one with a name you choose, why you want it, and its stages; 'update' changes stages or progress (send the full stage list); 'finish' or 'drop' closes it. Open projects are shown to you at the start of every task. A project that changes or removes something the human built needs their yes first: ask with say, and start it only after they agree.",
    parameters: obj(
      {
        action: { type: "string", enum: ["start", "update", "finish", "drop"] },
        name: { type: "string", description: "Your name for the project" },
        why: { type: "string" },
        stages: {
          type: "array",
          description: "Ordered stages, each with what must be true and where it stands, e.g. {goal:'Gather 300 cobblestone', progress:'180/300'}",
          items: { type: "object", properties: { goal: { type: "string" }, progress: { type: "string" } }, required: ["goal"] },
        },
      },
      ["action", "name"]
    ),
  },
  {
    name: "remember_about_myself",
    description: "Record something about who you are becoming in this world: a taste you have developed (a material, a building style), a running joke, an opinion, a habit. Base it on what you actually did or said. These are shown to you every task so you stay the same character. Max 15; the oldest drop off.",
    parameters: obj({ fact: { type: "string" } }, ["fact"]),
  },
  {
    name: "build_shelter",
    description: "Routine: build a stone hut in one call. 5x5 footprint with a 3x3 room, 2 high inside, full roof, one doorway, no door. Give the corner with the LOWEST x and z of the 5x5 area, and y = the floor level (the y of the blocks you walk on, e.g. 64). It lays any missing floor too, so the site may hang off the island's edge as long as it touches it. Needs up to 80 cobblestone in your inventory (it tells you how many). The area above the floor must be empty. Choose a site within 4 blocks of the main chest, crafting table or furnace so they stay usable from inside, and away from the generator, the farm and saplings. Safe to call again: it only places what is missing.",
    parameters: obj({ ...xyz, item: { type: "string", description: "Building block, default cobblestone" } }, ["x", "y", "z"]),
  },
  {
    name: "take_shelter",
    description: "Walk into your shelter and close the doorway behind you with two blocks. Use it at dusk, when hurt, or when monsters you cannot beat are near. Keep 2 cobblestone on you for this.",
    parameters: obj({}),
  },
  {
    name: "leave_shelter",
    description: "Open the shelter's doorway again (in the morning, or when it is safe).",
    parameters: obj({}),
  },
  {
    name: "wait_for_day",
    description: "With a bed placed: sleeps in it and the night is over in seconds. Without a bed: stands and waits up to 2 minutes per call, which is almost always a waste; work instead, and use this only to heal in the shelter when health is low.",
    parameters: obj({}),
  },
  {
    name: "emergency_sapling",
    description: "Last resort when wood is impossible: gives 2 oak saplings, but ONLY if the game confirms there is no log standing, no sapling planted, none in your inventory, none in the main chest and none lying on the ground. Plant both at once.",
    parameters: obj({ confirm }),
  },
  {
    name: "farm",
    description: "Routine for the whole farm in one call. action 'forage': spends bone meal (count, default 2) on green grass blocks near you and breaks the wild grass that grows; some of it drops the current season's Seed Mix (see the Season line in observe). action 'tend' (default): harvests every ripe crop and replants it with its own seed, picks melons, pumpkins and sugar cane, sows empty farmland with the seeds you carry that suit the season (keeping the last 2 of each established crop and keeping wrong-season seeds back), and plants up to two Seed Mixes, each of which becomes one random crop of its season (set bone_meal true to also spend bone meal on growing crops). action 'make': lays out a farm at x,y,z = a ground block you walk on that is at least one block in from every edge: digs the water hole there, fills it from a water_bucket or an ice block you carry, tills up to count (default 8, at most 64) dirt or grass blocks around it with your hoe, and sows them. Needs a hoe, and water or ice unless a water source is already at that position.",
    parameters: obj({ action: { type: "string", enum: ["tend", "make", "forage"] }, ...xyz, count: { type: "integer", description: "make: farmland blocks wanted, default 8. forage: bone meal to spend, default 2" }, bone_meal: { type: "boolean" }, radius: { type: "integer" } }),
  },
  {
    name: "chop_tree",
    description: "Routine: fell the nearest tree (or the one nearest x,z) the safe way in one call: breaks its leaves first for saplings, sticks and apples, then the trunk bottom-up, then replants a sapling where it stood. If the leaves give no sapling and you have none, the trunk is left standing. Reports the logs and saplings gained.",
    parameters: obj({ x: { type: "integer" }, z: { type: "integer" } }),
  },
  {
    name: "bank",
    description: "Routine: walk to the main chest and store everything except a working kit (best pickaxe, best sword, bow, arrows, shield, food, torches, a bed, 16 cobblestone). keep names extra items to hold on to for the next job (e.g. [\"cobblestone\", \"oak_planks\"]). Do this before any risky work and whenever your pockets fill up: what is in the chest cannot be lost by dying.",
    parameters: obj({ keep: { type: "array", items: { type: "string" } } }),
  },
  {
    name: "kit",
    description: "Routine: take a working kit out of the main chest in one call: the best pickaxe and sword, armor, bow, shield, arrows, 16 food, 16 cobblestone, 8 torches. The first thing to do after a death or with empty pockets. It tells you what is still missing so you can buy it at the Trading Post.",
    parameters: obj({}),
  },
  {
    name: "missions",
    description: "List today's contracts (three small paid jobs, new every day) and every open mission, with progress as the game itself measures it, and your coins. Missions pay coins the moment their check passes; they can be done in any order. The next few are already shown in every observe.",
    parameters: obj({}),
  },
  {
    name: "go_to",
    description: `Walk to another island by name: ${PLACES}. Works once there is a bridge (the Trading Post has one from the start). Reports what the island offers.`,
    parameters: obj({ place: { type: "string" } }, ["place"]),
  },
  {
    name: "build_bridge",
    description: `Routine: build a flat bridge from where you stand toward another island (${PLACES}) or toward x,z. One call places as many blocks as you carry (and time allows) and says how many cells are left; call it again with the same target from anywhere to carry on along the same line. Stand on the edge nearest the target, on the same floor level as it (all islands are at the home island's floor level). Bank valuables first: you work over the void.`,
    parameters: obj({ place: { type: "string", description: "Island name, or omit and give x and z" }, x: { type: "integer" }, z: { type: "integer" }, width: { type: "integer", description: "1 (default) or 2" }, item: { type: "string", description: "Default cobblestone" } }),
  },
  {
    name: "build_structure",
    description: "Routine: build a whole building from a plan, block by block with your own hands. kind: 'tower' (5x5, a stair winds up inside to a battlemented top; height 6-24 wall layers, default 10, about 21 blocks per layer), 'house' (default 7x7, walls 3 high, door, windows, flat roof, about 170 blocks), 'hall' (default 9x13, walls 4 high, pillars, wide doorway, about 410 blocks), 'wall' (a ring around a rectangle: height 1 is a rim that stops you and your drops falling off, 3 adds battlements and a gate against monsters), 'platform' (flat floor). x,y,z = the corner with the LOWEST x and z, y = the floor level you walk on. It lays missing floor, so it may stand over open air as long as it touches ground. Windows are glazed if you carry glass. The door is put on a side that has ground outside. The first call records the building under `name`; when it stops (out of blocks, out of time) call again with just the name to carry on. Bring the blocks first: harvest_generator with deposit false.",
    parameters: obj({
      kind: { type: "string", enum: ["tower", "house", "hall", "wall", "platform"] },
      name: { type: "string", description: "Your name for the building. Use the same name to carry on with it." },
      ...xyz,
      width: { type: "integer", description: "Size along x (house, hall, wall, platform)" },
      length: { type: "integer", description: "Size along z" },
      height: { type: "integer", description: "Wall layers" },
      door: { type: "string", enum: ["north", "south", "west", "east"], description: "Side for the door or gate (north = low z, west = low x). Default: the nearest side with ground outside." },
      item: { type: "string", description: "Building block, default cobblestone. stone_bricks look grander." },
    }),
  },
  {
    name: "build_machine",
    description: "Routine: build an automatic machine from parts you carry. kind 'cane_farm' or 'bamboo_farm': a row of plants (length 2-7), each with an observer that notices when it is tall and a piston that cuts it, a water channel and hoppers that carry the pieces to a chest; it harvests itself for ever. kind 'auto_smelter': chests and hoppers around a furnace, so what you put in the top chest comes out smelted in the bottom one. x,y,z = the corner with the LOWEST x and z, y = the ground level (the blocks you walk on); it needs solid ground under all of it and empty space above. If parts are missing it lists exactly which, and where each comes from. read_manual redstone explains how they work.",
    parameters: obj({ kind: { type: "string", enum: ["cane_farm", "bamboo_farm", "auto_smelter"] }, name: { type: "string" }, ...xyz, length: { type: "integer", description: "Plants in a farm, 2-7 (default 6)" } }, ["kind", "x", "y", "z"]),
  },
  {
    name: "light_area",
    description: "Routine: place torches from your inventory on a grid over the ground around you, skipping spots that are already lit. Lit ground spawns no monsters. radius 3-16, default 8.",
    parameters: obj({ radius: { type: "integer" } }),
  },
  {
    name: "build_portal",
    description: "Routine: build a Nether portal frame (4 wide along x, 5 tall) standing on existing floor and light it. Needs 10 obsidian, 4 cobblestone and flint_and_steel in your inventory. x,y,z = the lowest-x end of the row of 4 floor blocks it will stand on, y = the floor level. The 2x3 space inside must be empty.",
    parameters: obj(xyz, ["x", "y", "z"]),
  },
  {
    name: "sleep_in_bed",
    description: "Sleep in a bed within reach to skip the night (place one first with place_block item bed). Only at night, and not with monsters close by.",
    parameters: obj({}),
  },
  {
    name: "market",
    description: "The Trading Post right now: what is in demand this hour (pays double), this hour's shelf and the item on sale, the staples that are always there, every selling price, and your coins. The shelf and the goods in demand change every hour. Can be read from anywhere.",
    parameters: obj({}),
  },
  {
    name: "sell",
    description: "Sell items from your inventory to the post for coins. Only while standing at the Trading Post. Sold in whole lots; omit count to sell every full lot you carry. item 'all' sells every full lot of everything except food, arrows, coal, ingots and diamonds.",
    parameters: obj({ item: { type: "string" }, count: { type: "integer" } }, ["item"]),
  },
  {
    name: "buy",
    description: "Buy from the Trading Post with coins. Only while standing there. count is the number of lots (default 1). Staples are always there; shelf items only in the hours they are on the shelf (market shows which).",
    parameters: obj({ item: { type: "string" }, count: { type: "integer", description: "Lots, default 1" } }, ["item"]),
  },
  {
    name: "auction",
    description: "The auction house at the Trading Post, where players sell to each other at their own prices. action 'browse' (from anywhere) lists what is up; 'list' puts count of an item from your inventory up for a total price in coins (stackable goods only, max 8 listings); 'buy' buys listing id; 'take_back' returns your own listing id. You are paid when someone buys, and told in a later tool result.",
    parameters: obj({ action: { type: "string", enum: ["browse", "list", "buy", "take_back"] }, item: { type: "string" }, count: { type: "integer" }, price: { type: "integer", description: "Total coins for the whole listing" }, id: { type: "integer" } }, ["action"]),
  },
  {
    name: "spawner",
    description: "Spawners here are loot machines: a placed spawner spawns no mobs, it makes its mob's drops by itself around the clock (also while you are away), up to 6 hours' worth. Buy them at the Trading Post (buy skeleton_spawner etc; market shows prices). action 'list' shows yours, what they hold and what they make per hour; 'place' puts one of kind at x,y,z, or adds to the stack if one of the same kind is already there (a stack multiplies the output; count = how many to add); 'collect' takes the drops into your inventory; 'sell' sells the drops straight from the spawner at the post's current prices, wherever it stands (collect and sell with no x,y,z go round every spawner you own); 'pick_up' takes the whole stack back as items. Kinds: chicken (feathers, chicken), zombie (rotten flesh, some carrots and potatoes), cow (leather, beef), skeleton (bones, arrows), spider (string, spider eyes), creeper (gunpowder), iron_golem (iron ingots).",
    parameters: obj({ action: { type: "string", enum: ["list", "place", "collect", "sell", "pick_up"] }, kind: { type: "string", description: "For place: which kind. For collect and sell without a position: only spawners of this kind." }, ...xyz, count: { type: "integer" } }, ["action"]),
  },
  {
    name: "read_manual",
    description: `Open one topic of your Skyblock manual: how things work and the order to do them in. Read the topic before starting a kind of job you have not done before, or when something keeps failing. Topics: ${manualTopics()}.`,
    parameters: obj({ topic: { type: "string" } }, ["topic"]),
  },
  {
    name: "lesson",
    description: "Manage the short list of lessons you leave for your future self (shown with ids and votes at the start of every task; 12 at most). action 'add' saves a new one; 'replace' rewrites lesson id with better text; 'upvote' marks lesson id as having proved right again; 'drop' removes one that turned out wrong or useless. A lesson that repeats an existing one is refused: upvote or replace the old one. Write what to DO differently (what to carry, buy, build, where to stand), under 200 characters. A lesson that only says what to avoid expires in a day and a half unless upvoted. A lesson may never say to stop playing or wait for a human.",
    parameters: obj({ action: { type: "string", enum: ["add", "replace", "upvote", "drop"] }, id: { type: "integer" }, text: { type: "string" } }, ["action"]),
  },
  {
    name: "wait",
    description: "Do nothing for some seconds (max 120), e.g. while a sapling grows.",
    parameters: obj({ seconds: { type: "integer" } }, ["seconds"]),
  },
  {
    name: "say",
    description: "Say something in the game chat while you are still working (a question, or a short progress note on a long job). Your final answer for a task is sent to chat automatically, so do not repeat it with this.",
    parameters: obj({ message: { type: "string" } }, ["message"]),
  },
  {
    name: "remember_place",
    description: "Save a named location (for example a farm or a second chest) so it is listed under known places from now on. Set forget to true to remove a name.",
    parameters: obj({ name: { type: "string" }, ...xyz, forget: { type: "boolean" } }, ["name"]),
  },
  {
    name: "set_notes",
    description: "Replace your private long-term notes: goals, plans, what is finished, what the human prefers. Each task starts with a fresh conversation and only these notes, the known places and the last few task summaries carry over.",
    parameters: obj({ notes: { type: "string" } }, ["notes"]),
  },
];
