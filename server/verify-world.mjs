// End-to-end test of the wider world against the REAL Minecraft Bedrock
// server: the other islands, the Trading Post, missions, bridges, buildings,
// the Nether portal, armor, the bow, eating by reflex and sleeping.
// No AI model is involved: each action is called directly and its result is
// checked against the world. Uses a throwaway world; stop "npm start" first.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startBackend } from "../backend/src/index.js";
import { BACKEND_PORT, BDS_DIR, DATA_DIR, ROOT } from "./paths.mjs";

const WORLD = "skyai-verify";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${String(detail).split("\n").slice(0, 3).join("\n      ")}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, ms) => {
  const start = Date.now();
  while (!(await fn())) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for: ${what}`);
    await sleep(250);
  }
};

if (!fs.existsSync(path.join(BDS_DIR, "bedrock_server"))) {
  console.error("The Minecraft server is not installed yet. Run:  npm run setup -- --accept-eula");
  process.exit(1);
}
const keep = ["server.properties", "config/default/variables.json"].map((f) => path.join(BDS_DIR, f));
const backups = keep.map((f) => [f, fs.readFileSync(f)]);
const restore = () => {
  for (const [f, data] of backups) fs.writeFileSync(f, data);
  fs.rmSync(path.join(BDS_DIR, "worlds", WORLD), { recursive: true, force: true });
};
fs.rmSync(path.join(BDS_DIR, "worlds", WORLD), { recursive: true, force: true });
const setup = spawnSync(process.execPath, [path.join(ROOT, "server/setup.mjs"), "--accept-eula"], { env: { ...process.env, SKYAI_WORLD: WORLD }, encoding: "utf8" });
if (setup.status !== 0) {
  restore();
  console.error("Could not prepare the test world:\n" + setup.stdout + setup.stderr);
  process.exit(1);
}
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "skyai-verify-"));
if (fs.existsSync(path.join(DATA_DIR, "game-token.txt"))) fs.copyFileSync(path.join(DATA_DIR, "game-token.txt"), path.join(dataDir, "game-token.txt"));

let backend;
try {
  backend = await startBackend({ port: BACKEND_PORT, dataDir, quiet: true, makeProvider: () => ({ step: async () => ({ text: "", toolCalls: [], model: "none", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }) }) });
} catch (error) {
  restore();
  console.error(`Could not start the backend on port ${BACKEND_PORT} (${error.message}). Stop "npm start" first.`);
  process.exit(1);
}
const { link } = backend;
const serverLog = [];
const bds = spawn("./bedrock_server", { cwd: BDS_DIR, env: { ...process.env, LD_LIBRARY_PATH: "." } });
bds.stdout.on("data", (d) => serverLog.push(String(d)));
bds.stderr.on("data", (d) => serverLog.push(String(d)));
const logText = () => serverLog.join("");
const command = async (line) => {
  bds.stdin.write(line + "\n");
  await sleep(700);
};
const act = async (name, args, ms = 120000) => {
  try {
    return await link.rpc(name, args, ms);
  } catch (error) {
    return { ok: false, text: `no reply: ${error.message}` };
  }
};
const status = async () => (await act("observe", { radius: 2 })).text.split("\n")[0];
const has = async (item) => new RegExp(`\\b${item} x\\d+`).test(await status());
const hunger = async () => Number(/hunger (\d+)\/20/.exec(await status())?.[1] ?? NaN);
/** Run one group of checks; a crash in one group does not hide the others. */
const group = async (name, fn) => {
  try {
    await fn();
  } catch (error) {
    check(`${name}: finished without an error`, false, error.message);
  }
};

let failed = false;
try {
  console.log(`\nSkyAI world test (no AI model) on Bedrock server at ${BDS_DIR}\n`);
  await until("the add-on to connect to the backend", () => link.connected, 90000);
  await until("the AI player to spawn", () => /Player Spawned: /.test(logText()), 30000);
  const bot = /Player Spawned: (\S+)/.exec(logText())?.[1] ?? "Claude";
  await sleep(4000);


  const coinsNow = async () => Number(/Coins: (\d+)/.exec((await act("observe", { radius: 2 })).text)?.[1] ?? NaN);
  const give = async (item, n) => {
    for (let left = n; left > 0; left -= 64) await command(`give ${bot} ${item} ${Math.min(64, left)}`);
  };

  await group("Places", async () => {
    try {
      await until("the other islands to be built", () => /\[SkyAI\] places ready/.test(logText()), 120000);
    } catch {
      // checked below
    }
    const seen = (await act("observe", { radius: 3 })).text;
    const line = seen.split("\n").find((l) => l.startsWith("Other islands")) ?? "";
    const ids = ["market", "sand", "forest", "frost", "mine", "jungle", "mushroom"];
    check("All seven places are built and listed in the observation", ids.every((id) => line.includes(`[${id}]`)), line || seen);
    check("The observation shows coins and the next missions", /Coins: \d+\./.test(seen) && /Missions finished \d+\/\d+/.test(seen) && /Reward \d+ coins/.test(seen), seen.split("\n").find((l) => l.startsWith("Coins")) ?? seen);
    check("The Farm Fields are listed", line.includes("[fields]"), line);
    const field = (await act("scan", { from: [-35, 60, 14], to: [-16, 65, 33] })).text;
    const count = (name) => Number(new RegExp(`^${name} \\[(\\d+)\\]`, "m").exec(field)?.[1] ?? 0);
    check("The Farm Fields are 20 by 20 and 5 deep: 396 grass, 1600 dirt, a 4-block pond and a chest", count("grass_block") === 396 && count("dirt") === 1600 && count("water\\(source\\)") === 4 && count("chest") === 1, field.split("\n").map((l) => l.slice(0, 40)).join(" | "));
    const problems = logText().split("\n").filter((l) => /could not place|failed:|places problem/.test(l));
    check("No island block failed to place", problems.length === 0, problems.slice(0, 3).join("\n"));
  });

  await group("Market", async () => {
    await command("time set noon");
    let r = await act("sell", { item: "cobblestone" });
    check("Selling away from the Trading Post is refused", !r.ok && /Trading Post/.test(r.text), r.text);
    r = await act("go_to", { place: "market" }, 180000);
    check("The ready-made bridge lets it walk to the Trading Post", r.ok && /You are at Trading Post/.test(r.text), r.text);
    check("Reaching the post is noticed and pays the mission", /reached Trading Post for the first time/.test(r.text) && /MISSION COMPLETE: Go to market/.test(r.text), r.text);
    const before = await coinsNow();
    await give("cobblestone", 40);
    r = await act("sell", { item: "cobblestone" });
    // 2 coins a lot, or 4 in an hour when cobblestone happens to be in demand.
    const paid = Number(/Sold cobblestone x32 for (\d+) coins/.exec(r.text)?.[1] ?? NaN);
    const inDemand = /in demand: double price/.test(r.text);
    check("Selling 40 cobblestone sells 2 lots of 16 at the hour's price", r.ok && paid === (inDemand ? 8 : 4) && /MISSION COMPLETE: First sale/.test(r.text), r.text);
    const after = await coinsNow();
    check("The balance went up by the sale plus the mission", after === before + paid + 10, `before ${before}, after ${after}`);
    r = await act("buy", { item: "torch" });
    check("Buying torches takes coins and hands over 16", r.ok && /Bought torch x16 for 10 coins/.test(r.text) && (await has("torch")), r.text);
    r = await act("buy", { item: "iron_ingot", count: 10 });
    check("Buying what it cannot afford is refused and costs nothing", !r.ok && /10 lot\(s\) is 140/.test(r.text) && (await coinsNow()) === after - 10, r.text);
    r = await act("market", {});
    check("The market shows this hour's demand, shelf, sale and the staples", r.ok && /In demand this hour \(pays double\): \w+, \w+, \w+\./.test(r.text) && /on sale: \w+/.test(r.text) && /turns over in \d+ min/.test(r.text) && /iron_ingot x1=14c/.test(r.text), r.text.slice(0, 400));
    const shelf = (/On the shelf: ([^;]+);/.exec(r.text)?.[1] ?? "").split(", ");
    const away = (/Sometimes on the shelf \(not now\): ([^.]+)\./.exec(r.text)?.[1] ?? "").split(", ");
    check("Eight goods are on the shelf this hour and the rest are named as away", shelf.length === 8 && away.length > 10 && !away.some((i) => shelf.includes(i)), `shelf: ${shelf.join(",")} | away: ${away.join(",")}`);
    r = await act("buy", { item: away[0] });
    check("A good that is not on the shelf this hour cannot be bought", !r.ok && /not on the shelf this hour/.test(r.text), r.text);
    const seenMarket = (await act("observe", { radius: 2 })).text;
    check("Every observation carries the market line", /Market: In demand this hour/.test(seenMarket), seenMarket.split("\n").find((l) => l.startsWith("Coins")) ?? "");
    await give("stone", 16);
    r = await act("auction", { action: "list", item: "stone", count: 16, price: 5 });
    const listed = /Listed #(\d+): stone x16 for 5 coins/.exec(r.text)?.[1];
    check("Goods can be listed in the auction house and leave the inventory", r.ok && Boolean(listed) && !(await has("stone")), r.text);
    r = await act("auction", { action: "browse" });
    check("The listing shows up when browsing", r.ok && new RegExp(`#${listed} stone x16 for 5 coins, from you`).test(r.text), r.text);
    await give("wooden_hoe", 1);
    r = await act("auction", { action: "list", item: "wooden_hoe", count: 1, price: 5 });
    check("Tools cannot be listed", !r.ok && /only stackable goods/.test(r.text), r.text);
    r = await act("auction", { action: "take_back", id: Number(listed) });
    check("Its own listing can be taken back", r.ok && /Took back/.test(r.text) && (await has("stone")), r.text);
    r = await act("buy", { item: "stone_sword" });
    check("Tools are always on sale at the post", r.ok && /Bought stone_sword x1 for 5 coins/.test(r.text) && (await has("stone_sword")), r.text);
    r = await act("missions", {});
    check("Today's contracts are listed with the missions", /Today's contracts/.test(r.text) && /Pays \d+ coins/.test(r.text), r.text.slice(0, 300));
    check("The mission list shows progress read from the world", r.ok && /Missions finished \d+\/\d+/.test(r.text) && /Stockpile \[8\/64\]/.test(r.text), r.text.slice(0, 400));
  });

  await group("Portal", async () => {
    await give("obsidian", 10);
    await give("cobblestone", 4);
    let r = await act("build_portal", { x: 0, y: 64, z: -24 });
    check("Without flint and steel the portal is not started", !r.ok && /flint_and_steel/.test(r.text), r.text);
    await give("flint_and_steel", 1);
    r = await act("build_portal", { x: 0, y: 64, z: -24 }, 280000);
    check("A Nether portal frame is built and lit", r.ok && /PORTAL LIT/.test(r.text), r.text);
    const seen = (await act("observe", { radius: 5 })).text;
    check("The purple portal blocks are really there", /\bportal \[6\]/.test(seen), seen.split("\n").filter((l) => /portal|obsidian/.test(l)).join("\n") || seen);
    check("The portal mission is paid", /MISSION COMPLETE: Gate to the Nether/.test(r.text), r.text);
  });

  await group("Bridge", async () => {
    await command("kill @e[family=monster]");
    let r = await act("move_to", { x: 5, y: 65, z: 0 }, 180000);
    check("It walks back to the home island", r.ok, r.text);
    await command(`clear ${bot} cobblestone`);
    await give("cobblestone", 30);
    r = await act("build_bridge", { place: "forest" }, 290000);
    check("With 30 blocks the bridge to Forest Isle is started and reports what is left", r.ok && /Placed 30 cobblestone/.test(r.text) && /cells to go/.test(r.text) && /Ran out/.test(r.text), r.text);
    await give("cobblestone", 20);
    r = await act("build_bridge", { place: "forest" }, 290000);
    check("Calling it again finishes the same bridge", r.ok && /BRIDGE COMPLETE/.test(r.text), r.text);
    r = await act("go_to", { place: "forest" }, 180000);
    check("It walks across to Forest Isle and the mission is paid", r.ok && /You are at Forest Isle/.test(r.text) && /MISSION COMPLETE: Into the woods/.test(r.text), r.text);
    r = await act("look_in_chest", { x: 48, y: 65, z: 2 });
    check("The island's chest holds its saplings", r.ok && /birch_sapling x2/.test(r.text) && /spruce_sapling x2/.test(r.text), r.text);
  });

  await group("Tower", async () => {
    await act("move_to", { x: 5, y: 65, z: 2 }, 180000);
    await give("cobblestone", 192);
    // The starting tree's leaves hang over the site; clear them as a player would have by now.
    await command("fill -3 64 -3 9 76 9 air replace oak_leaves");
    await command("fill -3 64 -3 9 76 9 air replace oak_log");
    // In the inside corner of the L-shaped island, so two sides of the tower touch ground.
    let r = await act("build_structure", { kind: "tower", name: "Test Tower", x: 3, y: 64, z: 3, height: 6 }, 290000);
    let calls = 1;
    while (r.ok && !/BUILDING COMPLETE/.test(r.text) && calls < 4) {
      r = await act("build_structure", { name: "Test Tower" }, 290000);
      calls++;
    }
    check("A six-layer tower is finished from its plan", r.ok && /BUILDING COMPLETE/.test(r.text), r.text);
    check("The tower mission is paid", /MISSION COMPLETE: Reach for the sky/.test(r.text), r.text.split("\n").slice(0, 3).join(" | "));
    r = await act("move_to", { x: 5, y: 71, z: 5 }, 120000);
    const at = /You are at \((-?\d+),(-?\d+),(-?\d+)\)/.exec(await status());
    check("It climbs its own stair to the top", r.ok && Number(at?.[2]) === 71, `${r.text} | ${await status()}`);
    r = await act("move_to", { x: 5, y: 65, z: 2 }, 120000);
    check("It walks back down and out through the door", r.ok, r.text);
  });

  await group("Wall", async () => {
    await give("cobblestone", 40);
    const r = await act("build_structure", { kind: "wall", x: -5, y: 64, z: -4, width: 5, length: 5, height: 1 }, 290000);
    check("A rim is built over open air and the mission is paid", r.ok && /BUILDING COMPLETE/.test(r.text) && /MISSION COMPLETE: Hold the line/.test(r.text), r.text);
  });

  await group("Light", async () => {
    await act("move_to", { x: 2, y: 65, z: 2 }, 120000);
    const r = await act("light_area", { radius: 5 }, 180000);
    check("Torches are placed on a grid around it", r.ok && /Placed [1-9]\d* torches/.test(r.text), r.text);
  });

  await group("Armor and food", async () => {
    await give("iron_chestplate", 1);
    await give("iron_boots", 1);
    let r = await act("wait", { seconds: 1 });
    check("Armor in the inventory is put on without being told", /You put on: .*iron_chestplate/.test(r.text) && /iron_boots/.test(r.text), r.text);
    const seen = (await act("observe", { radius: 2 })).text;
    check("The observation lists the armor worn", /Armor worn: iron_chestplate, iron_boots/.test(seen), seen.split("\n").find((l) => l.includes("Armor worn")) ?? seen);
    await command(`effect ${bot} hunger 30 255`);
    try {
      await until("hunger to drop", async () => (await hunger()) <= 12, 90000);
    } catch {
      // checked below
    }
    await command(`effect ${bot} clear`);
    const before = await hunger();
    await give("bread", 2);
    r = await act("wait", { seconds: 1 });
    check("When hungry it eats before the next action", /You were hungry, so you ate first/.test(r.text) && (await hunger()) > before, `${r.text}\nhunger before ${before}`);
  });

  await group("Fighting", async () => {
    await command("time set noon");
    backend.agent.defending = true; // keep the automatic defence out of it: these checks call attack themselves
    await give("stone_sword", 1);
    // The exact stall from the live world: a monster standing in the generator's water hole.
    await act("move_to", { x: 2, y: 65, z: 0 }, 60000);
    await command("kill @e[family=monster]");
    await command("setblock 2 65 1 air"); // take the lid off the hole for this check
    await command("summon husk 2 63 1");
    await command("effect @e[type=husk] slowness 120 255 true");
    await sleep(1500);
    let seen = (await act("observe", { radius: 6 })).text;
    let id = /husk id=(-?\d+)/.exec(seen)?.[1];
    let r = id ? await act("attack", { id, hits: 15 }) : { ok: false, text: "no husk seen: " + seen.split("\n").pop() };
    if (r.ok && !/Killed/.test(r.text)) r = await act("attack", { id, hits: 15 });
    check("A monster down in the generator hole can be hit and killed from above", r.ok && /Killed the husk/.test(r.text), r.text);
    // Out of reach on foot: a zombie on a lone block off the island.
    await command("kill @e[family=monster]");
    await command("setblock 2 64 9 stone");
    await command("summon husk 2 65 9");
    await command("effect @e[type=husk] slowness 120 255 true");
    await give("bow", 1);
    await give("arrow", 32);
    await act("move_to", { x: 2, y: 65, z: 5 }, 60000);
    await sleep(1000);
    seen = (await act("observe", { radius: 8 })).text;
    id = /husk id=(-?\d+)/.exec(seen)?.[1];
    r = id ? await act("attack", { id, hits: 15 }) : { ok: false, text: "no husk seen: " + seen.split("\n").pop() };
    check("A monster it cannot walk to is shot with the bow", r.ok && /arrows/.test(r.text), r.text);
    await command("kill @e[family=monster]");
    r = await act("missions", {});
    check("Kills are counted for the missions", /Monster hunter \[[1-9]\/5\]/.test(r.text), r.text.split("\n").find((l) => l.includes("Monster hunter")) ?? r.text.slice(0, 200));
    backend.agent.defending = false;
  });

  await group("Sleeping", async () => {
    await give("bed", 1);
    // Forest Isle has room for a bed in any direction.
    await act("go_to", { place: "forest" }, 180000);
    let r = await act("place_block", { item: "bed", x: 46, y: 65, z: 5 });
    check("A bed is placed", r.ok && /bed/.test(r.text), r.text);
    await command("kill @e[family=monster]");
    await command("time set 13000");
    r = await act("sleep_in_bed", {}, 200000);
    check("It sleeps through the night", r.ok && /slept through the night/.test(r.text), r.text);
  });

  await group("Spawners", async () => {
    await command("time set noon");
    await command("kill @e[family=monster]");
    await command("scriptevent skyai:coins #bot 1000");
    let r = await act("go_to", { place: "market" }, 240000);
    r = await act("buy", { item: "skeleton_spawner", count: 2 });
    check("Two skeleton spawners are bought at the post", r.ok && /Bought skeleton_spawner x2 for 800 coins/.test(r.text) && (await has("skeleton_spawner")), r.text);
    await act("move_to", { x: 2, y: 65, z: 2 }, 240000);
    r = await act("spawner", { action: "place", kind: "skeleton", x: 0, y: 65, z: 2 });
    check("A spawner is placed and the mission is paid", r.ok && /Placed: Skeleton spawner x1/.test(r.text) && /MISSION COMPLETE: Loot machine/.test(r.text), r.text);
    r = await act("spawner", { action: "place", kind: "skeleton", x: 0, y: 65, z: 2 });
    check("A second one of the same kind stacks onto it", r.ok && /Skeleton spawner x2/.test(r.text) && !(await has("skeleton_spawner")), r.text);
    let seen = (await act("observe", { radius: 3 })).text;
    check("It stands as a spawner cage, spawns nothing, and is listed in the observation", /mob_spawner \[1\]/.test(seen) && /Your spawners: skeleton x2 at \(0,65,2\)/.test(seen) && !/skeleton id=/.test(seen), seen.split("\n").filter((l) => /spawner/.test(l)).join(" | ").slice(0, 400));
    await command("scriptevent skyai:age 60");
    r = await act("spawner", { action: "collect", x: 0, y: 65, z: 2 });
    check("After an hour two stacked skeleton spawners hold 24 bones and 24 arrows", r.ok && /bone x24/.test(r.text) && /arrow x24/.test(r.text), r.text);
    await command("scriptevent skyai:age 600");
    r = await act("spawner", { action: "list" });
    check("Storage stops at six hours of output", /holds bone x144, arrow x144/.test(r.text), r.text.slice(0, 300));
    const ping = await act("ping", {});
    const lootJob = (ping.jobs ?? []).find((j) => j.title === "Sell what your spawners made");
    check("Loot waiting in spawners is offered as a job, with what it is worth", Boolean(lootJob) && lootJob.coins >= 100 && /items waiting/.test(lootJob.progress), JSON.stringify(ping.jobs ?? []).slice(0, 500));
    const seenLoot = (await act("observe", { radius: 2 })).text;
    check("The observation says what the spawner loot is worth", /TOTAL \d+ items waiting, worth about \d+ coins/.test(seenLoot), seenLoot.split("\n").find((l) => l.includes("Your spawners")) ?? "");
    const before = await coinsNow();
    r = await act("spawner", { action: "sell" }); // no position: every spawner it owns
    const gained = (await coinsNow()) - before;
    check("Loot is sold straight from the spawner for coins", r.ok && /Sold bone x144, arrow x144/.test(r.text) && gained >= 144 / 4 * 6 + 144 / 8 * 4, `${r.text} | gained ${gained}`);
    r = await act("mine_block", { x: 0, y: 65, z: 2 });
    seen = (await act("observe", { radius: 3 })).text;
    check("Breaking it by hand does not destroy it", /mob_spawner \[1\]/.test(seen), r.text);
    r = await act("spawner", { action: "pick_up", x: 0, y: 65, z: 2 });
    seen = (await act("observe", { radius: 3 })).text;
    check("Picking it up returns the whole stack", r.ok && /Picked up skeleton spawner x2/.test(r.text) && /skeleton_spawner x2/.test(seen.split("\n")[0]) && !/mob_spawner \[1\]/.test(seen), `${r.text} | ${seen.split("\n")[0]}`);
  });

  await group("Persistence", async () => {
    const before = await coinsNow();
    try {
      await until("the AI player to be parked", () => /AI player parked/.test(logText()), 100000);
    } catch {
      // checked below
    }
    const seen = (await act("observe", { radius: 2 })).text;
    check("Spawners in its pockets are still skeleton spawners after it was parked and restored", /skeleton_spawner x2/.test(seen.split("\n")[0]), seen.split("\n")[0]);
    check("After being parked and brought back it still wears its armor and has its coins", /Armor worn: iron_chestplate, iron_boots/.test(seen) && Number(/Coins: (\d+)/.exec(seen)?.[1]) === before, seen.split("\n").filter((l) => /Armor|Coins/.test(l)).join(" | "));
  });
} catch (error) {
  failed = true;
  console.log(`\nFAIL  ${error.message}`);
}
const tail = logText().split("\n").filter((l) => /Scripting.*(rror|SkyAI)|ERROR/.test(l)).slice(-12).join("\n");
if (tail && (failed || results.some((r) => !r.ok))) console.log("\nServer log (script lines):\n" + tail);

try {
  bds.stdin.write("stop\n");
} catch {
  // already gone
}
await Promise.race([new Promise((r) => bds.on("exit", r)), sleep(15000)]);
bds.kill("SIGKILL");
await backend.close();
restore();
fs.rmSync(dataDir, { recursive: true, force: true });

const bad = results.filter((r) => !r.ok).length + (failed ? 1 : 0);
console.log(`\n${bad === 0 ? "ALL CHECKS PASSED" : `${bad} CHECK(S) FAILED`} (${results.filter((r) => r.ok).length} passed)`);
process.exit(bad === 0 ? 0 : 1);
