// End-to-end test of the newer abilities against the REAL Minecraft Bedrock
// server: hoe, planting, bone meal, buckets, smelting, eating, fighting.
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
  console.log(`\nSkyAI abilities test (no AI model) on Bedrock server at ${BDS_DIR}\n`);
  await until("the add-on to connect to the backend", () => link.connected, 90000);
  await until("the AI player to spawn", () => /Player Spawned: /.test(logText()), 30000);
  const bot = /Player Spawned: (\S+)/.exec(logText())?.[1] ?? "Claude";
  await sleep(4000);

  await command(`give ${bot} wooden_hoe 1`);
  await command(`give ${bot} wheat_seeds 2`);
  await command(`give ${bot} bone_meal 16`);
  try {
    await until("the items to arrive", async () => (await has("wooden_hoe")) && (await has("bone_meal")), 20000);
  } catch {
    // checked below
  }
  check("Console items reach the AI player's inventory", (await has("wooden_hoe")) && (await has("bone_meal")), await status());

  await group("Farming", async () => {
    // An inner block: drops from crops at the island edge can fly off.
    const soil = { x: 1, y: 64, z: 2 };
    const crop = { x: 1, y: 65, z: 2 };
    let r = await act("use_item_on", { item: "wooden_hoe", ...soil });
    check("Hoe turns grass into farmland", r.ok && /farmland/.test(r.text), r.text);
    r = await act("place_block", { item: "wheat_seeds", ...crop });
    check("Seeds are planted on the farmland", r.ok && /wheat/.test(r.text), r.text);
    let grown = false;
    let last = "";
    for (let i = 0; i < 12 && !grown; i++) {
      r = await act("use_item_on", { item: "bone_meal", ...crop });
      last = r.text;
      grown = /growth 7\/7/.test(r.text);
      if (!r.ok) break;
    }
    check("Bone meal grows the wheat to full", grown, last);
    r = await act("mine_block", crop);
    check("Harvesting the grown wheat gives wheat", r.ok && /picked up[^\n]*\bwheat x/.test(r.text), r.text);
  });

  await group("Buckets", async () => {
    const pond = { x: 1, y: 64, z: 3 };
    await command(`give ${bot} water_bucket 1`);
    let r = await act("mine_block", pond);
    check("A hole is dug for the water", r.ok && /broke/.test(r.text), r.text);
    r = await act("place_block", { item: "water_bucket", ...pond });
    check("Water bucket pours a water source", r.ok && /water\(source\)/.test(r.text) && (await has("bucket")) && !(await has("water_bucket")), r.text);
    r = await act("fill_bucket", pond);
    check("Empty bucket scoops the water back up", r.ok && (await has("water_bucket")), r.text);
  });

  await group("Smelting", async () => {
    await command(`give ${bot} furnace 1`);
    await command(`give ${bot} cobblestone 2`);
    await command(`give ${bot} oak_planks 2`);
    let r = await act("place_block", { item: "furnace", x: 2, y: 65, z: 4 });
    check("Furnace is placed", r.ok && /furnace/.test(r.text), r.text);
    r = await act("smelt", { item: "cobblestone", count: 2 }, 180000);
    check("Furnace smelts cobblestone into stone", r.ok && /\bstone x2/.test(r.text), r.text);
  });

  await group("Eating", async () => {
    await command(`effect ${bot} hunger 30 255`);
    try {
      await until("hunger to drop", async () => (await hunger()) < 18, 60000);
    } catch {
      // checked below
    }
    await command(`effect ${bot} clear`);
    const before = await hunger();
    await command(`give ${bot} bread 2`);
    const r = await act("eat", { item: "bread" });
    const after = await hunger();
    check("Eating bread raises hunger", r.ok && after > before, `${r.text}\nhunger before ${before}, after ${after}`);
  });

  await group("Building", async () => {
    await command(`give ${bot} cobblestone 8`);
    const r = await act("place_block", { item: "cobblestone", positions: [[6, 64, 0], [6, 64, 1], [6, 64, 2], [7, 64, 0], [7, 64, 1], [7, 64, 2]] });
    check("Six blocks placed in a row in one call", r.ok && (r.text.match(/placed, the block there is now cobblestone/g) ?? []).length === 6, r.text.split("\n").filter((l) => /FAILED/.test(l)).join(" ") || r.text);
  });

  await group("Fighting", async () => {
    await command(`give ${bot} wooden_sword 1`);
    // The island is tiny, so allow a few tries in case the pig still ends up over the edge.
    let seenId = false;
    let killed = false;
    let last = "";
    for (let attempt = 0; attempt < 3 && !killed; attempt++) {
      // Stand at the east end of the north row with the pig two blocks west, held
      // still: hits knock it further along the row instead of over the edge.
      await act("move_to", { x: 5, y: 65, z: 0 });
      await command("kill @e[type=pig]");
      await command("summon pig 3 65 0");
      await command("effect @e[type=pig] slowness 60 255 true");
      const seen = (await act("observe", { radius: 6 })).text;
      const id = /pig id=(-?\d+)/.exec(seen)?.[1];
      last = seen.split("\n").pop();
      if (!id) continue;
      seenId = true;
      const r = await act("attack", { id, hits: 15 });
      last = r.text;
      killed = r.ok && /Killed the pig/.test(r.text);
    }
    check("A summoned pig shows up in the observation with an id", seenId, seenId ? "" : last);
    check("Attacking kills the pig", killed, last);
  });

  await group("Trees", async () => {
    let seen = (await act("observe", { radius: 3 })).text;
    const line = () => seen.split("\n").find((l) => l.startsWith("Trees on the home island")) ?? "";
    check("Observation reports the trees and saplings", /[1-9]\d* log blocks standing, 0 saplings planted; you carry 0 saplings/.test(line()) && /no sapling in reserve/.test(line()), line());
    let r = await act("emergency_sapling", {});
    check("Emergency saplings are refused while a tree stands", !r.ok && !r.needsApproval && /Not an emergency/.test(r.text), r.text || JSON.stringify(r));
    // Breaking leaves with no sapling in reserve must produce one within 8 leaves, straight into the inventory.
    const leafSpots = [];
    for (const l of seen.split("\n")) {
      if (!l.includes("oak_leaves [")) continue;
      for (const m of l.matchAll(/y=(\d+): ([^|]+)/g)) for (const row of m[2].matchAll(/z=(-?\d+) x=(-?\d+)/g)) leafSpots.push([Number(row[2]), Number(m[1]), Number(row[1])]);
    }
    const wide = (await act("observe", { radius: 6 })).text;
    const spots = [];
    for (const l of wide.split("\n")) {
      if (!l.includes("oak_leaves [")) continue;
      for (const m of l.matchAll(/y=(\d+): ([^|]+)/g)) for (const row of m[2].matchAll(/z=(-?\d+) x=(-?\d+)/g)) spots.push([Number(row[2]), Number(m[1]), Number(row[1])]);
    }
    r = await act("mine_block", { positions: spots.slice(0, 12) }, 240000);
    check("Breaking leaves with no sapling in reserve yields a sapling", spots.length >= 8 && (await has("oak_sapling")), `${spots.length} leaf rows found; ${await status()}`);
    await command(`clear ${bot} oak_sapling`);
    await command("fill -3 64 -3 9 76 9 air replace oak_log");
    await command("fill -3 64 -3 9 76 9 air replace oak_leaves");
    seen = (await act("observe", { radius: 3 })).text;
    check("With no tree left the observation raises the alarm", /WARNING: NO TREE AND NO SAPLING/.test(line()), line());
    r = await act("emergency_sapling", {});
    check("With no tree, no sapling and nobody online to ask, two emergency saplings are handed over", r.ok && /EMERGENCY SAPLINGS TAKEN/.test(r.text) && (await has("oak_sapling")), r.text);
    r = await act("place_block", { item: "oak_sapling", x: 0, y: 65, z: 5 });
    seen = (await act("observe", { radius: 3 })).text;
    check("A planted sapling is counted, and the one still carried is flagged", /1 saplings planted; you carry 1 saplings/.test(line()) && /PLANT THE SAPLINGS/.test(line()), line());
    r = await act("mine_block", { x: 0, y: 65, z: 5 });
    check("Digging up a planted sapling needs the human's yes", Boolean(r.needsApproval), r.needsApproval || r.text);
  });

  await group("Watching", async () => {
    // The add-on notices a monster next to the AI by itself and the backend reacts without any AI model.
    await command("time set midnight");
    await act("move_to", { x: 5, y: 65, z: 0 });
    await command("summon zombie 2 65 0");
    await command("effect @e[type=zombie] slowness 60 255 true");
    const noticed = () => backend.history.some((e) => e.kind === "info" && /Monster: zombie/.test(e.text));
    const fought = () => backend.history.some((e) => e.kind === "say" && /Got the zombie|Knocked the zombie off/.test(e.text));
    try {
      await until("the monster report", noticed, 15000);
    } catch {
      // checked below
    }
    check("A monster near the AI is reported by the game on its own", noticed(), backend.history.filter((e) => e.kind === "info").slice(-2).map((e) => e.text).join(" | "));
    try {
      await until("the fight to end", fought, 60000);
    } catch {
      // checked below
    }
    check("The AI fights it off without being told", fought(), backend.history.slice(-4).map((e) => `[${e.kind}] ${e.text.split("\n")[0]}`).join(" | "));
    const journal = backend.agent.journal.latest(3).join(" | ");
    check("The fight is written in the journal", /fought off a zombie|knocked a zombie off/.test(journal), journal);
    const seen = (await act("observe", { radius: 3 })).text;
    check("Observation still works afterwards", /health \d+\/20/.test(seen), seen.split("\n")[0]);
  });

  await group("Shelter", async () => {
    await command("kill @e[family=monster]");
    await command("time set noon");
    await command(`give ${bot} cobblestone 64`);
    await command(`give ${bot} cobblestone 30`);
    let r = await act("build_shelter", { x: 6, y: 64, z: -2 }, 280000);
    check("A complete shelter is built in one call", r.ok && /SHELTER COMPLETE/.test(r.text), r.text);
    r = await act("take_shelter", {}, 120000);
    check("The AI goes inside and closes the doorway", r.ok && /doorway is closed/.test(r.text), r.text);
    let seen = (await act("observe", { radius: 3 })).text;
    const safety = () => seen.split("\n").find((l) => l.startsWith("Safety:")) ?? "";
    check("Observation says it is inside the closed shelter", /inside the closed shelter/.test(safety()), safety());
    await command("time set midnight");
    await command("summon zombie 5 65 0");
    await command("summon zombie 5 65 2");
    await sleep(25000);
    seen = (await act("observe", { radius: 3 })).text;
    check("Two zombies outside at night cannot hurt it", /health 20\/20/.test(seen) && /NIGHT/.test(safety()), `${seen.split("\n")[0]} | ${safety()}`);
    await command("kill @e[family=monster]");
    await command("time set noon");
    r = await act("leave_shelter", {}, 60000);
    check("The doorway opens again in the morning", r.ok && /is open/.test(r.text), r.text);
    r = await act("move_to", { x: 2, y: 65, z: 0 });
    check("It can walk back out onto the island", r.ok, r.text);
  });

  await group("Away", async () => {
    // With nobody online and nothing to do, the AI's player leaves the world so monsters cannot kill it.
    const before = await status();
    try {
      await until("the AI player to be parked", () => /AI player parked/.test(logText()), 100000);
    } catch {
      // checked below
    }
    check("With nobody online the AI's player is taken out of the world after a minute", /AI player parked/.test(logText()), "");
    const after = await status();
    check("It comes back with its inventory when needed", after.replace(/^.*Inventory:/, "") === before.replace(/^.*Inventory:/, "") && /wooden_sword/.test(after), after);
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
