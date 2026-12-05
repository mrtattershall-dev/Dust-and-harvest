// The agent's own rules, tested without the game or a model:
// lessons (duplicates, giving up, expiry), refusing pointless repeats,
// and the stall check.   node server/test-agent.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Agent } from "../backend/src/agent.js";
import { Budget } from "../backend/src/budget.js";
import { Config } from "../backend/src/config.js";
import { addLesson, dropLesson, expireLessons, lessonLines, normaliseLessons, replaceLesson, similarity, upvoteLesson } from "../backend/src/lessons.js";

let failed = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `\n      ${String(detail).slice(0, 600)}`}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- lessons ----------
{
  const old = [
    "Creeper and skeleton camping the generator keep me in the shelter for whole nights; do not fight a creeper beside lava/water/farm.",
    "After a fire/lava death the respawn can leave you on air beside lava with an empty pack. Do not move; wait for a human with a pickaxe and blocks.",
  ];
  const list = normaliseLessons(old);
  check("Old plain-text lessons are carried over with ids and votes", list.length === 2 && list[0].id === 1 && list[1].id === 2 && list.every((l) => l.votes === 1 && l.text));
  let r = addLesson(list, "Carry 16 cobblestone and a pickaxe whenever you work near water or lava.");
  check("A new lesson that says what to do is saved", r.ok && list.length === 3 && list[2].kind === "how", r.text);
  r = addLesson(list, "Always carry a pickaxe and 16 cobblestone when you work near lava or water.");
  check("A lesson that repeats an existing one is refused and points at it", !r.ok && /#3/.test(r.text) && list.length === 3, r.text);
  r = addLesson(list, "Unarmed with an empty pack: stay out of sight, save notes and wait for a human.");
  check("A lesson that says to wait for a human is refused", !r.ok && /Nobody is coming/.test(r.text), r.text);
  r = addLesson(list, "Once all missions are done and it is daytime, save notes and end the session.");
  check("A lesson that says to end the session is refused", !r.ok && /may not tell you to stop/.test(r.text), r.text);
  r = addLesson(list, "Never walk out to a skeleton in the open with only a sword.");
  check("A lesson that only says what to avoid is saved but marked to expire", r.ok && list[3].kind === "avoid" && /expires/.test(r.text), r.text);
  r = upvoteLesson(list, "#3");
  check("Upvoting counts", r.ok && list[2].votes === 2, r.text);
  r = upvoteLesson(list, 3);
  check("A second upvote the same day is refused", !r.ok && list[2].votes === 2 && /already upvoted/.test(r.text), r.text);
  r = replaceLesson(list, 4, "Skeletons out-range a sword: fight them with a bow, a shield and iron armor, or from a doorway.");
  check("Replacing turns a fear into advice", r.ok && list[3].kind === "how", r.text);
  const twoDays = Date.now() + 48 * 3600000;
  const gone = expireLessons(list, twoDays);
  check("Unconfirmed avoid-only lessons expire; advice stays", gone.length === 2 && list.length === 2 && list.every((l) => l.kind === "how"), JSON.stringify(list.map((l) => l.text)));
  const kept = normaliseLessons(["Never mine the block under your feet at the edge."]);
  kept[0].votes = 3;
  check("A confirmed avoid lesson does not expire", expireLessons(kept, twoDays).length === 0);
  const full = [];
  const topics = ["wheat farm water", "skeleton bow shield", "bridge torch night", "spawner chicken furnace", "market demand hour", "tower stair door", "bed sleep monsters", "generator lid notch", "sapling leaves trunk", "chest bank kit", "armor iron ingots", "portal obsidian flint"];
  for (const t of topics) addLesson(full, `About ${t}: handle it the way that worked.`);
  r = addLesson(full, "Completely different thirteenth topic about bamboo jungle cocoa.");
  check("At most twelve lessons: the thirteenth is refused and names the weakest", full.length === 12 && !r.ok && /weakest is #/.test(r.text), `${full.length} ${r.text}`);
  check("Dropping frees a place", dropLesson(full, 1).ok && addLesson(full, "Completely different thirteenth topic about bamboo jungle cocoa.").ok);
  check("Similarity is high for a rewording and low for another subject", similarity("Keep 16 cobblestone and a pickaxe near water", "Near water keep a pickaxe and 16 cobblestone") > 0.6 && similarity("Keep 16 cobblestone and a pickaxe near water", "Sell wheat when it is in demand") < 0.2);
  const mixed = normaliseLessons(["Never fight an enderman.", "Carry a bow for skeletons."]);
  check("When stalled, the avoid lessons are left out of what the model sees", lessonLines(mixed).length === 2 && lessonLines(mixed, { withoutAvoid: true }).length === 1 && /bow/.test(lessonLines(mixed, { withoutAvoid: true })[0]));
}

// ---------- the agent with a stand-in game and a scripted model ----------
function makeAgent({ plans, replies, memory, jobs }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "skyai-agent-"));
  if (memory) fs.writeFileSync(path.join(dataDir, "memory.json"), JSON.stringify(memory));
  const config = new Config(dataDir);
  config.save({ autonomous: true, playAlone: true, solo: true, dailyUsdLimit: 0, dailyTokenLimit: 0 });
  const calls = [];
  const seenByModel = [];
  let progress = 100;
  const link = {
    connected: true,
    rpc: async (method, args) => {
      calls.push({ method, args });
      if (method === "ping") return { ok: true, players: [], night: false, island: { shelter: {} }, coins: 10, missions: "", progress, ...(jobs ? { jobs } : {}), nextJob: { title: "Quarry order", progress: "0/128", how: "Harvest 128 cobblestone.", coins: 30 } };
      if (method === "observe") return { ok: true, text: "You are at (1,65,1), health 20/20, hunger 20/20. Inventory: empty." };
      if (method === "say") return { ok: true, text: "Message sent." };
      const reply = replies[method]?.(args) ?? { ok: true, text: "Done.\nYou are at (1,65,1), health 20/20, hunger 20/20. Inventory: empty." };
      if (reply.gain) progress += reply.gain;
      return reply;
    },
  };
  const makeProvider = () => {
    let plan;
    return {
      step: async ({ input }) => {
        if (input.text) seenByModel.push(input.text);
        if (input.toolResults) seenByModel.push(...input.toolResults.map((r) => r.content));
        plan ??= [...(plans.shift() ?? [])];
        const next = plan.shift();
        const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        if (!next) return { text: "Nothing more to do.", toolCalls: [], model: "scripted", usage };
        return { text: "", toolCalls: [{ id: `c${Math.random()}`, name: next[0], input: next[1] }], model: "scripted", usage };
      },
    };
  };
  const log = [];
  const agent = new Agent({ link, config, budget: new Budget(dataDir, config), log: (kind, text) => log.push(`[${kind}] ${text}`), dataDir, makeProvider });
  return { agent, calls, seenByModel, log, dataDir };
}
const idle = async (agent, ms = 15000) => {
  const start = Date.now();
  while (agent.view().working || agent.tasks.length > 0) {
    if (Date.now() - start > ms) throw new Error("the agent did not finish");
    await sleep(50);
  }
};

{
  const fail = { ok: false, kind: "no_path", text: "FAILED (no_path): No walkable path to (9,65,9).\nYou are at (1,65,1), health 20/20, hunger 20/20. Inventory: empty." };
  const { agent, calls, seenByModel, log } = makeAgent({
    plans: [[["move_to", { x: 9, y: 65, z: 9 }], ["move_to", { x: 9, y: 65, z: 9 }], ["move_to", { x: 9, y: 65, z: 8 }]]],
    replies: { move_to: () => fail },
  });
  agent.onChat("Tester", "walk to 9 65 9");
  await sleep(100);
  await idle(agent);
  const moves = calls.filter((c) => c.method === "move_to");
  check("The same call that just failed on the same state is not sent to the game again", moves.length === 2 && moves[1].args.z === 8, JSON.stringify(moves));
  check("The model is told why it was refused", seenByModel.some((t) => /^REFUSED: this exact call failed/.test(t) && /no_path/.test(t)), seenByModel.slice(-4).join(" | "));
  check("A different call is still tried", log.some((l) => /Refused a repeat of move_to/.test(l)));
  check("What the game measured is written next to the task's outcome", /measured by the game: NOTHING that counts changed/.test(agent.memory.recent.at(-1).outcome), agent.memory.recent.at(-1).outcome);
}

{
  // Three of its own sessions with nothing measured: the next one must be a stall alert without the cautious lessons.
  const { agent, seenByModel, log } = makeAgent({
    plans: [[["harvest_generator", { count: 16 }]]],
    replies: { harvest_generator: () => ({ ok: true, gain: 16, text: "Broke the generator block 16 times.\nChanged: +cobblestone x16.\nYou are at (3,64,2), health 20/20, hunger 20/20. Inventory: cobblestone x16." }) },
    memory: { notes: "", recent: [], lessons: ["Never go near the lava and water gap at home.", "Carry a bow for skeletons."], failures: [], projects: [], self: [], players: {}, gains: [0, 0, 0] },
  });
  await sleep(2600); // the agent's own idle check starts the next session
  await idle(agent);
  const first = seenByModel[0] ?? "";
  check("After three sessions with nothing measured, the next session starts with a stall alert naming a job", /STALL ALERT/.test(first) && /Quarry order/.test(first), first.slice(-900));
  check("The cautious lesson is left out of that session and the useful one kept", !/lava and water gap/.test(first) && /Carry a bow for skeletons/.test(first), first.slice(0, 900));
  check("The stall is logged", log.some((l) => /Stall check: nothing measurable changed in the last 3 sessions/.test(l)));
  check("Once work is measured again the stall is over", agent.memory.gains.at(-1) === 16 && /progress \+16/.test(agent.memory.recent.at(-1).outcome), JSON.stringify(agent.memory.gains));
  agent.config.save({ autonomous: false });
}

{
  // The job named last time turned out impossible: the next stall alert must lead with a different one.
  const jobs = [
    { title: "Scourge of the night", progress: "61/150", how: "Kill 150 monsters.", coins: 300 },
    { title: "Sell what your spawners made", progress: "1200 items waiting", how: "spawner with action sell.", coins: 530 },
    { title: "Master builder", progress: "338/2000", how: "Place 2000 blocks.", coins: 250 },
  ];
  const { agent, seenByModel, log } = makeAgent({
    plans: [[]],
    replies: {},
    jobs,
    memory: { notes: "", recent: [], lessons: [], failures: [], projects: [], self: [], players: {}, gains: [0, 0, 0, 0], lastStallJob: "Scourge of the night" },
  });
  await sleep(5600);
  await idle(agent);
  const first = seenByModel[0] ?? "";
  const order = ["Sell what your spawners made", "Master builder", "Scourge of the night"].map((t) => first.indexOf(t));
  check("A stall alert lists doable jobs and puts the one named last time at the back", /STALL ALERT/.test(first) && order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], first.slice(first.indexOf("STALL"), first.indexOf("STALL") + 900));
  check("It tells the model to skip a job that is not possible right now", /Take the first of these that is possible right now/.test(first));
  check("After a session with nothing measured the next one is not started straight away", agent.idleStreak >= 1, String(agent.idleStreak));
  agent.config.save({ autonomous: false });
}

{
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "skyai-budget-"));
  const config = new Config(dataDir);
  config.save({ dailyUsdLimit: 2 });
  const budget = new Budget(dataDir, config);
  const at = (hours) => Math.floor(Date.now() / 86400000) * 86400000 + hours * 3600000;
  budget.state.usd = 0.3;
  check("Early in the day a little spending is within the pace (two hours of head start)", budget.minutesAheadOfPace(at(3)) === 0);
  budget.state.usd = 1.0;
  const wait = budget.minutesAheadOfPace(at(3));
  check("Half the day's limit spent three hours in is ahead of the pace, by about seven hours", wait > 6.5 * 60 && wait < 7.5 * 60, String(wait));
  check("The same spending is on pace by mid-afternoon", budget.minutesAheadOfPace(at(15)) === 0);
  budget.state.usd = 1.99;
  check("Near the end of the day almost the whole limit may be spent", budget.minutesAheadOfPace(at(23)) === 0);
  config.save({ pace: false });
  budget.state.usd = 1.0;
  check("Pacing can be switched off", budget.minutesAheadOfPace(at(3)) === 0);
}

console.log(`\n${failed === 0 ? "ALL CHECKS PASSED" : `${failed} CHECK(S) FAILED`}`);
process.exit(failed === 0 ? 0 : 1);
