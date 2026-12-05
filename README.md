# SkyAI Teammate

An AI teammate that plays classic Skyblock with you in Minecraft Bedrock Edition. You play on your iPhone; the AI has its own player in the world, takes instructions in chat, acts, and reports what it verifiably did.

- **How it works and why it is built this way:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **What has been tested and what has not:** [Testing status](#testing-status)

```
 iPhone (you play here)                Ubuntu host
 ┌──────────────────┐   join    ┌──────────────────────────────────────────┐
 │ Minecraft Bedrock│──────────▶│ Bedrock Dedicated Server (Mojang)         │
 │ game chat        │           │  └ SkyAI add-on: island, AI player,       │
 └──────────────────┘           │    actions, safety checks                 │
 ┌──────────────────┐           │        ▲ HTTP on this machine only        │
 │ Safari: web page │──────────▶│ SkyAI backend: AI keys, model calls,      │──▶ Claude API,
 │ (log, approvals) │           │    tasks, memory, spending limits         │    or a local model
 └──────────────────┘           └──────────────────────────────────────────┘
```

## What you need

- An Ubuntu computer on the same network as the iPhone, with [Node.js](https://nodejs.org) 20 or newer, `git` and `unzip`.
- Minecraft Bedrock on the iPhone, signed in to your Microsoft account.
- One of: a Claude API key, another provider's key, or a local model in Ollama.

## Set up the Ubuntu host

```bash
sudo apt install -y unzip git
git clone <this repository> skyai && cd skyai
npm install
npm run setup -- --accept-eula     # downloads Mojang's server, creates the world, installs the add-on
npm start                          # runs the backend and the Minecraft server together
```

`--accept-eula` means you accept the [Minecraft EULA](https://minecraft.net/eula). Setup puts the server in `bds/` and all settings and credentials in `data/` (both git-ignored).

If the host has a firewall, open the game port and the web page port to your home network:

```bash
sudo ufw allow 19132          # Minecraft (TCP and UDP)
sudo ufw allow 8765/tcp       # SkyAI web page
```

Do not forward these ports to the internet: the setup turns the server's allow-list off for convenience, and the web page has no password unless you set `SKYAI_UI_PASSWORD`.

`npm start` prints the web page address, for example `http://192.168.1.20:8765`. Lines you type in that terminal go to the Minecraft console (`stop` shuts it down cleanly).

## Connect an AI model

Open the web page (on the phone or the host), open **Settings**, choose a provider, and save.

| Provider | What to enter | Cost |
|---|---|---|
| **Claude** | An API key from the [Claude Console](https://platform.claude.com/settings/keys) | Billed per use, separately from any claude.ai subscription |
| **Local model (Ollama)** | The model name you pulled; it must support tool calling | Free |
| OpenAI, Gemini, OpenRouter, other | That provider's key and model name | Per that provider |

**About signing in with your Claude account:** Anthropic does not let third-party programs use a claude.ai login or a Pro/Max subscription's usage; its documentation says to use API key authentication instead ([source](https://code.claude.com/docs/en/agent-sdk/overview)). A subscription does not include API access. The supported options are an API key, or Anthropic's own command-line login to your **Console** (API) account: run `ant auth login` on the host as the same user and leave the key field blank. Both bill the API account. The command-line login path is implemented but not tested here.

Keys are stored only in `data/config.json` on the host (readable only by you). They are never written to the world, the add-on, or the web page.

**Cost control.** The AI is called only while it works on a task, never while idle. Defaults: at most 30 model steps per task and $2.00 per day (change both in Settings). The default Claude model is `claude-opus-5-5`; type `claude-haiku-5-5` or `claude-sonnet-5-5` in the Model field for cheaper play. For models without a known price the daily token limit applies instead.

## Play from the iPhone

1. In Minecraft: **Play → Servers → Add Server**. Address: the Ubuntu host's IP. Port: `19132`. Join. (The server may also appear by itself under LAN games.)
2. You spawn on the island next to the AI's player (named `Claude` unless you rename it).
3. Talk in the game chat:
   - `collect 16 cobblestone and put it in the chest`
   - `what do we have in the chest?`
   - `build a 3x3 cobblestone platform off the east side`
4. Keep the web page open in Safari if you like: live log, a box to send instructions, and Yes/No buttons when it asks permission.

Commands that work without the AI model:

| Chat | What it does |
|---|---|
| `!status` | What it is doing, its position, health, hunger, inventory, today's AI usage |
| `!stop` | Stop the current action and task |
| `!come` | Walk to you |
| `!auto on` / `!auto off` | Keep playing by itself when idle (see "Playing by itself") |
| `yes` / `no` | Answer a permission request |
| `!help` | List these |

**Permission requests.** Some actions are held until you answer: mining a block that touches water or lava, cutting a log when there is no sapling to replant, pouring lava. This check is plain code in the add-on, so the AI cannot skip it. No answer within two minutes counts as no.

## Two starting kits

- **Milestone (default):** the island already has a working cobblestone generator and the chest holds a stone pickaxe. This is for the first prototype: it tests observing and acting before any risky building.
- **Classic:** the original start (chest with a lava bucket and two ice, nothing built). Use `npm run setup -- --accept-eula --classic` on a new world. The AI can use buckets and ice, but building a generator from this kit by itself has not been tested.

To start over, stop the server and delete `bds/worlds/skyblock`, then run setup again.

## After a Minecraft update

The iPhone updates Minecraft by itself, and the server must match its version. When you can no longer join:

```bash
npm run setup -- --accept-eula --update    # new server version, same world, add-on re-installed
npm start
```

## Testing status

**Tested here against the real Bedrock Dedicated Server 1.26.65** with `npm run verify`. Of 12 full runs (the last from a clean clone following this README), 11 passed every check; one run failed a single check once and it did not recur (see "Known limits" in the architecture document). What the test covers:

- Setup: server download, void world creation, add-on install.
- The AI joins as a player with health, hunger and inventory.
- It observes the real world, including a generator running on real water and lava physics.
- Instruction to verified result: it takes the pickaxe from the chest, mines real cobblestone, picks it up, stores it in the chest, and reports the true counts.
- Walking, cutting logs, crafting, placing blocks, dying and respawning.
- `npm run verify:abilities` (33 checks): hoe, planting, bone meal, harvesting, pouring and scooping water, furnace smelting, eating, placing a row of blocks, killing a mob, tree and sapling warnings, the emergency sapling and its permission, a monster noticed and fought off with no AI model, a full shelter built, sealed and holding against two zombies at night, and the AI's player leaving the world when nobody is online and coming back with its inventory.
- Permission requests, `!status`, the web page, spending limits being recorded.
- The model link for OpenAI-compatible servers, using a stand-in server that speaks that format.

**Not tested here. Please verify these yourself:**

| What | How to check |
|---|---|
| Joining from the iPhone | Follow "Play from the iPhone". If the server cannot be reached, check the firewall; if it still fails, set `transport=raknet` in `bds/server.properties` and restart. |
| Chat from a real player reaching the AI | Say `!status` in game chat. The AI's player should answer in chat within a couple of seconds. |
| A real AI model (Claude or Ollama) | Save your key or model on the web page, stop `npm start`, then run `npm run verify -- --live`. It sends the same instruction through your model and checks the chest. This costs a few cents on Claude. |
| `ant auth login` credentials | Run `ant auth login`, leave the key blank, then `npm run verify -- --live`. |
| How the AI's player looks on your screen | It should appear as a normal player with the default skin. |
| Playing by itself over hours | Tested in short trials in a throwaway world. A full night alone, and the later goals, have not been watched end to end. |
| Anything that reacts to a real player | The danger warning in chat, bringing blocks when you run low, the greeting when you join and `give_to_player` need a human in the world, so none of them has been run. |

## Run the test yourself

```bash
node server/test-farming.mjs   # the seasonal farming rules on their own, no server needed (a second)
node server/test-agent.mjs     # lessons, refusing pointless repeats, the stall check: no server or model needed (5 seconds)
npm run verify:chores      # real server: stores line, generator speed, tree felling, farm, seasons and seed mixes, banking, night with a bed (no AI cost, about 10 minutes)
npm run verify:world       # real server: islands, market, missions, bridge, tower, wall, portal, armor, bow, bed (no AI cost, about 12 minutes)
npm run verify:abilities   # real server: farming, buckets, smelting, eating, fighting, trees, shelter, night, away (no AI cost, about 5 minutes)
node server/trial-auto.mjs 8   # watch it play by itself for 8 minutes with your AI model, in a throwaway world
npm run verify             # real server, real actions, scripted decisions, no AI cost (about 1 minute)
npm run verify -- --live   # same, but your configured AI model makes the decisions
```

It uses a throwaway world and leaves yours alone. Stop `npm start` first.

## What the AI can and cannot do today

Can: look around, walk, mine with the right tool, pick up drops, place blocks, plant saplings and seeds, use chests, craft, run the cobblestone harvesting routine, till soil, use bone meal, fill and pour buckets, smelt, eat (by itself when hungry), fight mobs with sword or bow, wear armor (by itself), build a stone shelter in one call and seal itself inside for the night, bridge to other islands, raise towers, houses, halls and walls from plans, light an area with torches, build and light a Nether portal, sleep in a bed, buy and sell at the Trading Post, work through missions, hand you items, chat in its own voice, keep notes, lessons, projects and an adventure journal, and look things up in its Skyblock manual.

Cannot yet: travel through the Nether portal, fishing, breeding animals, voice, more than one AI player. It will say so if asked.

## The wider world: islands, missions, the market

**Islands.** Besides the home island there are eight places, all at the same height, listed with coordinates in the AI's every look-around and by `!places` in chat:

| Place | Where | What it is for |
|---|---|---|
| Trading Post | 22 blocks north, a stone bridge is already there | buying and selling |
| Sand Island | 63 west | sand, cactus, obsidian, melon, pumpkin, sugar cane |
| Forest Isle | 48 east | birch, spruce, flowers, seeds, bone meal |
| Frost Isle | 52 south | snow, ice (water), carrots, potatoes |
| Ore Rock | 58 north, past the post | coal, iron, copper, gold, redstone, lapis, a little diamond; the ore grows back |
| Jungle Isle | 70 south-east | jungle tree, bamboo, melons, cocoa |
| Mushroom Isle | 65 south-west | mycelium, mushrooms, bowls |
| Farm Fields | 35 south-west | 20×20 of grass over dirt 5 deep, a pond, a chest with a hoe and bone meal: room for a real farm and for foraging seeds |

They are islands built from each biome's blocks, not real biome regions (Bedrock scripts cannot change a biome). They are added to an existing world the first time the server starts with this version; nothing already built is replaced. Everyone has to bridge to them; the AI does it with one routine.

**Missions.** 60 goals, from "plant two saplings" through "build a castle" to "earn 20000 coins", plus three daily contracts, each checked by the game from the world itself and paid in coins the moment it is true. The AI and each human have their own progress. A few (shelter, tower, hall, wall, portal, saplings) can only be earned by the AI, because the proof is what its building routines record.

**The market.** Coins show on the right of the screen. The Trading Post has three parts:

- **The shop.** A few staples are always there (torches, coal, bone meal, wheat seeds, oak saplings, dirt, iron ingots, arrows, a bed). The rarer goods (buckets, obsidian, bow, shield, other saplings, spawn eggs, diamonds and so on) are on a shelf of eight that changes every hour, with one of them 30% off.
- **Selling.** The post pays a fixed price per lot, and every hour three goods are "in demand" and pay double. Chat announces each turnover.
- **The auction house.** You and the AI list goods for each other at your own prices; the seller is paid when the other buys, even if they are away.

At the Trading Post, tap the emerald block for a menu, or type:

| Chat | What it does |
|---|---|
| `!menu` | tap menu: shop by category, sell, auction house, missions, islands (opens anywhere; trading itself only at the post) |
| `!missions` | your next missions and coins |
| `!market` | this hour's demand, shelf, sale and all prices |
| `!sell cobblestone` | sell every full lot you carry (`!sell cobblestone 32` for an amount) |
| `!sell all` | sell everything the post buys, keeping food, arrows, coal, ingots and diamonds |
| `!ah` | the auction house; `!ah sell stone 64 20` lists 64 stone for 20 coins, `!ah buy 3` buys listing 3, `!ah take 3` takes yours back |
| `!buy iron_ingot 3` | buy 3 lots |
| `!places` | the islands and how far they are |

**Spawners.** Spawners are loot machines, not mob cages. Buy one in the shop's Spawners page (`!buy skeleton_spawner`), place it like any block, and it makes its mob's drops by itself around the clock, up to six hours' worth, whether anyone is near or not. No mobs appear.

- Tap it: collect the loot, sell it on the spot at the post's current prices, or collect the experience.
- Tap it while holding another spawner of the same kind: it stacks (sneak to add the whole hand). A stack of 3 makes three times as much from one block.
- Break it: the whole stack and its loot come back to you. Only the owner can open, stack or break one.

| Spawner | Coins | One makes per hour |
|---|---|---|
| Chicken | 250 | 10 feathers, 8 chicken |
| Zombie | 300 | 16 rotten flesh, 1 carrot, 1 potato |
| Cow | 350 | 6 leather, 10 beef |
| Skeleton | 400 | 12 bones, 12 arrows |
| Spider | 400 | 12 string, 4 spider eyes |
| Creeper | 600 | 12 gunpowder |
| Iron Golem | 2500 | 6 iron ingots, 2 poppies |

The AI buys, places, stacks, collects from and sells from its own spawners with one action. From the server console, `scriptevent skyai:coins <player name or #bot> <amount>` gives (or with a negative number takes) coins.

**Solo.** The AI now plays as a player in its own right (`!solo off` returns to teammate mode). In solo it picks its own missions and projects, and the risky actions that used to ask for your yes are its own call: the game stops it once with what could be lost, and it has to repeat the action deliberately to go ahead. It still helps when you ask.

**Seasons and Seed Mixes.** The year is four seasons of 7 Minecraft days (`!season` shows where it is). All the numbers are in `addon/behavior_pack/scripts/farmconfig.js`.

- **Finding seeds.** Bone meal on a green grass block grows wild grass. Breaking it sometimes drops the current season's Seed Mix (a paper packet named "Spring Seed Mix" and so on), about 3 times in 10, 1 in 10 in winter, on top of the game's own occasional wheat seeds. Bones (skeletons, a skeleton spawner) craft into bone meal, 3 each.
- **Planting a mix.** Use it on farmland: it is used up and becomes one random crop from its season's weighted pool. Spring: wheat, carrot, potato, beetroot. Summer: melon, wheat, carrot, pumpkin. Autumn: pumpkin, potato, beetroot, wheat. Winter: beetroot, potato.
- **Harvesting.** A grown crop gives the crop and its own seeds, never a mix. Carrots and potatoes are their own seed, as in the game; a melon slice crafts into melon seeds and a pumpkin into pumpkin seeds.
- **Growing by season.** Each crop grows well, normally, slowly or not at all depending on the season. A crop the season holds back stands still, even against bone meal, and carries on when its season returns. Nothing dies of the season.
- **The AI's farming.** `farm tend` plants what suits the season, keeps the last two seeds of every established crop, plants at most two mixes a round, and keeps wrong-season seeds out of the ground. Mixes and spawners show under their own names in its inventory and in chests.

Only crops the game already has are used. Tomatoes, corn or peppers would need new blocks, items and artwork in a resource pack that every phone downloads on joining; that is a separate piece of work.

**Automatic machines.** `build_machine` builds a self-harvesting sugar cane or bamboo farm (an observer notices the plant is tall, a piston cuts it, water and hoppers carry the pieces to a chest) or an auto-smelter (chests and hoppers round a furnace), from parts the AI has gathered or bought. It lists exactly which parts are missing and where each comes from. The oriented parts are set by the script, because a simulated player cannot choose which way a piston faces. Its manual has a `redstone` page; redstone and quartz are always on sale.

**"Two months later".** `server/verify-timeskip.mjs` builds, on a throwaway world, the built-out world the `timeskip` maintenance action makes: a castle (curtain wall, four roofed towers, gatehouse, keep with a great hall, chamber, library and roof, storehouse with six stocked chests, spawner hall, smithy with its own generator and an auto-smelter, garden), the Farm Fields laid out in crop bands with irrigation, a red barn, a windmill, a pasture with 24 named animals, a machine yard with a working sugar cane farm and bamboo farm, and every bridge widened to three and lit. It then walks the AI through all of it. Run it for real with `curl -X POST http://127.0.0.1:8765/local/rpc -d '{"method":"timeskip","args":{},"timeoutMs":290000}'` after backing the world up. Animals the game removes while nobody is near are brought back by a herd keeper when someone returns.

**Never stuck, never idle.** Added after the AI finished all 30 missions and then spent a day dying and waiting for help:

- **A progress check the model cannot argue with.** The game keeps one number that only rises when something real happens (coins earned, missions and contracts, blocks built, crops, cobblestone, kills). It is measured around every session and written next to the model's own summary. Three of its own sessions in a row with nothing measured trigger a stall alert: its cautious lessons are set aside for the next session and it is given one named job.
- **Lessons with rules.** At most 12, each with an id and votes. A lesson that repeats an old one is refused; a lesson that only says what to avoid expires after a day and a half unless it proves right again; a lesson may never say to stop playing or wait for a human.
- **Results with a type.** A failed action says what kind of failure it was (`no_path`, `missing_item`, ...) and every action says what changed in its pockets. The same call on the same state is refused instead of being tried again.
- **Recovery.** `kit` takes a working set out of the main chest in one call. The Trading Post always sells stone and iron tools, a bow, a shield, iron armor and bread, so coins always buy a way back. The main chest follows the real chest if the old one is destroyed. The respawn point moves to safe ground if it ends up beside water or lava. The generator rebuilds its own walls if they are broken.
- **More to do.** 19 long-game missions after the first 30, and three daily contracts that change every day and pay 25 to 60 coins.

`POST /local/rpc` on the backend (this machine only) runs one game action directly, for maintenance: for example `{"method":"repair_home","args":{"ground":true}}` mends the generator and restores the home island's floor, and `{"method":"scan","args":{"from":[x,y,z],"to":[x,y,z]}}` lists every block in a box.

**Chores and stores.** `farm` lays out a farm (water hole, farmland, sowing) and tends it (harvest, replant, sow) in one call each; `chop_tree` fells a tree leaves-first and replants; `bank` puts everything but a working kit in the main chest. Every look-around carries a Stores line (what the chest holds, how many uses each tool has left, how full its pockets are), so it does not spend steps checking.

**Night.** It no longer hides every night. The Safety line tells it whether it is fit to keep working after dark (a sword plus two armor pieces, or a sword on lit ground). With a bed placed, waiting for day sleeps and the night is over in seconds.

**Speed and cost.** It moves straight on to the next task after one that got something done (it used to pause 20 seconds or more). The daily token cap is off; the daily dollar cap (`$2` by default) is what stops it.

**Reflexes.** It eats by itself when hungry, puts on any better armor it is carrying, shoots what it cannot reach if it has a bow, and breaks off a fight it is losing to run for its shelter.

## Playing by itself

`!auto on` (or the switch on the web page) makes the AI keep playing whenever it has no instruction from you. It works on the missions (see above) and on a project of its own, then the classic 50 challenges. Between tasks it keeps:

- **notes** on which goals are done,
- **lessons** it recorded after something failed (shown to it at the start of every later task),
- **recent failed actions**, so it does not repeat them unchanged.

By default it only plays, and only spends, while a human player is in the world. `!away on` (or the second switch on the web page) lets it keep playing while nobody is there, until the daily spending limit; on `claude-haiku-5-5` that is roughly 10 cents an hour. Whenever it is not going to play (switch off, limit reached) and nobody is online, its player is taken out of the world after a minute, with its inventory kept, so it cannot be killed overnight. Your chat instructions always take priority.

**Staying alive.** Things that cannot wait for an AI model are plain code:

- a monster near you: its player shouts a warning in chat at once ("Mike, zombie behind you!") and, if it is not busy, fights it;
- every observation carries a *Trees* line (logs standing, saplings planted and carried, with warnings) and a *Safety* line (day, dusk or night, shelter, monsters near, sword);
- `build_shelter` builds a complete stone hut in one call; `take_shelter` walks in and closes the doorway; with you online and play-by-itself off, it is put in its shelter at dusk automatically;
- cutting the last tree with no sapling, digging up a planted sapling, and the emergency sapling (only offered when there is no tree and no sapling anywhere) all need your yes in teammate mode; in solo mode they need its own deliberate second try.

Its instructions add the judgement: saplings before anything else, bank valuables before risky work, what is worth a risk and what is not, a dusk-and-night routine.

**Character and memory.** It has its own voice, greets you with what changed since you were last on, names and tracks its own projects, writes an adventure journal (`data/journal.jsonl`) it can search when you ask "remember when...", and records tastes it develops. It notices what you hold and brings more blocks when you run low while building.

**The manual.** `backend/manual.md` is a Skyblock manual written for this project from the [Minecraft Wiki Skyblock tutorial](https://minecraft.wiki/w/Tutorial:Skyblock) and the [classic challenge list](https://www.game.guide/minecraft-skyblock-challenges-list). The AI opens one topic at a time with its `read_manual` action. Edit the file to teach it something; restart `npm start` afterwards.
