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
    parameters: obj({ ...xyz, positions }),
  },
  {
    name: "place_block",
    description: "Place a block item from your inventory at one or more empty positions. Each position must touch an existing solid block (extend sideways from an edge to build a bridge). Also plants saplings on dirt or grass. The result says what block is actually there afterwards.",
    parameters: obj({ item: { type: "string", description: "Item name without namespace, e.g. cobblestone, dirt, oak_sapling, crafting_table" }, ...xyz, positions }, ["item"]),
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
    parameters: obj({ item: { type: "string", description: "e.g. wooden_hoe, bone_meal" }, ...xyz }, ["item", "x", "y", "z"]),
  },
  {
    name: "fill_bucket",
    description: "Scoop a water or lava SOURCE block into an empty bucket from your inventory. Picking up lava needs the human's approval. To pour a bucket out, use place_block with item water_bucket or lava_bucket at the empty position.",
    parameters: obj(xyz, ["x", "y", "z"]),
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
    description: "Fight a mob: walk up to it and hit it (with a sword if you have one) until it dies or the hits run out. Take the id from the Entities line of observe. Picks up what it drops.",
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
    description: "Wait until morning (up to 2 minutes per call; call again if it is still night). Stops early if you are being hurt. Use it inside the closed shelter when there is nothing useful to do indoors.",
    parameters: obj({}),
  },
  {
    name: "emergency_sapling",
    description: "Last resort when wood is impossible: gives 2 oak saplings, but ONLY if the game confirms there is no log standing, no sapling planted, none in your inventory, none in the main chest and none lying on the ground, and only after the human says yes (it asks them for you). Plant both at once.",
    parameters: obj({}),
  },
  {
    name: "read_manual",
    description: `Open one topic of your Skyblock manual: how things work and the order to do them in. Read the topic before starting a kind of job you have not done before, or when something keeps failing. Topics: ${manualTopics()}.`,
    parameters: obj({ topic: { type: "string" } }, ["topic"]),
  },
  {
    name: "add_lesson",
    description: "Record one short lesson you learned the hard way (an approach that failed and what works instead, a spot that is unsafe, a rule of this world). Lessons are shown to you at the start of every later task, so write them as advice to your future self. Keep each under 200 characters; do not record ordinary progress here (use set_notes).",
    parameters: obj({ lesson: { type: "string" } }, ["lesson"]),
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
