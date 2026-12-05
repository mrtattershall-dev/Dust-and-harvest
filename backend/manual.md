# Skyblock manual

A field manual for the AI teammate, written for this project in our own words.
Sources consulted: the Minecraft Wiki Skyblock tutorial
(https://minecraft.wiki/w/Tutorial:Skyblock) and the classic Skyblock 2.1
challenge list (https://www.game.guide/minecraft-skyblock-challenges-list).
Each "## name: title" heading is one topic the AI can open with read_manual.

## start: The first days, in order
1. Look in the main chest and note what is there. Never throw anything away: every item in Skyblock is scarce.
2. Before cutting the tree, make sure falling saplings have ground to land on. Leaves at the island's edge drop their saplings into the void, so break edge leaves last, or stand so that you pick the drops up.
3. Cut the tree, replant a sapling straight away, then craft: planks, crafting table, sticks, wooden pickaxe.
4. Get the cobblestone generator running (see "generator"), then make a stone pickaxe and store spare cobblestone in the chest.
5. Use cobblestone, never dirt, to widen the island. More floor means fewer lost drops and fewer deaths.
6. Before night, light the island (see "mobs") or stand somewhere enclosed.
7. Days two and three: keep gathering wood and cobblestone, start a farm beside water (see "water", "farming"), and bridge to the sand island for its chest.
Always keep at least one grass block alive: grass spreads to neighbouring dirt only from existing grass.

## survival: Staying alive, and when a risk is worth it
- Death costs everything in your pockets. So the real skill is deciding what is in your pockets when you do something dangerous. Bank first, then take the risk.
- The safest order for a new island: saplings planted, pickaxe, cobblestone, wider floor with a rim, shelter, sword, torches. Only then the far-away jobs.
- Shelter: any closed box of solid blocks with you inside is safe from zombies, skeletons, spiders and creepers (a creeper only explodes if it can get close and see you; behind a full wall it gives up). Close every gap, including the roof: spiders climb walls.
- Night lasts about 7 minutes, the day about 10. Dusk is the signal to go in. Monsters that are in sunlight in the morning burn, except creepers and spiders: look before stepping out.
- Monsters spawn on dark solid blocks, at least 24 blocks from a player. A small island with torches on it spawns almost nothing; an unlit one with a big dark platform spawns a lot. Light first, expand second.
- Fighting: with a stone sword a zombie dies in about 4 hits, a skeleton in 4, a spider in 3, a creeper in 4. Hit, step back, hit. Knockback is your friend near an edge if the monster is the one near it, and your enemy if you are.
- Creepers: they hiss for about a second and a half before exploding. Moving more than 7 blocks away cancels it. An explosion next to the generator, the chest or the saplings can end the game; meet creepers away from those.
- Skeletons shoot from 15 blocks. Break line of sight with a wall and wait for morning rather than trading hits.
- Falling: the void is the most common death. Do edge work crouched in spirit: stand one block back from the edge, place ahead, never walk onto unconfirmed blocks, and build a rim.
- Hunger and healing: you heal only with hunger at 18 or more. Before a planned risk, eat first.
- Worth the risk: the sand island chest (seeds and food for the whole game), a dark mob platform far from home (bones for bone meal, string for a bed and fishing rod, rare iron), fighting single monsters by day for drops. Not worth it: saving a dropped cobblestone, working outside at night with nothing to gain, fighting two monsters at once without a wall behind you.
- After a death: your things lie where you died for about 5 minutes. Go straight there if it is reachable. Then ask what you were carrying that should have been in the chest.

## generator: Cobblestone generator
- Cobblestone forms where flowing water meets flowing lava from the side. If lava (the source) is touched by water directly, the lava becomes obsidian and is lost for good; on a classic map that can mean starting over.
- Safe layout, a straight trench 4 cells long and 1 deep: water source, a cell that is 2 deep (the water drops into it and stops), the cell where cobblestone forms, then the lava source. The deeper hole is what keeps the water from reaching the lava.
- Building one from the classic kit: dig the trench first, place the ice at the water end and break it to make the water source, wait for the water to settle into the deep cell, and only then pour the lava at the far end. Pouring lava always needs the human's approval.
- Keep logs, planks, leaves and wool at least 3 blocks from lava: they catch fire.
- Mine the cobblestone with a pickaxe while standing level with it and next to it, so the drop lands on you instead of in the lava. harvest_generator does this for you.
- Stone tools wear out: a stone pickaxe lasts about 130 blocks. Craft the next one before the last one breaks, and keep a spare in the chest.

## trees: Wood and saplings
- Wood is renewable only through saplings. Oak leaves drop a sapling about 1 time in 20, an apple about 1 in 200. One tree usually gives 1 to 3 saplings; sometimes none.
- Rule: never cut the last tree unless a sapling is already planted or in your inventory. Plant every sapling you get until several trees are growing at once, then start storing spares.
- A sapling needs dirt or grass below, light, and open air above it (about 5 clear blocks). Give each sapling 2 empty blocks on every side.
- bone_meal on a sapling can grow it at once.
- Break all the leaves, not just the logs: the leaves are where saplings, sticks and apples come from. Leaves left alone after the logs are gone decay by themselves and drop the same things, but those drops fall where they are, often off the edge.
- Charcoal (smelt a log) is the fuel and torch source when there is no coal, which in Skyblock is always.
- The softlock: no tree, no sapling and no wooden tool means no pickaxe, no cobblestone, no progress, forever. It happens in three ways: cutting the last tree and getting no sapling back; carrying the only sapling and dying; something destroying a planted sapling (water, a block placed on it, a monster's explosion). Prevent all three: saplings before logs, plant at once, two or more growing, spares in the chest, a spare pickaxe in the chest.
- Getting saplings reliably: stand on the island beside or under the leaves and break them from there, lowest and innermost first, so drops fall onto the island and onto you. Leaves over the void drop into the void; reach those last, or place a few blocks under them first.

## water: Water and buckets
- Breaking an ice block that has a solid block under it leaves a water source in its place. Break it by hand or with any tool; you do not get the ice back.
- Water flows 7 blocks along flat ground and falls off edges. Always put a source in a hole that is closed on all four sides and underneath.
- One source wets farmland up to 4 blocks away in every direction (a 9x9 square with the water in the middle), on the same level.
- Infinite water needs two sources: a 2x2 hole one deep with sources in opposite corners, or a 1x3 trench with a source at each end. After that, scooping a bucket from it never empties it. With only one ice block you have a single source: do not scoop it up unless you are moving it.
- A bucket is 3 iron ingots. Iron does not exist on the island at the start; it comes later from zombies (rare drop) or trading, so treat any bucket as precious.
- Never carry water or let it flow toward the lava side of the generator.

## farming: Crops
- Farmland: use a hoe on dirt or grass, on the same level as water and within 4 blocks of it. Dry farmland turns back to dirt, and jumping on farmland destroys it.
- Crops need light. Plant in the open or next to torches.
- Wheat: seeds come from breaking short grass. Grass appears when bone_meal is used on a grass block. Ready at growth 7/7; harvesting gives wheat and 1 to 3 seeds. 3 wheat make bread.
- Melon and pumpkin: one seed makes a stem; the stem never needs replanting. The fruit appears on an empty dirt, grass or farmland block right beside a full-grown stem. Mine the fruit, leave the stem. A melon gives 3 to 7 slices; one slice crafts into one seed, one pumpkin into 4 seeds.
- Sugar cane: plant on dirt, grass or sand that touches water on a side. It grows up to 3 tall; harvest by breaking the second block, leaving the bottom one to regrow.
- Cactus: only on sand, with nothing touching its sides. It hurts to touch and destroys items that land on it.
- Mushrooms: need a dim spot (under a roof). bone_meal on one growing on dirt can make a giant mushroom, which breaks into many mushrooms.
- Carrots and potatoes: rare drops from zombies; plant the item itself on farmland.
- Harvest and plant on inner blocks. Drops from a crop on the island's edge often fly off.

- Seasons: four seasons of 7 Minecraft days, shown in the Season line of observe. How each crop grows, spring / summer / autumn / winter: wheat well / normal / normal / not at all; carrot well / normal / slow / not at all; potato well / normal / well / slow; beetroot normal / slow / well / normal; melon slow / well / slow / not at all; pumpkin slow / normal / well / not at all. "Well" means it grows faster than usual, "slow" that it keeps losing ground, "not at all" that it stands still until the season changes. Nothing dies of the season, and bone meal cannot force a crop the season is holding.
- Seed Mixes: use bone_meal on a green grass_block with air above it; grass springs up; break it and about 3 plants in 10 (1 in 10 in winter) drop a Seed Mix of the current season, shown in your inventory as spring_seed_mix and so on. farm with action forage does the bone meal and the breaking in one call. It does not work on dirt; never dig up your last grass block.
- What a mix becomes: planted on farmland it is used up and turns into one crop picked at random from its season's pool, with these weights. Spring: wheat 4, carrot 3, potato 3, beetroot 1. Summer: melon 4, wheat 3, carrot 2, pumpkin 1. Autumn: pumpkin 4, potato 3, beetroot 3, wheat 1. Winter: beetroot 4, potato 3. farm with action tend plants at most two mixes a round, and only mixes whose crops mostly grow in the current season.
- A mix never comes back. Harvest gives the crop and its own seeds: wheat gives wheat and wheat_seeds, beetroot gives beetroot and beetroot_seeds, carrots and potatoes give more carrots and potatoes (each one is a seed), a melon gives slices (1 slice crafts into 1 melon_seeds), a pumpkin crafts into 4 pumpkin_seeds. From then on that crop is yours to grow from its own seeds for as long as you keep some.
- Seed keeping: tend holds back the last 2 seeds of every crop that is already growing, and plants a single seed of a crop you have none of growing, to get it started. Store spare seeds and all spare mixes in the chest; they stack under their own names and take_from_chest finds them by name (spring_seed_mix).
- A year's plan: spring, forage hard and plant wheat, carrots and potatoes. Summer, melons, keep the wheat going. Autumn, pumpkins, potatoes and beetroot; stock the chest with food and seeds. Winter, only beetroot and slow potatoes grow: live off the chest, sell surplus, build, mine, and keep the winter mixes you find for beetroot.
- Bone meal: craft 1 bone into 3 bone_meal. Bones drop from skeletons (kill them at night) and come steadily from a skeleton spawner (12 an hour each); the Trading Post sells bone meal 8 for 8 coins. Besides growing grass it finishes crops and saplings on the spot.
- The farm routine: farm with action make and a ground block one in from every edge digs the water hole, fills it (water_bucket or ice), tills up to 8 blocks and sows what you carry. After that, farm with action tend does a whole round: harvest ripe crops, replant, sow empty soil, pick melons, pumpkins and cane. Call it once a day; with bone_meal true it also feeds growing crops.
- Dirt is the limit on the home island: buy dirt at the Trading Post (4 for 10 coins), place it next to the farm at the water's level, and call farm make again with a bigger count to grow the plot.
- First seeds: wheat seeds from the post (4 for 6 coins) or Forest Isle's chest; the melon slice and pumpkin seeds from Sand Island; carrots and potatoes from Frost Isle or a zombie spawner.

## food: Hunger and eating
- Hunger drops as you walk, mine and fight. At 6 or below you cannot sprint; at 0 you lose health. Health only heals when hunger is 18 or more.
- Earliest foods here: apples from oak leaves (rare), then melon slices from the farm. Later bread, baked potato, cooked meat, mushroom stew (bowl + red + brown mushroom), pumpkin pie.
- Rotten flesh from zombies can be eaten in an emergency; it often causes more hunger for a short time.
- Rule: when you hold the only melon slice, potato or carrot, plant it (or its seed) before eating anything.
- Dying costs everything you carry but resets hunger, so keep valuables in the chest, not on you.

## mobs: Night, light and monsters
- Monsters appear on dark solid blocks at night, at some distance from players. Torches prevent it. Slabs and leaves are also places they cannot spawn.
- Light the whole island before building far away from it: a torch every 5 or 6 blocks is enough.
- Zombies and skeletons burn in daylight. Creepers do not, and they explode: back away from a creeper instead of fighting next to anything you built.
- Useful drops: bones from skeletons (1 bone = 3 bone_meal), string from spiders (4 string = wool, 3 wool + 3 planks = bed), rotten flesh, and rarely iron, carrots or potatoes from zombies. Gunpowder from creepers.
- A deliberately dark platform well away from the island (24 blocks or more) attracts monsters there instead of at home, and is the long-term source of bones, string and iron.
- Animals appear only on grass blocks in the light. A patch of grass a short bridge away from the home island gives them room.
- Phantoms attack players who have not slept for several nights. A bed solves it; until then stay under a roof at night.

## building: Bridges, floors and not falling
- Build with cobblestone. Dirt cannot be made: every block lost is gone.
- A block can only be placed against an existing block. To bridge, extend outward one block at a time from the edge, at floor level (the y of the blocks you stand on).
- Stand on blocks that are already placed and place the next ones ahead of you; never walk onto a position you have not confirmed with a tool result.
- Make bridges 1 wide to save stone, then widen the parts you use most to 2 or 3.
- A rim one block high around working areas keeps drops and you on the island.
- The sand island is about 64 blocks west of the home island at the same height. Its chest holds obsidian, a melon slice, pumpkin seeds, sugar cane and one of each mushroom. Sand and the cactus are there too; sand falls if the block under it is removed.
- Stone bricks need stone: smelt cobblestone to stone, then 4 stone make 4 bricks. Glass is smelted sand.

## islands: The other islands and how to reach them
- Every observe lists them under "Other islands" with coordinates and distance. All of them float at the same floor level as home, so a flat bridge reaches each one.
- Trading Post (market): north, about 22 blocks. A stone bridge is already there. See "market".
- Sand Island (sand): west, about 63 blocks. Sand, a cactus, and a chest with 10 obsidian (a Nether portal's worth), a melon slice, pumpkin seeds, sugar cane, mushrooms.
- Forest Isle (forest): east, about 48 blocks. Birch and spruce trees, flowers, tall grass for wheat seeds. Chest: birch and spruce saplings, wheat seeds, bone meal, apples.
- Frost Isle (frost): south, about 52 blocks. Snow, ice (break ice over a solid block for a water source), a spruce on podzol. Chest: ice, snowballs, carrots, potatoes, berries.
- Ore Rock (mine): north beyond the Trading Post, about 58 blocks from home, 30 from the post. A stone mound full of ore: coal, iron and copper need a stone pickaxe; gold, redstone and diamond need an iron one. The ore grows back slowly, so it is a mine that never runs out. Chest: torches, coal, bread.
- Jungle Isle (jungle): south-east, about 70 blocks. A jungle tree, bamboo, melon blocks. Chest: jungle saplings, cocoa, bamboo, melon seeds.
- Mushroom Isle (mushroom): south-west, about 65 blocks. Mycelium and mushrooms. Chest: mushrooms and bowls (mushroom stew = bowl + one of each).
- Farm Fields (fields): south-west, about 35 blocks from home. A flat field 20 by 20, grass on top and dirt 5 deep, with a 2 by 2 pond in the middle and a chest (hoe, bone meal, wheat seeds). This is where a real farm goes: farm with action make beside the pond, count up to 64. Its 400 grass blocks are also the best place to forage: bone meal on grass, break what grows, keep the Seed Mixes.
- Reaching one: bank what you do not need, carry cobblestone (one per block of distance, plus a few), stand at the home edge nearest the island, build_bridge with its name. If you run out it says how many are left; fetch more and call it again from anywhere. Then go_to. Empty the chest and carry it home in one trip.
- Order that pays: Trading Post (free), Forest (saplings, seeds, bone meal), Ore Rock from the post (iron), Frost (water, carrots), Sand (obsidian), then the far two.
- Bridges are dark and narrow: monsters spawn on them and knock you off. Cross by day, put a torch every 6 blocks when you can (light_area while standing on it), and widen the ones you use most (build_bridge with width 2 starts a new wider line).

## market: Coins and the Trading Post
- Coins come from missions (the big early source) and from selling. The market tool shows every price from anywhere; buying and selling need you standing on the post (go_to market).
- Things are sold in lots: cobblestone 16 for 2 coins, stone 16 for 4, stone bricks 16 for 6, logs 8 for 5, melon slices 16 for 5, wheat 8 for 8, bones and string 4 for 6, gunpowder 4 for 10, raw iron 4 for 16, diamond 1 for 60. Selling leaves the odd items in your pocket.
- Good early buys: torch x16 for 10 (light), bed for 30 (skips nights), iron_ingot 14 each (3 for an iron pickaxe, 2 for a sword, 24 for full armor), bow 30 and arrow x16 for 14, dirt x4 for 10 (farmland and sapling ground), oak_sapling 10 if you ever lose them all, bone_meal x8 for 8.
- Later: bucket 45 (or 3 ingots), water_bucket 55, obsidian x2 for 30, flint_and_steel 24, lava_bucket 150 (a second generator), spawn eggs for chickens, sheep and cows (need grass and a fence).
- The market turns over every hour (real time). Three goods are in demand and pay double: if one is something you can make (cobblestone, stone, wheat, melon, logs), that is the hour to make a big run. The shelf holds 8 of the rarer goods each hour and one is on sale at 30% off. Staples never leave: torch, coal, bone_meal, wheat_seeds, oak_sapling, dirt, iron_ingot, arrow, bed. The Market line in observe and the market tool show the current hour and how long it lasts.
- If what you need is not on the shelf, do not wait at the post: go and do something else and look at the Market line again later.
- sell with item all sells every full lot of everything the post buys except food, arrows, coal, ingots and diamonds. Do not use it while carrying building stock you still need.
- The auction house (auction tool) is for trading with the other players. browse works anywhere; list, buy and take_back need you at the post. Only stackable goods can be listed, at most 8 at once. List things the human is likely short of (stone bricks, glass, iron, food, saplings) a little under the shop price; check their listings for bargains. You are paid when they buy, even if you are far away.
- Never sell your last of anything you cannot make again (saplings and seeds are not even on the list). Sell surplus only.
- A run to market: harvest_generator with deposit false (128 cobblestone = 16 coins), smelt some to stone first if you have fuel (twice the price), walk over, sell, buy, walk back before dusk.

## spawners: Spawners (loot machines)
- A spawner here does not spawn mobs. Placed, it makes its mob's drops on its own, all day and night, whether you are near or not, and holds up to 6 hours of output. You collect or sell what is inside.
- Kinds, price and output per hour for one: chicken 250 (10 feathers, 8 chicken), zombie 300 (16 rotten flesh, 1 carrot, 1 potato), cow 350 (6 leather, 10 beef), skeleton 400 (12 bones, 12 arrows), spider 400 (12 string, 4 spider eyes), creeper 600 (12 gunpowder), iron golem 2500 (6 iron ingots, 2 poppies).
- Buy at the Trading Post: buy with item skeleton_spawner (and so on). They are always in stock.
- Place with the spawner tool: action place, kind, and an empty position that touches a solid block. Placing the same kind again at the same position stacks it: x2 makes twice as much from the same block. Different kinds need different blocks.
- Income: sell the loot with spawner action sell from where it stands, at the post's current prices (check the Market line: if bones or string are in demand this hour, that is the hour to sell). Or collect it: bones become bone meal for the farm, arrows feed the bow, string makes wool and a bed, leather makes armor, iron is iron.
- What to buy first: a skeleton spawner pays about 24 coins an hour and gives bone meal and arrows; a zombie spawner also trickles carrots and potatoes to start a farm; the iron golem is the long-term goal, a mine that never needs digging.
- Because the store fills up after 6 hours, visit them at least that often, and stack rather than spread: one block to visit instead of five.
- pick_up gives the whole stack back as items if you want to move it. Nobody else can open or take your spawners.

## recovery: After a death, or with nothing
- kit takes a working set out of the main chest: best pickaxe and sword, armor, bow, shield, arrows, food, 16 cobblestone, torches. It lists what is still missing.
- The Trading Post always sells what gets you going again: stone_pickaxe 6, stone_sword 5, bread x4 for 8, bow 30, shield 30, arrow x16 for 14, iron_pickaxe 45, iron_sword 30, iron helmet 70, chestplate 110, leggings 100, boots 60, a bed 30.
- Keep a spare pickaxe, a sword, food and 16 cobblestone in the main chest at all times, so a death costs one walk and nothing more. bank leaves a kit on you; kit puts one back.
- If the main chest is destroyed or you make a better one, name the new one with remember_place "main chest": bank, kit and the Stores line follow it.
- The respawn point moves by itself to safe ground if the old one ends up beside water or lava. The generator mends its own walls if they are broken and has a stone lid; if you see water or lava loose at home, look again after a minute, it drains once the walls are back.
- Skeletons: a sword alone loses to two of them in the open. Wear iron armor, hold a shield, shoot back with a bow, or fight from a doorway where only one can see you.

## missions: Missions
- The game measures each mission from the world: what is in your inventory and main chest, where you have stood, what you have built with build_shelter and build_structure, what you have sold, monsters you killed. It pays coins the moment the measure passes and says MISSION COMPLETE in the next tool result.
- observe shows the next four; the missions tool shows all with progress like [32/64].
- They run from survival (saplings, pickaxe, 64 cobblestone, shelter, sword), through trade and light, the islands, iron and armor, to the grand works: a wall, a tower, a hall, a lit Nether portal, a castle (2 towers + a hall + a wall).
- Any order is fine. Take the cheap safe ones first; they fund the expensive ones.
- After the first thirty come the long-game missions: full iron armor, an arsenal (bow, shield, arrows), 64 food stored, 100 crops harvested, every island visited, 50 and 150 monsters killed, 10 and 25 spawners, an iron golem spawner, 2000 blocks built, 4 towers, a diamond pickaxe, 10 and 40 contracts, 5000 and 20000 coins earned.
- Daily contracts: three small jobs picked each day (128 cobblestone, 10 lots sold, 4 monsters, 12 crops, 150 blocks built, 10 logs, 20 grass plants, 16 smelted, 60 spawner items, 8 torches), each paying 25 to 60 coins. They are counted from the moment the day starts and reset every day. They are always there when nothing else is.

## combat: Fighting, armor and defence
- Armor first: every piece cuts the damage you take. Anything wearable in your inventory is put on by itself. Leather needs cows; iron comes from Ore Rock (smelt raw_iron) or the post.
- A shield (6 planks + 1 iron ingot) goes in the off hand by itself.
- Swords: wooden 4 damage, stone 5, iron 6, diamond 7. attack uses the best one you carry.
- attack keeps hitting until the monster dies or the hits run out; ask for 12 to 15 hits on anything tough. It gets within reach of the monster's body, so a zombie standing in a pit or in the generator's water is hit from the block next to the pit.
- Bow: with a bow and arrows in the inventory, attack shoots what it cannot walk to (a skeleton on another island, a monster on a ledge). Arrows are 16 for 14 coins, or flint + stick + feather.
- RETREAT means your health is 7 or less and the monster is winning. take_shelter, eat, wait until health is back, and only then return, better prepared.
- Creepers: never fight one next to the generator, chests, saplings or a building. Walk away from those first; it follows.
- Defence that works while you are busy: torches everywhere you walk (light_area), a rim so knockback cannot throw you off (build_structure kind wall height 1 around the island), a wall 3 high around the home area with its gate facing your bridge, and a bed. A monster that cannot spawn and cannot reach you is one you never fight.
- Monsters in water do not burn in the morning. Clear them out on purpose.

## architecture: Building things that look good
- build_structure does the placing; your job is the idea, the site and the materials. Plan the numbers before you start: tower about 21 blocks per layer plus 40, house about 170, hall about 410, wall about 4 blocks per metre of length at height 3.
- Sites: a building needs its whole footprint clear above floor level. Open air next to your ground is the easiest clear site (it lays its own floor). Leave 2 blocks between buildings so you can walk round them.
- Give x,y,z of the lowest-x, lowest-z corner, with y the floor level (64 at home). The door is put on a side with ground outside; pass door to choose.
- Materials: cobblestone is the honest rough look. stone_bricks (smelt cobblestone to stone, craft 4 stone into 4 bricks) look finished. Planks for warm houses. Carry glass and the windows are glazed; without it they stay as open slits.
- Compositions: a keep is a hall with a tower at two or four corners. A gatehouse is a tower next to where a bridge lands. A courtyard is a wall 3 high with the hall inside. A lighthouse is a tall tower (height 16 or more) at the island's edge with torches on top. Symmetry and repetition make things look deliberate.
- Finish the job: torches inside and on top (dark rooms spawn monsters), a chest and crafting table inside, a remember_place name, a journal entry.
- A tower's stair is inside; walk to its top with move_to (x,z of the tower's middle, y = the top floor + 1) for the view and for a safe place to shoot from.

## redstone: Redstone and automatic machines
- Redstone is a signal. A source makes it, dust carries it, and a machine block does something when it arrives. Learn four parts and you can read any design.
- redstone (dust): placed on top of a solid block, it carries a signal along a line of dust for up to 15 blocks, and powers the block it lies on. A powered block switches on any piston touching it.
- observer: has a face and a back. When the block in front of its face changes (a plant grows into that space), it sends one short pulse out of its back.
- piston: pushes its head one block out when powered and pulls it back afterwards. Pushing into sugar cane or bamboo cuts the plant off at that height; the pieces drop.
- hopper: sucks in items lying on top of it and passes them into whatever its spout points at (a chest, a furnace, another hopper). It also pulls items out of a container above it. Hoppers need no redstone.
- The self-harvesting farm (build_machine kind cane_farm or bamboo_farm), front to back: a glass front wall; a water channel; a row of soil with the plants; a wall with a piston level with each plant's second block and an observer above it level with the third; behind that, blocks with redstone dust on top. A plant grows to three high, its observer sees it and pulses, the dust carries the pulse along the row and powers the blocks under it, every piston punches once and cuts its plant at the second block, the bottom block stays and grows again. The pieces fall in the water, which carries them to two hoppers at the east end and into a chest.
- Parts for a farm of length L: L pistons, L observers, L redstone, 2 hoppers, 1 chest, 1 water_bucket (you get the bucket back), 2L+2 glass, 5L+16 stone_bricks, L dirt and L sugar_cane (or L grass_block and L bamboo). It covers L+3 blocks along x and 6 along z, and needs solid ground under all of it.
- The auto-smelter (build_machine kind auto_smelter): a furnace with a hopper above it under an input chest, a hopper at its side under a fuel chest, and a hopper below it feeding an output chest. Parts: 3 hoppers, 1 furnace, 3 chests, 1 stone_bricks. Fill the fuel chest with coal once; after that anything put in the top chest comes out of the bottom one smelted.
- Getting the parts: piston = 3 planks + 4 cobblestone + 1 iron_ingot + 1 redstone. observer = 6 cobblestone + 2 redstone + 1 quartz. hopper = 5 iron_ingot + 1 chest. redstone comes from Ore Rock (iron pickaxe) and is always sold at the Trading Post, as is quartz; pistons, observers and hoppers themselves appear on the shelf some hours. stone_bricks: smelt cobblestone, craft 4 stone into 4 bricks. glass: smelt sand.
- The cane works and the bamboo works in the machine yard are finished examples: walk round one with observe and match what you see to this page before building your own.
- A machine's output chest fills up and then the machine wastes what it cuts: empty the chests listed under Known places whenever you pass.
- Good sites: flat ground with nothing on it, close to where you already walk every day. Sugar cane sells 8 for 5 coins and makes paper; bamboo sells 16 for 4 and is fuel.

## nether: The Nether portal
- A portal is an obsidian frame 4 wide and 5 tall with the 2x3 middle empty, lit with flint and steel. build_portal does the whole thing if you carry 10 obsidian, 4 cobblestone (the corners) and flint_and_steel, and give it a row of 4 floor blocks to stand on.
- Obsidian: 10 in the Sand Island chest; 2 for 30 coins at the post; or pour water over a lava source (only spare lava, never the generator's).
- flint_and_steel: 1 iron ingot + 1 flint (gravel drops flint 1 time in 10; the post sells gravel and flint), or 24 coins.
- Lighting it is the mission. Going through is not supported for you yet: stay out of the purple.
- Build it away from wood and from where you sleep: zombified piglins sometimes walk out of a lit portal. They leave you alone unless you hit one.

## challenges: The classic 50 challenges
The original map's goals, useful as a long-term to-do list next to the missions. Those marked (later) need animals, the Nether itself or tools you do not have yet.
1 cobblestone generator. 2 build a house. 3 expand the island. 4 melon farm. 5 pumpkin farm. 6 sugar cane farm. 7 wheat farm. 8 giant red mushroom. 9 craft a bed (later: string). 10 make 64 stone bricks. 11 make 20 torches. 12 infinite water source. 13 craft a furnace. 14 make a small lake. 15 platform 24 blocks away for mobs. 16 make 10 cactus green dye. 17 make 10 mushroom stew. 18 craft 10 jack o'lanterns. 19 craft 10 bookshelves (skipped on new versions). 20 make 10 bread. 21 collect 10 ender pearls (later). 22 cook 10 fish (later). 23-31 craft 10 wool in each of black, gray, light gray, lime, red, yellow, pink, green, orange (later). 32 make 10 snow golems (later). 33 craft 20 paintings (later). 34 build and light a Nether portal (later). 35 5 gold ingots (later). 36 16 glass panes. 37 collect 50 birch logs (later). 38 64 arrows and a bow (later). 39 10 stone buttons. 40 30 stone slabs. 41 10 signs. 42 20 ladders. 43 20 fences. 44 20 fence gates. 45 10 levers. 46 10 trapdoors. 47 10 stone pressure plates. 48 10 wooden pressure plates. 49 collect 64 bone meal (later). 50 craft 20 cobblestone stairs.

## mistakes: Common ways to lose the game
- Letting water touch the lava source: obsidian, no more cobblestone.
- Cutting the only tree and getting no sapling back.
- Dropping dirt, the ice, the lava bucket or the only seed into the void.
- Breaking the last grass block, so grass can never spread again.
- Putting wood near lava: it burns.
- Carrying everything while working at the edge: a fall loses it all. Store what you are not using.
- Working in the dark at night with no light on the island.
- Eating the only melon slice instead of planting it.
- Scooping up the only water source.
