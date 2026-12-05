// End-to-end test of the chore routines against the REAL Minecraft Bedrock
// server: felling a tree, laying out and tending a farm, banking, the stores
// and night lines of the observation, and ending the night with a bed.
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
  console.log(`\nSkyAI chores test (no AI model) on Bedrock server at ${BDS_DIR}\n`);
  await until("the add-on to connect to the backend", () => link.connected, 90000);
  await until("the AI player to spawn", () => /Player Spawned: /.test(logText()), 30000);
  const bot = /Player Spawned: (\S+)/.exec(logText())?.[1] ?? "Claude";
  await sleep(4000);


  const give = async (item, n) => {
    for (let left = n; left > 0; left -= 64) await command(`give ${bot} ${item} ${Math.min(64, left)}`);
  };
  await command("time set 1000");

  await group("Footing", async () => {
    await act("move_to", { x: 2, y: 65, z: 2 });
    await sleep(500);
    // Put it out over the void, as an overshoot at an edge would.
    await command(`tp ${bot} 20 66 20`);
    await sleep(3000);
    const r = await act("wait", { seconds: 1 });
    const at = /You are at \((-?\d+),(-?\d+),(-?\d+)\), health (\d+)/.exec(r.text);
    check("A slip over the void is caught: it is back on the island, unhurt, and told to build a rim", /slipped off the edge/.test(r.text) && Number(at?.[2]) === 65 && Number(at?.[4]) === 20 && Math.abs(Number(at?.[1]) - 2) <= 1, r.text);
    // Down in the generator's water hole, under the lid.
    await command(`tp ${bot} 2 63 1`);
    await sleep(800);
    const r2 = await act("wait", { seconds: 1 });
    const at2 = /You are at \((-?\d+),(-?\d+),(-?\d+)\), health (\d+)/.exec(r2.text);
    check("Deep water is escaped before anything else", /fallen into deep water/.test(r2.text) && Number(at2?.[2]) >= 64 && !(Number(at2?.[1]) === 2 && Number(at2?.[3]) === 1) && Number(at2?.[4]) >= 18, r2.text);
    const seen = (await act("observe", { radius: 4 })).text;
    check("The generator's trench has a stone lid over it", /cobblestone \[\d+\]:[^\n]*y=65: z=1 x=1\.\.4/.test(seen), seen.split("\n").filter((l) => /cobblestone \[/.test(l)).join(" | "));
  });

  await group("Stores", async () => {
    const seen = (await act("observe", { radius: 3 })).text;
    const line = seen.split("\n").find((l) => l.startsWith("Stores:")) ?? "";
    check("The observation says what the main chest holds without walking to it", /main chest holds .*stone_pickaxe x1/.test(line) && /you carry no food/.test(line), line || seen.slice(0, 300));
    const safety = seen.split("\n").find((l) => l.startsWith("Safety:")) ?? "";
    check("The safety line says whether it is fit for night work", /Night work: NOT fit: you have no sword/.test(safety) && /no bed/.test(safety), safety);
  });

  await group("Generator", async () => {
    let r = await act("take_from_chest", { x: 5, y: 65, z: 1, item: "stone_pickaxe" });
    const start = Date.now();
    r = await act("harvest_generator", { count: 16, deposit: false }, 200000);
    const seconds = Math.round((Date.now() - start) / 1000);
    check(`Sixteen cobblestone are harvested (took ${seconds}s)`, r.ok && /\+1[6-9]|\+2\d/.test(r.text) && seconds < 75, r.text);
    r = await act("observe", { radius: 2 });
    check("The pickaxe's remaining uses are reported", /stone_pickaxe \d+ uses left/.test(r.text), r.text.split("\n").find((l) => l.startsWith("Stores:")) ?? "");
  });

  await group("Tree", async () => {
    const r = await act("chop_tree", {}, 290000);
    check("The tree is felled leaves-first and a sapling is replanted", r.ok && /Felled the oak tree/.test(r.text) && /5\/5 logs/.test(r.text) && /Replanted a oak_sapling/.test(r.text), r.text);
    check("It has the logs (one may fall out of reach)", /oak_log x[345]/.test(r.text), r.text.split("\n").pop());
    const seen = (await act("observe", { radius: 3 })).text;
    check("The sapling is counted as planted", /1 saplings planted/.test(seen), seen.split("\n").find((l) => l.startsWith("Trees")) ?? "");
  });

  await group("Farm", async () => {
    let r = await act("farm", { action: "make", x: 1, y: 64, z: 3, count: 4 });
    check("Without a hoe the farm is not started", !r.ok && /needs a hoe/.test(r.text), r.text);
    await give("wooden_hoe", 1);
    r = await act("farm", { action: "make", x: 0, y: 64, z: 5, count: 4 });
    check("Without water or ice the farm is not started", !r.ok && /needs water/.test(r.text), r.text);
    await give("ice", 1);
    await give("wheat_seeds", 8);
    await give("bone_meal", 48);
    r = await act("farm", { action: "make", x: 0, y: 64, z: 5, count: 4 });
    check("A water hole at the island's edge is refused", !r.ok && /water would run out/.test(r.text), r.text);
    r = await act("farm", { action: "make", x: 1, y: 64, z: 3, count: 4 }, 200000);
    check("A farm is laid out from an ice block: water, four farmland blocks, sown", r.ok && /Farm laid out: water source at \(1,64,3\), 4 farmland blocks \(4 new\)/.test(r.text) && /sowed 4 wheat/.test(r.text), r.text);
    let seen = (await act("observe", { radius: 4 })).text;
    check("The water is a source and the wheat is in the ground", /water\(source\) \[\d+\]:[^\n]*z=3 x=1/.test(seen) && /wheat\(growth \d\/7\) \[/.test(seen), seen.split("\n").filter((l) => /water|wheat|farmland/.test(l)).join("\n"));
    let harvested = false;
    let last = "";
    for (let i = 0; i < 8 && !harvested; i++) {
      r = await act("farm", { action: "tend", bone_meal: true }, 200000);
      last = r.text;
      harvested = /harvested [1-9]\d* ripe crops \(replanted [1-9]/.test(r.text) && /wheat x/.test(r.text);
    }
    check("Tending harvests the ripe wheat and replants it in the same call", harvested, last);
    seen = (await act("observe", { radius: 4 })).text;
    check("The plot is growing again afterwards", /wheat\(growth \d\/7\) \[/.test(seen), seen.split("\n").filter((l) => /wheat|farmland/.test(l)).join("\n"));
  });

  await group("Seasons", async () => {
    await act("move_to", { x: 2, y: 65, z: 2 });
    let seen = (await act("observe", { radius: 2 })).text;
    const seasonLine = () => seen.split("\n").find((l) => l.startsWith("Season:")) ?? "";
    check("The observation gives the season, how crops grow in it and what its mix can become", /Season: Spring, day 1 of 7 \(Summer in 7 days\)/.test(seasonLine()) && /grows well: wheat, carrot, potato/.test(seasonLine()) && /Spring Seed Mix \(plants as one of: wheat, carrot, potato, beetroot\)/.test(seasonLine()), seasonLine() || seen.slice(0, 200));

    // Bones -> bone meal -> grass -> seed mixes.
    await command(`clear ${bot} bone_meal`);
    let r = await act("farm", { action: "forage" });
    check("Foraging without bone meal explains where bone meal comes from", !r.ok && /1 bone crafts into 3/.test(r.text), r.text);
    await give("bone", 2);
    r = await act("craft", { item: "bone_meal", count: 6 });
    check("Two bones craft into six bone meal", r.ok && /you now have 6/.test(r.text) && !(await has("bone")), r.text);
    await give("bone_meal", 26);
    let grew = false;
    let mixes = 0;
    let last = "";
    for (let i = 0; i < 8 && mixes < 3; i++) {
      r = await act("farm", { action: "forage", count: 3 }, 200000);
      last = r.text;
      if (/used [1-9] bone meal on grass blocks and broke [1-9]\d* wild grass/.test(r.text)) grew = true;
      mixes = Number(/spring_seed_mix x(\d+)/.exec(await status())?.[1] ?? 0);
    }
    check("Bone meal on grass blocks grows grass and it is broken in the same call", grew, last);
    check("Wild grass drops Spring Seed Mixes, shown by name in the inventory", mixes >= 1, `${await status()}\n${last}`);
    const found = (await status()).replace(/^.*Inventory:/, "");
    check("Grass gives mixes and the game's own wheat seeds, never an individual crop of another kind", !/carrot|potato|beetroot|melon|pumpkin/.test(found), found);

    // Planting mixes: consumed, and each becomes one crop from the spring pool.
    await command("scriptevent skyai:mix spring 6");
    await command("scriptevent skyai:mix winter 2");
    await command(`clear ${bot} wheat_seeds`);
    await give("wooden_hoe", 1);
    r = await act("farm", { action: "make", x: 1, y: 64, z: 3, count: 10 }, 200000);
    const before = Number(/spring_seed_mix x(\d+)/.exec(await status())?.[1] ?? 0);
    let sprouted = [];
    for (let i = 0; i < 3; i++) {
      r = await act("farm", { action: "tend" }, 200000);
      sprouted.push(...[...r.text.matchAll(/Spring mix -> (\w+)/g)].map((m) => m[1]));
      last = r.text;
    }
    const after = Number(/spring_seed_mix x(\d+)/.exec(await status())?.[1] ?? 0);
    check("Tending plants at most two mixes a round and each one is used up", sprouted.length >= 2 && sprouted.length <= 6 && before - after === sprouted.length, `before ${before}, after ${after}, sprouted ${sprouted.join(",")}\n${last}`);
    check("Every planted spring mix became a spring crop", sprouted.length > 0 && sprouted.every((c) => ["wheat", "carrot", "potato", "beetroot"].includes(c)), sprouted.join(","));
    check("The winter mixes were kept back in spring, not planted", /winter_seed_mix x2/.test(await status()) && !/Winter mix ->/.test(last), await status());
    seen = (await act("observe", { radius: 5 })).text;
    const planted = seen.split("\n").filter((l) => /^\s+(wheat|carrots|potatoes|beetroot)\(growth/.test(l)).join(" | ");
    check("The crops are really in the ground as ordinary plants", planted.length > 0, planted || seen.split("\n").filter((l) => /farmland|growth/.test(l)).join("\n"));

    // Harvest: the crop and its own seeds, never a mix.
    await give("bone_meal", 64);
    const mixBefore = (await status()).match(/\w+_seed_mix x\d+/g)?.join(",") ?? "";
    let got = "";
    let rounds = 0;
    const allGains = [];
    const produce = () => /(wheat x\d+|carrot x\d+|potato x\d+|beetroot x\d+)/.test(allGains.join(", "));
    for (let i = 0; i < 10 && !(rounds >= 2 && produce()); i++) {
      r = await act("farm", { action: "tend", bone_meal: true }, 200000);
      got = r.text;
      if (/harvested [1-9]\d* ripe crops \(replanted [1-9]/.test(got)) rounds++;
      allGains.push(/Got: ([^.]*)\./.exec(got)?.[1] ?? "");
    }
    const gains = allGains.join(", ");
    check("Harvesting gives the crop, replants it with its own seed, and leaves a surplus", rounds >= 2 && produce(), `${gains}\n${got}`);
    check("Harvesting never gives a seed mix", !/seed_mix/.test(gains) && ((await status()).match(/\w+_seed_mix x\d+/g)?.join(",") ?? "").split(",").filter(Boolean).every((m) => { const [name, n] = m.split(" x"); const was = Number(new RegExp(`${name} x(\\d+)`).exec(mixBefore)?.[1] ?? 0); return Number(n) <= was; }), `gains: ${gains} | mixes before ${mixBefore} | now ${await status()}`);

    // Storage: mixes go to the chest under their own name and come back out by it.
    r = await act("put_in_chest", { x: 5, y: 65, z: 1, item: "winter_seed_mix" });
    check("A seed mix is stored in the chest under its own name", r.ok && /winter_seed_mix x2/.test(r.text) && !/winter_seed_mix/.test(await status()), r.text);
    r = await act("take_from_chest", { x: 5, y: 65, z: 1, item: "winter_seed_mix", count: 2 });
    check("And taken back out as a seed mix", r.ok && /winter_seed_mix x2/.test(await status()), `${r.text}\n${await status()}`);

    // Winter: wheat does not grow, and is not destroyed.
    await command("time add 504000");
    await sleep(1500);
    seen = (await act("observe", { radius: 5 })).text;
    check("Twenty-one days later it is winter", /Season: Winter, day 1 of 7/.test(seasonLine()) && /not at all: wheat/.test(seasonLine()), seasonLine());
    await command("fill -1 65 1 3 65 5 air replace wheat");
    await command("fill -1 65 1 3 65 5 air replace carrots");
    await command("fill -1 65 1 3 65 5 air replace potatoes");
    await command("fill -1 65 1 3 65 5 air replace beetroot");
    await give("wheat_seeds", 6);
    r = await act("farm", { action: "tend" }, 200000);
    check("In winter the farmer keeps wheat seeds out of the ground", /kept out of the ground because they do not suit Winter: wheat_seeds/.test(r.text) && !/sowed \d+ wheat/.test(r.text), r.text);
    await command("setblock 0 65 3 air");
    await command("setblock 0 64 3 farmland");
    r = await act("place_block", { item: "wheat_seeds", x: 0, y: 65, z: 3 });
    check("Wheat can still be planted by hand in winter", r.ok && /wheat/.test(r.text), r.text);
    await command("scriptevent skyai:grow");
    for (let i = 0; i < 4; i++) await act("use_item_on", { item: "bone_meal", x: 0, y: 65, z: 3 });
    seen = (await act("observe", { radius: 4 })).text;
    const forced = Number(/wheat\(growth (\d)\/7\)/.exec(seen)?.[1] ?? -1);
    await command("scriptevent skyai:grow");
    await sleep(1500);
    seen = (await act("observe", { radius: 4 })).text;
    const held = Number(/wheat\(growth (\d)\/7\)/.exec(seen)?.[1] ?? -1);
    check("Wheat planted in winter is held at its stage even after bone meal, and is still there", forced > 0 && held === 0, `after bone meal: stage ${forced}; after the season's check: stage ${held}`);
    await command("time add 168000");
    await sleep(1500);
    await command("scriptevent skyai:grow");
    for (let i = 0; i < 3; i++) await act("use_item_on", { item: "bone_meal", x: 0, y: 65, z: 3 });
    await command("scriptevent skyai:grow");
    await sleep(1500);
    seen = (await act("observe", { radius: 4 })).text;
    const spring = Number(/wheat\(growth (\d)\/7\)/.exec(seen)?.[1] ?? -1);
    check("When spring comes round the same plant grows again", /Season: Spring/.test(seasonLine()) && spring > 0, `${seasonLine().slice(0, 60)} | stage ${spring}`);
    await command("time set 1000");
  });

  await group("Bank", async () => {
    await give("cobblestone", 40);
    await give("bread", 3);
    const r = await act("bank", { keep: ["wheat_seeds"] }, 120000);
    const now = await status();
    check("Banking stores the surplus and keeps the kit", r.ok && /Banked/.test(r.text) && /oak_log x[45]/.test(r.text) && /stone_pickaxe x1/.test(now) && /bread x3/.test(now) && /cobblestone x16/.test(now) && !/oak_log/.test(now) && !/wooden_hoe/.test(now), `${r.text.split("\n")[0]}\n${now}`);
    const seen = (await act("observe", { radius: 2 })).text;
    check("The stores line shows the banked goods", /main chest holds [^\n]*oak_log x[45]/.test(seen), seen.split("\n").find((l) => l.startsWith("Stores:")) ?? "");
  });

  await group("Recovery", async () => {
    await command("time set 1000");
    await command("kill @e[family=monster]");
    let seen = (await act("observe", { radius: 2 })).text;
    check("The observation lists today's contracts", /Today's contracts \(new every day, paid on the spot\):\n- /.test(seen), seen.split("\n").filter((l) => /contract|Pays/.test(l)).join(" | ") || seen.slice(0, 300));

    // Typed results.
    let r = await act("move_to", { x: 30, y: 65, z: 30 });
    check("A failure names its kind", !r.ok && r.kind === "no_path" && /FAILED \(no_path\)/.test(r.text), `${r.kind} | ${r.text}`);
    await give("oak_log", 1);
    r = await act("craft", { item: "oak_planks", count: 4 });
    check("A result says what changed in the pockets", r.ok && /Changed: [^\n]*\+oak_planks x4[^\n]*-oak_log x1/.test(r.text), r.text);

    // After a death: a kit from the chest.
    r = await act("put_in_chest", { x: 5, y: 65, z: 1, item: "stone_pickaxe" });
    await command(`clear ${bot}`);
    r = await act("kit", {}, 120000);
    const now = await status();
    check("kit takes a pickaxe, food and blocks out of the main chest and says what is missing", r.ok && /stone_pickaxe x1/.test(now) && /cobblestone x16/.test(now) && /STILL MISSING: a sword/.test(r.text), `${r.text.split("\n")[0]}\n${now}`);

    // The main chest is destroyed and another one stands elsewhere.
    await command("setblock 5 65 1 air");
    await command("setblock 5 65 2 chest");
    await sleep(500);
    r = await act("wait", { seconds: 1 });
    seen = (await act("observe", { radius: 2 })).text;
    check("When the main chest is gone, the nearest chest becomes the main chest", /The main chest is now the chest at \(5,65,2\)/.test(r.text) && /main chest \(5,65,2\)/.test(seen), `${r.text.split("\n")[0]} | ${seen.split("\n")[1]}`);

    // The generator's walls are broken and its water and lava run loose.
    for (const p of ["1 64 2", "4 64 2", "5 64 1", "4 63 1"]) await command(`setblock ${p} air`);
    await sleep(4000);
    r = await act("wait", { seconds: 1 });
    check("A leaking generator is noticed and its walls rebuilt before the next action", /generator was leaking water or lava; its walls were rebuilt/.test(r.text), r.text.split("\n").slice(0, 3).join(" | "));
    const walls = (await act("scan", { from: [0, 63, 0], to: [6, 64, 3] })).text;
    check("The walls are stone again and both sources are in place", /cobblestone \[\d+\]:[^\n]*y=63:[^|]*z=1 x=4[^\n]*y=64:[^\n]*z=1 x=5/.test(walls) && /water\(source\) \[\d+\]: y=64: z=1 x=1/.test(walls) && /lava\(source\) \[1\]: y=64: z=1 x=4/.test(walls), walls);
    const spawnNow = /spawn \((-?\d+),(-?\d+),(-?\d+)\)/.exec((await act("observe", { radius: 2 })).text);
    check("The respawn point is no longer the spot beside the generator", Boolean(spawnNow) && !(spawnNow[1] === "2" && spawnNow[3] === "2"), `spawn ${spawnNow?.slice(1, 4)}`);
    await sleep(8000);
    r = await act("harvest_generator", { count: 4, deposit: false }, 200000);
    check("The repaired generator makes cobblestone", r.ok && /\+[4-9]/.test(r.text), r.text);
    await act("put_in_chest", { x: 5, y: 65, z: 2, item: "cobblestone" });
    seen = (await act("observe", { radius: 2 })).text;
    const spawn = /spawn \((-?\d+),(-?\d+),(-?\d+)\)/.exec(seen);
    await command(`kill ${bot}`);
    await sleep(3000);
    try {
      await until("it to come back to life", async () => /health 20\/20/.test(await status()), 30000);
    } catch {
      // checked below
    }
    const back = /You are at \((-?\d+),(-?\d+),(-?\d+)\), health (\d+)/.exec(await status());
    check("After dying it comes back to life at the safe respawn point", Boolean(spawn) && Boolean(back) && Math.abs(Number(back[1]) - Number(spawn[1])) <= 1 && Math.abs(Number(back[3]) - Number(spawn[3])) <= 1 && Number(back[4]) === 20, `spawn ${spawn?.slice(1, 4)} | ${await status()}`);
    r = await act("kit", {}, 120000);
    check("And one kit call later it carries blocks again", r.ok && /cobblestone x\d+/.test(await status()), `${r.text.split("\n")[0]} | ${await status()}`);
  });

  await group("Night", async () => {
    backend.agent.defending = true;
    await give("cobblestone", 9);
    await give("bed", 1);
    await give("stone_sword", 1);
    await give("torch", 8);
    let r = await act("build_structure", { kind: "platform", x: 6, y: 64, z: -1, width: 3, length: 3 }, 200000);
    check("A small platform is built for the bed", r.ok && /BUILDING COMPLETE/.test(r.text), r.text);
    r = await act("place_block", { item: "bed", x: 7, y: 65, z: 0 });
    check("The bed is placed", r.ok && /bed/.test(r.text), r.text);
    r = await act("light_area", { radius: 6 }, 120000);
    await command("kill @e[family=monster]");
    await command("time set 13000");
    await act("move_to", { x: 2, y: 65, z: 2 });
    const seen = (await act("observe", { radius: 2 })).text;
    const safety = seen.split("\n").find((l) => l.startsWith("Safety:")) ?? "";
    check("Armed and on lit ground it is told it is fit for night work, and that it has a bed", /NIGHT/.test(safety) && /Night work: FIT/.test(safety) && /bed at \(7,65,0\)/.test(safety), safety);
    const start = Date.now();
    r = await act("wait_for_day", {}, 200000);
    const seconds = Math.round((Date.now() - start) / 1000);
    check(`With a bed, waiting for day sleeps and ends the night quickly (took ${seconds}s)`, r.ok && /slept through the night/.test(r.text) && seconds < 40, r.text);
    backend.agent.defending = false;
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
