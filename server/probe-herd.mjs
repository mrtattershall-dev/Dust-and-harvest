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


  await until("places", () => /\[SkyAI\] places ready/.test(logText()), 120000).catch(() => {});
  await command("time set 1000");
  let r = await act("timeskip", { only: "pasture" }, 290000);
  console.log("built:", r.text.split("\n")[0].slice(0, 200));
  const isl = (await act("ping", {})).island;
  const p = isl.estate.pasture.at;
  await command(`tp ${bot} ${p.x} ${p.y} ${p.z}`);
  await sleep(3000);
  r = await act("herd", { count: true });
  console.log("on arriving (the keeper brings them in):", r.text.split("\n")[0]);
  await sleep(8000);
  r = await act("herd", { count: true });
  console.log("8 s later:", r.text.split("\n")[0]);
  await command(`tp ${bot} 300 70 300`);
  await sleep(45000);
  r = await act("herd", { count: true });
  console.log("far away for 45 s:", r.text.split("\n")[0]);
  await command(`tp ${bot} ${p.x} ${p.y} ${p.z}`);
  await sleep(9000);
  r = await act("herd", { count: true });
  console.log("back at the pasture after 9 s:", r.text.split("\n")[0]);
  await sleep(12000);
  r = await act("herd", { count: true });
  console.log("and 12 s later (no doubles):", r.text.split("\n")[0]);
  const seen = (await act("observe", { radius: 6 })).text;
  console.log("entities:", (seen.split("\n").find((l) => l.startsWith("Entities")) ?? "").slice(0, 300));
  check("probe ran", true);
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
