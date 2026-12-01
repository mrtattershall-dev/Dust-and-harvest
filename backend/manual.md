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

## challenges: The classic 50 challenges
The original map's goals, useful as a long-term to-do list. Those marked (later) need mobs, the Nether or tools the AI does not have yet.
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
