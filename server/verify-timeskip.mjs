// Builds the "two months later" world on a throwaway world, checks that the AI
// can walk and use every part of it, and (with SKYAI_PREVIEW=<file>) saves a
// block scan of the result for rendering.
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
  console.log(`\nSkyAI time-skip test (no AI model) on Bedrock server at ${BDS_DIR}\n`);
  await until("the add-on to connect to the backend", () => link.connected, 90000);
  await until("the AI player to spawn", () => /Player Spawned: /.test(logText()), 30000);
  const bot = /Player Spawned: (\S+)/.exec(logText())?.[1] ?? "Claude";
  await sleep(4000);


  const parse = (text, out) => {
    for (const line of text.split("\n")) {
      const m = /^(.+?) \[(\d+)\]: (.*)$/.exec(line);
      if (!m) continue;
      for (const layer of m[3].split(" | ")) {
        const ym = /^y=(-?\d+): (.*)$/.exec(layer);
        if (!ym) continue;
        for (const run of ym[2].split("; ")) {
          const rm = /^z=(-?\d+) x=(-?\d+)(?:\.\.(-?\d+))?$/.exec(run);
          if (!rm) continue;
          for (let x = Number(rm[2]); x <= Number(rm[3] ?? rm[2]); x++) (out[m[1]] ??= []).push([x, Number(ym[1]), Number(rm[1])]);
        }
      }
    }
  };
  const scanBox = async (x0, x1, z0, z1, y0, y1) => {
    const out = {};
    for (let x = x0; x <= x1; x += 24) for (let z = z0; z <= z1; z += 24) {
      const r = await act("scan", { from: [x, y0, z], to: [Math.min(x + 23, x1), y1, Math.min(z + 23, z1)] });
      if (r.ok) parse(r.text, out);
    }
    return out;
  };
  const at = async () => /You are at \((-?\d+),(-?\d+),(-?\d+)\)/.exec(await status())?.slice(1, 4).map(Number) ?? [];
  const walk = async (name, p, ms = 240000) => {
    const r = await act("move_to", p, ms);
    const here = await at();
    check(`It can walk to ${name}`, r.ok && Math.abs(here[0] - p.x) <= 1 && Math.abs(here[2] - p.z) <= 1 && Math.abs(here[1] - p.y) <= 1, `${r.text.split("\n")[0]} | at ${here}`);
    return r.ok;
  };

  try {
    await until("the islands to be built", () => /\[SkyAI\] places ready/.test(logText()), 120000);
  } catch {
    // checked below
  }
  await command("time set 1000");
  await command("gamerule domobspawning false");
  let estate;
  await group("Building", async () => {
    const r = await act("timeskip", {}, 290000);
    let result = {};
    try {
      result = JSON.parse(r.text.split("\n").find((l) => l.startsWith("{")) ?? "{}");
    } catch {
      // checked below
    }
    estate = result.summary;
    check("The world is built out without a block failing to place", r.ok && result.placed > 10000 && (result.failed ?? []).length === 0, `placed ${result.placed}; failed: ${(result.failed ?? []).slice(0, 5).join(" | ")}\n${r.text.slice(0, 300)}`);
    const errors = logText().split("\n").filter((l) => /\[Scripting\].*(Error|error)/.test(l) && !/promise rejection/.test(l));
    check("No script errors while building", errors.length === 0, errors.slice(0, 3).join("\n"));
  });
  if (process.env.SKYAI_PREVIEW) {
    const vox = await scanBox(-45, 62, -62, 58, 54, 86);
    fs.writeFileSync(process.env.SKYAI_PREVIEW, JSON.stringify(vox));
    console.log(`(scan saved: ${Object.values(vox).reduce((n, c) => n + c.length, 0)} blocks)`);
  }

  await group("Living in it", async () => {
    if (!estate) throw new Error("nothing was built");
    let seen = (await act("observe", { radius: 3 })).text;
    const here = await at();
    check("It wakes up in the great hall of the keep", Math.abs(here[0] - estate.keep.hall.x) <= 1 && Math.abs(here[2] - estate.keep.hall.z) <= 1, `at ${here}, hall ${JSON.stringify(estate.keep.hall)}`);
    check("Its known places are the castle's", /keep great hall/.test(seen) && /storehouse/.test(seen) && /spawner hall/.test(seen) && /pasture/.test(seen), seen.split("\n")[1]?.slice(0, 400));
    check("The main chest is the treasury in its chamber", new RegExp(`main chest \\(${estate.chamber.chest.x},${estate.chamber.chest.y},${estate.chamber.chest.z}\\)`).test(seen), seen.split("\n")[1]?.slice(0, 200));
    check("It owns the spawner hall's machines, an iron golem among them", /iron_golem x2/.test(seen) && /skeleton x4/.test(seen), seen.split("\n").find((l) => l.includes("Your spawners"))?.slice(-500));
    check("Its coins and finished missions show two months of work", Number(/Coins: (\d+)/.exec(seen)?.[1]) >= 8000 && (() => { const m = /Missions finished (\d+)\/(\d+)/.exec(seen); return m && Number(m[2]) - Number(m[1]) <= 8 && Number(m[1]) >= 50; })(), seen.split("\n").filter((l) => /Coins|Missions finished/.test(l)).join(" | ").slice(0, 300));

    await walk("the top of the keep by its own stairs", estate.keep.roof);
    await walk("the keep's door", estate.keep.door);
    await walk("the castle gate", estate.castle.gate);
    let r = await act("go_to", { place: "market" }, 240000);
    check("The road leads from the gate to the Trading Post", r.ok && /You are at Trading Post/.test(r.text), r.text.split("\n")[0]);
    await walk("the storehouse", estate.storehouse.door);
    r = await act("look_in_chest", estate.storehouse.chests[4]);
    check("The storehouse's metal chest holds iron and diamonds", r.ok && /iron_ingot x104/.test(r.text) && /diamond x9/.test(r.text), r.text.split("\n")[0]);
    await walk("the spawner hall", estate.spawnerHall.door);
    r = await act("spawner", { action: "sell", kind: "skeleton" });
    check("It can reach and use a spawner in the hall", /skeleton at/.test(r.text), r.text.split("\n")[0]);
    await walk("the smithy", estate.smithy.at);
    await command(`give ${bot} iron_pickaxe 1`);
    r = await act("harvest_generator", { count: 8, deposit: false }, 200000);
    check("The castle's own generator makes cobblestone", r.ok && /\+([8-9]|1\d)/.test(r.text), r.text.split("\n").slice(0, 2).join(" | "));
    await walk("the top of the curtain wall", { x: estate.castle.bounds.x0 + 1, y: 70, z: estate.castle.gate.z + 12 });
    await walk("the castle garden", estate.garden.at);

    // The chamber: shelter, bed, treasury.
    await command(`give ${bot} bed 1`);
    await command(`give ${bot} cobblestone 8`);
    await act("move_to", estate.chamber.bedFrom, 240000);
    r = await act("place_block", { item: "bed", ...estate.chamber.bed });
    check("A bed goes into the lord's chamber", r.ok && /bed/.test(r.text), r.text.split("\n")[0]);
    r = await act("take_shelter", {}, 120000);
    check("The chamber works as its shelter: it goes in and closes the doorway", r.ok && /doorway is closed/.test(r.text), r.text.split("\n")[0]);
    r = await act("leave_shelter", {}, 60000);
    r = await act("kit", {}, 120000);
    check("kit works from the treasury", r.ok && /Kit from the main chest/.test(r.text), r.text.split("\n")[0]);

    // The farm, the barn, the animals.
    r = await act("go_to", { place: "fields" }, 290000);
    check("The widened bridge leads to the Farm Fields", r.ok && /You are at Farm Fields/.test(r.text), r.text.split("\n")[0]);
    r = await act("farm", { action: "tend" }, 290000);
    check("The fields are a working farm: tending harvests ripe crops and replants", r.ok && /harvested [1-9]\d* ripe crops \(replanted [1-9]/.test(r.text), r.text.split("\n")[0].slice(0, 300));
    await walk("the barn", estate.barn.door);
    await walk("the windmill", estate.windmill.at);
    await walk("the pasture", estate.pasture.at);
    await sleep(8000); // the herd keeper brings the animals in when someone arrives
    seen = (await act("observe", { radius: 12 })).text;
    const animals = seen.split("\n").find((l) => l.startsWith("Entities")) ?? "";
    check("Cows, sheep, pigs and chickens are in the pens", /cow "\w+" id=/.test(animals) && /sheep "\w+" id=/.test(animals) && /pig "\w+" id=/.test(animals) && /chicken "\w+" id=/.test(animals), animals.slice(0, 400));
    await walk("the machine yard", estate.machineYard.at);
    check("The cane works and the bamboo works are listed with their chests", /cane works \(cane_farm\) output chest/.test(seen = (await act("observe", { radius: 2 })).text) && /bamboo works \(bamboo_farm\)/.test(seen) && /castle smelter \(auto_smelter\)/.test(seen), seen.split("\n")[1]?.slice(-600));
    r = await act("go_to", { place: "forest" }, 290000);
    check("Another island is reachable over its bridge", r.ok && /You are at Forest Isle/.test(r.text), r.text.split("\n")[0]);
    r = await act("move_to", estate.keep.hall, 290000);
    check("And it finds its way home to the keep from there", r.ok, r.text.split("\n")[0]);
  });
  await group("Machines", async () => {
    if (!estate) throw new Error("nothing was built");
    const holds = async (chest, item) => new RegExp(`\\b${item} x(\\d+)`).exec((await act("look_in_chest", chest, 240000)).text)?.[1];
    const waitFor = async (chest, item, seconds) => {
      for (let t = 0; t < seconds; t += 10) {
        const n = await holds(chest, item);
        if (n) return Number(n);
        await sleep(10000);
      }
      return 0;
    };
    // Speed the plants up so that weeks of growing fit in a minute.
    await command("gamerule randomtickspeed 300");
    const cane = await waitFor(estate.machines["cane works"].chest, "sugar_cane", 180);
    check("The sugar cane farm cuts its own cane and delivers it to its chest", cane > 0, `sugar_cane in the chest: ${cane}`);
    const bamboo = await waitFor(estate.machines["bamboo works"].chest, "bamboo", 180);
    check("The bamboo farm does the same", bamboo > 0, `bamboo in the chest: ${bamboo}`);
    if (!cane || !bamboo) {
      const yard = (await act("scan", { from: [estate.machineYard.at.x, 64, estate.machineYard.at.z - 6], to: [estate.machineYard.at.x + 11, 70, estate.machineYard.at.z + 7] })).text;
      console.log("      machine yard blocks:\n      " + yard.split("\n").map((l) => l.slice(0, 230)).join("\n      "));
    }
    await command("gamerule randomtickspeed 1");

    // The auto-smelter.
    const sm = estate.machines["castle smelter"].chests;
    await command(`give ${bot} cobblestone 6`);
    await act("move_to", estate.smithy.at, 290000);
    let r = await act("put_in_chest", { ...sm.input, item: "cobblestone", count: 4 }, 240000);
    check("Cobblestone goes into the smelter's top chest", r.ok, r.text.split("\n")[0]);
    const stone = await waitFor(sm.output, "stone", 90);
    check("It comes out of the bottom chest as stone, with nobody touching the furnace", stone > 0, `stone in the output chest: ${stone}`);

    // Building one itself, from parts.
    r = await act("build_machine", { kind: "cane_farm", x: 49, y: 64, z: -28, length: 2 });
    check("Without the parts, build_machine lists what is missing and where it comes from", !r.ok && /Still missing/.test(r.text) && /piston \(have 0 of 2; craft: 3 planks/.test(r.text), r.text.slice(0, 500));
    for (const [item, n] of [["piston", 2], ["observer", 2], ["redstone", 2], ["hopper", 2], ["chest", 1], ["water_bucket", 1], ["glass", 6], ["stone_bricks", 26], ["dirt", 2], ["sugar_cane", 2]]) await command(`give ${bot} ${item} ${n}`);
    r = await act("build_machine", { kind: "cane_farm", name: "My first machine", x: 49, y: 64, z: -28, length: 2 }, 240000);
    check("With the parts it builds its own sugar cane farm, and the Engineer mission is paid", r.ok && /"My first machine" is built/.test(r.text) && /MISSION COMPLETE: Engineer/.test(r.text), r.text.slice(0, 500));
    const after = await status();
    check("The parts were used up and the bucket came back", !/piston|observer|hopper/.test(after) && /\bbucket x1/.test(after), after);
    await command("gamerule randomtickspeed 300");
    const own = await waitFor({ x: 52, y: 64, z: -23 }, "sugar_cane", 180);
    await command("gamerule randomtickspeed 1");
    check("The farm it built itself works too", own > 0, `sugar_cane in its chest: ${own}`);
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
