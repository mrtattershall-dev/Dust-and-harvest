// Watch the AI play by itself for a few minutes with your configured AI model,
// in a throwaway world with nobody else online. Prints what it did and what it
// cost. Stop "npm start" first.     node server/trial-auto.mjs [minutes]
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startBackend } from "../backend/src/index.js";
import { BACKEND_PORT, BDS_DIR, DATA_DIR, ROOT } from "./paths.mjs";

const minutes = Math.max(1, Math.min(60, Number(process.argv[2]) || 8));
const WORLD = "skyai-verify";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "skyai-trial-"));
for (const f of ["game-token.txt", "config.json"]) {
  if (fs.existsSync(path.join(DATA_DIR, f))) fs.copyFileSync(path.join(DATA_DIR, f), path.join(dataDir, f));
}
const settings = JSON.parse(fs.readFileSync(path.join(dataDir, "config.json"), "utf8"));
fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({ ...settings, autonomous: true, dailyUsdLimit: Math.min(settings.dailyUsdLimit || 1, 1) }), { mode: 0o600 });

const backend = await startBackend({ port: BACKEND_PORT, dataDir, quiet: true, playAlone: true });
const bds = spawn("./bedrock_server", { cwd: BDS_DIR, env: { ...process.env, LD_LIBRARY_PATH: "." }, stdio: ["pipe", "ignore", "ignore"] });
let printed = 0;
const flush = () => {
  for (const e of backend.history.slice(printed)) console.log(`[${e.kind}] ${e.text.replace(/\n/g, " | ").slice(0, 300)}`);
  printed = backend.history.length;
};
// Pretend a player joins once the game is up, to see the greeting (nobody is really there).
const waitUntil = Date.now() + 90000;
while (!backend.link.connected && Date.now() < waitUntil) await sleep(500);
await sleep(6000);
backend.agent.onEvent({ type: "join", player: "Tester" });
const end = Date.now() + minutes * 60000;
while (Date.now() < end) {
  await sleep(5000);
  flush();
}
backend.agent.stop("Trial over.");
await sleep(3000);
flush();
const memory = JSON.parse(fs.readFileSync(path.join(dataDir, "memory.json"), "utf8"));
console.log("\nNOTES: " + memory.notes);
console.log("LESSONS: " + JSON.stringify(memory.lessons));
console.log("ABOUT ITSELF: " + JSON.stringify(memory.self));
console.log("PROJECTS: " + JSON.stringify(memory.projects));
console.log("JOURNAL: " + backend.agent.journal.latest(20).join(" | "));
console.log("USAGE: " + fs.readFileSync(path.join(dataDir, "usage.json"), "utf8"));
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
process.exit(0);
