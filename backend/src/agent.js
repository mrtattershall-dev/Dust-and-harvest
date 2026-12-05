// The teammate's brain. Chat from the human becomes a task; for each task the
// AI model decides which actions to take, the add-on carries them out with the
// AI's player, and the verified results go back to the model. Model calls are
// bounded per task and per day.
import fs from "node:fs";
import path from "node:path";
import { Journal } from "./journal.js";
import { autonomousInstruction, joinInstruction, lowBlocksInstruction, stallInstruction, systemPrompt, taskMessage } from "./prompt.js";
import { addLesson, dropLesson, expireLessons, lessonLines, normaliseLessons, replaceLesson, upvoteLesson } from "./lessons.js";
import { AnthropicProvider } from "./providers/anthropic.js";
import { OpenAICompatibleProvider } from "./providers/openai.js";
import { readManual } from "./manual.js";
import { TOOLS } from "./tools.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const YES = /^!?(yes|y|ok|okay|sure|do it|go ahead|approve|approved)[.!]*$/i;
const NO = /^!?(no|n|nope|don't|dont|stop|deny|denied|cancel)[.!]*$/i;

const HELP = [
  "Talk to me normally to give me a job or ask a question.",
  "!status - what I'm doing, my inventory, today's AI usage",
  "!stop - stop what I'm doing right now",
  "!come - walk to you",
  "!auto on / !auto off - let me keep playing on my own",
  "!away on / !away off - keep playing while nobody is in the world",
  "!solo on / !solo off - solo: I play my own game and make my own risky calls; off: I ask you first",
  "!yes / !no - answer when I ask for permission",
  "For you: !menu (tap menu), !missions, !coins, !market, !sell <item> or !sell all, !buy <item>, !ah (auction house), !places, !season",
];

export class Agent {
  /**
   * @param {object} deps
   * @param {import("./game.js").GameLink} deps.link
   * @param {import("./config.js").Config} deps.config
   * @param {import("./budget.js").Budget} deps.budget
   * @param {(kind: string, text: string) => void} deps.log
   * @param {string} deps.dataDir
   * @param {(account: object) => object} [deps.makeProvider] test hook
   */
  constructor({ link, config, budget, log, dataDir, makeProvider, playAlone = false }) {
    this.playAlone = playAlone; // test hook: play on its own even with no human online
    this.greetWithModel = makeProvider === undefined; // scripted test providers get the fixed greeting
    this.link = link;
    this.config = config;
    this.budget = budget;
    this.log = log;
    this.makeProvider = makeProvider ?? defaultProvider;
    this.memoryFile = path.join(dataDir, "memory.json");
    this.memory = emptyMemory();
    this.journal = new Journal(dataDir);
    try {
      this.memory = { ...this.memory, ...JSON.parse(fs.readFileSync(this.memoryFile, "utf8")) };
    } catch {
      // nothing remembered yet
    }
    // Memory files written by older versions lack the newer lists.
    for (const [key, value] of Object.entries(emptyMemory())) if (typeof this.memory[key] !== typeof value || Array.isArray(this.memory[key]) !== Array.isArray(value)) this.memory[key] = value;
    this.memory.lessons = normaliseLessons(this.memory.lessons);
    this.defending = false;
    this.lastStatus = ""; // the last "You are at ..." line seen: position and inventory
    this.pacing = false;
    this.failedCalls = new Map(); // call signature -> { status, why }: calls that failed and have not been worth repeating since
    this.world = null; // coins and missions as last reported by the game, for the web page
    this.shelteredForNight = false;
    this.idleStreak = 0; // own-play tasks in a row that changed nothing
    this.tasks = [];
    this.current = null; // { instruction, sender, inbox: [], stop: false }
    this.approval = null; // { question, resolve }
    this.lastAuto = 0;
    this.working = false;
    setInterval(() => this.#idleTick(), 2000).unref();
  }

  // ---------- input ----------

  /** A chat line from a human player (or from the web page). */
  onChat(sender, raw) {
    const message = String(raw).trim();
    if (!message) return;
    this.idleStreak = 0;
    if (this.approval && (YES.test(message) || NO.test(message))) {
      this.answerApproval(YES.test(message), sender);
      return;
    }
    if (message.startsWith("!")) {
      this.#command(sender, message.slice(1).trim().toLowerCase());
      return;
    }
    if (this.config.get("listen") === "mention" && !message.toLowerCase().includes(this.config.get("botName").toLowerCase())) return;
    if (this.current) {
      // Passed to the model with its next step, so the human can redirect a running task.
      this.current.inbox.push(`${sender} says in chat: "${message}"`);
      return;
    }
    this.tasks.push({ instruction: message, sender });
    this.#pump();
  }

  answerApproval(yes, who = "The player") {
    if (!this.approval) return false;
    const { resolve } = this.approval;
    this.approval = null;
    this.log("info", `${who} answered the permission request: ${yes ? "yes" : "no"}`);
    resolve(yes);
    return true;
  }

  stop(reason = "Stopped.") {
    this.tasks = [];
    if (this.approval) this.answerApproval(false, "Stop");
    if (this.current) {
      this.current.stop = true;
      this.link.rpc("stop", {}, 5000).catch(() => {});
    }
    this.log("info", reason);
  }

  async #command(sender, command) {
    try {
      if (command === "help") {
        for (const line of HELP) await this.say(line);
      } else if (command === "status") {
        const doing = this.current ? `Working on: "${this.current.instruction}"` : this.config.get("autonomous") ? "Idle (playing on my own is ON)." : "Idle, waiting for instructions.";
        await this.say(doing);
        const reply = await this.link.rpc("observe", { radius: 2 }, 15000);
        await this.say(String(reply.text).split("\n")[0]);
        await this.say(this.budget.summary());
      } else if (command === "stop") {
        this.stop(`${sender} asked me to stop.`);
        await this.say("Stopped.");
      } else if (command === "come") {
        const reply = await this.link.rpc("come_to_player", { name: sender }, 60000);
        if (!reply.ok) await this.say(String(reply.text).split("\n")[0]);
      } else if (command === "auto on" || command === "auto off") {
        this.config.save({ autonomous: command === "auto on" });
        await this.say(command === "auto on" ? "OK, I'll keep playing on my own when idle. !auto off to stop." : "OK, I'll wait for instructions.");
      } else if (command === "away on" || command === "away off") {
        this.config.save(command === "away on" ? { playAlone: true, autonomous: true } : { playAlone: false });
        await this.say(command === "away on" ? "OK, I'll keep playing while you're gone, until today's spending limit. !away off to stop." : "OK, I'll only play while someone is here.");
      } else if (command === "solo on" || command === "solo off") {
        this.config.save(command === "solo on" ? { solo: true, autonomous: true } : { solo: false });
        await this.say(command === "solo on" ? "OK, solo it is: my own goals, my own risks. I'll still help when you ask." : "OK, teammate mode: I'll ask you before anything risky.");
      } else if (command === "yes" || command === "no") {
        await this.say("I'm not waiting for an answer right now.");
      } else {
        await this.say("Unknown command. Type !help.");
      }
    } catch (error) {
      this.log("error", `Command failed: ${error.message}`);
    }
  }

  onEvent(event) {
    if (event.type === "chat") {
      this.log("chat", `${event.sender}: ${event.message}`);
      this.onChat(event.sender, event.message);
    } else if (event.type === "join") {
      this.log("info", `${event.player} joined.`);
      this.idleStreak = 0;
      this.#greet(event.player);
    } else if (event.type === "leave") {
      this.log("info", `${event.player} left.`);
      if (event.player && event.player !== this.config.get("botName")) {
        this.memory.players[event.player] = { lastSeen: new Date().toISOString() };
        this.#saveMemory();
      }
    } else if (event.type === "threat") {
      this.#onThreat(event);
    } else if (event.type === "low") {
      this.#onLowBlocks(event);
    } else if (event.type === "hurt") {
      this.log("info", `${event.player} is badly hurt (health ${event.health}/20).`);
      if (this.current) this.current.inbox.push(`Heads-up from the game: ${event.player} is badly hurt (health ${event.health}/20) at (${event.at.x},${event.at.y},${event.at.z}).`);
    } else if (event.type === "death") {
      const who = event.player || "I";
      const how = (event.by ? `killed by a ${event.by}` : `cause: ${event.cause}`) + (event.where ?? "");
      this.log("info", `${who} died (${how}).`);
      this.journal.add(`${who} died (${how}).`, "game");
      if (this.current && event.player) this.current.inbox.push(`Heads-up from the game: ${event.player} just died (${how}).`);
    } else if (event.type === "ready") {
      this.log("info", "The AI player is in the world.");
      this.link.rpc("config", { name: this.config.get("botName") }, 15000).catch(() => {});
    }
  }

  // ---------- things the game reports by itself ----------

  /** Welcome a player back in the AI's own voice, or with a fixed line when no model can be used. */
  #greet(player) {
    const account = this.config.activeAccount();
    const last = this.memory.players[player]?.lastSeen;
    if (this.budget.blocked() || (account.needsKey && !account.apiKey) || this.greetWithModel === false) {
      this.say(`Hi ${player}! I'm ready. Tell me what to do, or type !help.`).catch(() => {});
      return;
    }
    if (this.current) {
      this.current.inbox.push(`${player} just joined the world${last ? ` (last here ${ago(last)})` : " for the first time"}. Greet them with say in a sentence or two, in your own voice.`);
      return;
    }
    this.tasks.unshift({ instruction: joinInstruction({ player, lastSeen: last ? ago(last) : "" }), sender: "", label: `Greeting ${player}` });
    this.#pump();
  }

  /** A monster is close to a player or to the AI. Plain code reacts first; the model hears about it. */
  #onThreat(event) {
    const whom = event.near || "me";
    const where = `(${event.at.x},${event.at.y},${event.at.z})`;
    this.log("info", `Monster: ${event.mob} ${event.distance} blocks from ${whom} at ${where}.`);
    if (this.current) {
      // Interrupt the running action so the model can deal with it on its next step.
      this.current.inbox.push(`DANGER reported by the game: a ${event.mob} (id ${event.id}) is ${event.distance} blocks from ${whom} at ${where}. Deal with it now (attack it, or keep away if it is a creeper), then carry on.`);
      this.link.rpc("stop", {}, 5000).catch(() => {});
      return;
    }
    if (this.defending || event.mob === "creeper") return; // creepers: the warning in chat is the safe reaction
    this.defending = true;
    this.link
      .rpc("attack", { id: event.id, hits: 12 }, 60000)
      .then((reply) => {
        // News lines (armor put on, a mission paid) can come before the fight's own line.
        const lines = String(reply.text ?? "").split("\n");
        const line = lines.find((l) => /^(Killed|Hit|RETREAT|Swung)/.test(l)) ?? lines[0];
        this.log(reply.ok ? "result" : "fail", line);
        const mob = event.mob.replace(/_/g, " ");
        if (reply.ok && /^Killed/.test(line)) {
          this.journal.add(`I fought off a ${mob} near ${whom === "me" ? "myself" : whom}.`, "game");
          return this.say(`Got the ${mob}.`);
        }
        if (reply.ok && /out of reach/.test(line)) {
          this.journal.add(`I knocked a ${mob} off the island near ${whom === "me" ? "myself" : whom}.`, "game");
          return this.say(`Knocked the ${mob} off the edge.`);
        }
        if (reply.ok && /^RETREAT/.test(line)) {
          // Losing the fight: plain code gets it to safety before the model is asked anything.
          this.journal.add(`A ${mob} had me down to low health and I ran for the shelter.`, "game");
          return this.link.rpc("take_shelter", {}, 120000).then((r) => this.log(r.ok ? "result" : "fail", String(r.text ?? "").split("\n")[0]));
        }
      })
      .catch(() => {})
      .finally(() => {
        this.defending = false;
      });
  }

  /** The human is building and running out of blocks. */
  #onLowBlocks(event) {
    this.log("info", `${event.player} is down to ${event.count} ${event.item}.`);
    const text = lowBlocksInstruction(event);
    if (this.current) {
      if (!this.current.sender) this.current.inbox.push(text); // only interrupt its own play, not a job the human gave it
      return;
    }
    if (!this.config.get("autonomous") || this.budget.blocked()) return;
    this.tasks.push({ instruction: text, sender: "", label: `Helping ${event.player}` });
    this.#pump();
  }

  // ---------- output ----------

  /** Say something in game chat as the AI's player. */
  async say(text) {
    this.log("say", text);
    // Game chat lines are short; split long answers.
    const chunks = String(text).match(/[\s\S]{1,240}(\s|$)/g) ?? [String(text)];
    for (const chunk of chunks.slice(0, 4)) {
      if (!chunk.trim()) continue;
      try {
        await this.link.rpc("say", { message: chunk.trim() }, 10000);
      } catch {
        return; // game not connected; the message is still in the log
      }
    }
  }

  // ---------- tasks ----------

  #idleTick() {
    // After tasks that changed nothing in the world (blocked, waiting on the human), slow down instead of
    // paying to find out again every 20 seconds: 20s, 40s, ... up to 15 minutes.
    // Straight on to the next thing after a task that got something done; back off only when tasks keep changing nothing.
    const gap = this.idleStreak === 0 ? 5000 : Math.min(600000, 20000 * 2 ** Math.min(this.idleStreak - 1, 5));
    if (this.working || this.tasks.length > 0 || !this.link.connected || Date.now() - this.lastAuto < gap) return;
    this.lastAuto = Date.now();
    this.link
      .rpc("ping", {}, 5000)
      .then(async (reply) => {
        if (this.working || this.tasks.length > 0) return;
        const humans = reply.players?.length ?? 0;
        const alone = humans === 0;
        const mayPlay = this.config.get("autonomous") && !this.budget.blocked() && (!alone || this.playAlone || this.config.get("playAlone"));
        if (!mayPlay) {
          // Not going to act on its own. With a human online it would otherwise stand in the open all
          // night, so plain code puts it in its shelter at dusk and lets it out in the morning.
          // (With nobody online the game takes its player out of the world instead.)
          this.world = { coins: reply.coins, missions: reply.missions };
          if (alone || !reply.island?.shelter) return;
          if (reply.night && !this.shelteredForNight) {
            this.shelteredForNight = true;
            const r = await this.link.rpc("take_shelter", {}, 120000);
            this.log(r.ok ? "result" : "fail", String(r.text ?? "").split("\n")[0]);
          } else if (!reply.night && this.shelteredForNight) {
            this.shelteredForNight = false;
            const r = await this.link.rpc("leave_shelter", {}, 60000);
            this.log(r.ok ? "result" : "fail", String(r.text ?? "").split("\n")[0]);
          }
          return;
        }
        this.shelteredForNight = false;
        this.world = { coins: reply.coins, missions: reply.missions };
        // With nobody online, keep to an even pace through the day instead of spending the whole limit in a burst.
        const ahead = alone ? this.budget.minutesAheadOfPace() : 0;
        if (ahead > 0) {
          if (!this.pacing) this.log("info", `Pacing: today's spending is ahead of an even pace, so playing alone pauses for about ${ahead} minutes. (It carries on at once if someone joins or asks for something.)`);
          this.pacing = true;
          return;
        }
        this.pacing = false;
        const stalled = this.#stalled();
        const base = autonomousInstruction({ alone, night: Boolean(reply.night), shelter: Boolean(reply.island?.shelter), solo: Boolean(this.config.get("solo")) });
        let instruction = base;
        if (stalled) {
          // Jobs the game says can be worked on now; the one named last time goes to the back, so a job that
          // turned out to be impossible is not named again and again.
          const jobs = [...(reply.jobs ?? (reply.nextJob ? [reply.nextJob] : []))];
          const last = this.memory.lastStallJob;
          jobs.sort((a, b) => Number(a.title === last) - Number(b.title === last));
          this.memory.lastStallJob = jobs[0]?.title ?? "";
          this.log("info", `Stall check: nothing measurable changed in the last ${stalled} sessions. Cautious lessons are set aside; jobs named: ${jobs.slice(0, 3).map((j) => j.title).join(", ") || "none"}.`);
          instruction = stallInstruction({ sessions: stalled, jobs: jobs.slice(0, 3), base });
        }
        this.tasks.push({ instruction, sender: "", stalled: Boolean(stalled) });
        this.#pump();
      })
      .catch(() => {});
  }

  async #pump() {
    if (this.working) return;
    this.working = true;
    while (this.tasks.length > 0) {
      const task = this.tasks.shift();
      this.current = { ...task, inbox: [], stop: false, changed: 0 };
      this.failedCalls.clear();
      const before = await this.#progress();
      let outcome;
      try {
        outcome = await this.#runTask(this.current);
      } catch (error) {
        outcome = `Stopped: ${error.message}`;
        this.log("error", outcome);
        await this.say(error.playerMessage ?? `I had to stop: ${error.message}`);
      }
      // What the game measured, next to what the model said: coins earned, missions, and counted work.
      const after = await this.#progress();
      const gain = before !== null && after !== null ? after - before : null;
      const measured = gain === null ? "" : gain > 0 ? ` [measured by the game: progress +${gain}]` : " [measured by the game: NOTHING that counts changed]";
      if (!task.sender && !task.label && gain !== null) {
        this.memory.gains = [...(this.memory.gains ?? []), gain].slice(-6);
        this.log("info", `Session result measured by the game: progress ${gain > 0 ? "+" + gain : "unchanged"}.`);
      }
      this.memory.recent.push({ instruction: task.sender ? task.instruction : `(${task.label ?? "playing on my own"})`, outcome: String(outcome).slice(0, 300) + measured });
      this.memory.recent = this.memory.recent.slice(-6);
      this.#saveMemory();
      // Back off after sessions the game measured as achieving nothing, however busy they were.
      if (task.sender) this.idleStreak = 0;
      else this.idleStreak = (gain === null ? this.current.changed > 0 : gain > 0) ? 0 : this.idleStreak + 1;
      this.current = null;
    }
    this.working = false;
    this.lastAuto = Date.now();
  }

  /** The game's own progress number (coins earned, missions, counted work), or null if it cannot be read. */
  async #progress() {
    try {
      const reply = await this.link.rpc("ping", {}, 8000);
      return typeof reply.progress === "number" ? reply.progress : null;
    } catch {
      return null;
    }
  }

  /** How many of its own sessions in a row achieved nothing measurable (0 if fewer than three). */
  #stalled() {
    const gains = this.memory.gains ?? [];
    let run = 0;
    for (let i = gains.length - 1; i >= 0 && gains[i] <= 0; i--) run++;
    return run >= 3 ? run : 0;
  }

  #saveMemory() {
    try {
      fs.writeFileSync(this.memoryFile, JSON.stringify(this.memory, null, 2));
    } catch {
      // memory stays in RAM
    }
  }

  async #runTask(task) {
    this.log("task", task.sender ? `${task.sender}: ${task.instruction}` : task.label ?? "Playing on my own");
    const blocked = this.budget.blocked();
    if (blocked) throw Object.assign(new Error(blocked), { playerMessage: `I can't think right now: ${blocked}. Raise the limit on my web page, or try tomorrow. (!status and !stop still work.)` });

    const account = this.config.activeAccount();
    if (account.needsKey && !account.apiKey) throw Object.assign(new Error("no API key saved"), { playerMessage: "I have no AI key yet. Open my web page and add one." });
    let provider;
    try {
      provider = this.makeProvider(account);
    } catch (error) {
      throw Object.assign(error, { playerMessage: `My AI model is not set up: ${error.message}` });
    }

    const expired = expireLessons(this.memory.lessons);
    if (expired.length) {
      this.log("info", `Cautious lessons that were never confirmed have expired: ${expired.map((l) => `"${l.text.slice(0, 70)}"`).join("; ")}`);
      this.#saveMemory();
    }
    const system = systemPrompt({ botName: this.config.get("botName"), solo: Boolean(this.config.get("solo")) });
    const observation = (await this.link.rpc("observe", {}, 20000)).text;
    let input = { text: taskMessage({ instruction: task.instruction, sender: task.sender, notes: this.memory.notes, recent: this.memory.recent, lessons: lessonLines(this.memory.lessons, { withoutAvoid: Boolean(task.stalled) }), failures: this.memory.failures, projects: this.memory.projects, self: this.memory.self, journal: this.journal.latest(8), home: this.memory.home, observation }) };
    const maxSteps = Math.max(3, this.config.get("maxStepsPerTask"));

    for (let step = 1; step <= maxSteps; step++) {
      if (task.stop) return "Stopped by the player.";
      if (!this.link.connected) throw new Error("the Minecraft server is not connected");
      const limit = this.budget.blocked();
      if (limit) throw Object.assign(new Error(limit), { playerMessage: `I have to pause: ${limit}.` });
      if (task.inbox.length > 0) input.text = [input.text, ...task.inbox.splice(0)].filter(Boolean).join("\n");
      if (step === maxSteps) input.text = [input.text, "This is your last step for this task. Do not call tools; report where things stand."].filter(Boolean).join("\n");

      const result = await this.#callModel(provider, { system, tools: TOOLS, input }, task);
      if (task.stop) return "Stopped by the player.";
      if (result.toolCalls.length === 0 || step === maxSteps) {
        const answer = result.text || "Done.";
        await this.say(answer);
        return answer;
      }
      if (result.text) this.log("ai", result.text);
      const toolResults = [];
      for (const call of result.toolCalls) {
        toolResults.push(task.stop ? { id: call.id, content: "Not done: the player said stop.", isError: true } : await this.#runTool(call));
      }
      input = { toolResults };
    }
    return "Step limit reached.";
  }

  /** One model call, with retries when the model is temporarily unavailable. */
  async #callModel(provider, request, task) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const result = await provider.step(request);
        this.budget.record(result.model ?? "", result.usage);
        return result;
      } catch (error) {
        lastError = error;
        this.log("error", error.message);
        if (error.fatal || error.resetConversation || task.stop) break;
        await sleep(error.waitMs ?? 4000 * attempt);
      }
    }
    throw Object.assign(new Error(lastError.message), {
      playerMessage: `I can't reach my AI model right now (${lastError.message.slice(0, 120)}). I'll stand by; ask me again in a bit. !status and !stop still work.`,
    });
  }

  async #runTool(call) {
    const args = call.input && typeof call.input === "object" ? { ...call.input } : {};
    const shown = JSON.stringify(args);
    this.log("action", `${call.name} ${shown.length > 160 ? shown.slice(0, 160) + "…" : shown}`);
    if (args.__invalid) return { id: call.id, content: "The tool arguments were not valid JSON. Try again.", isError: true };
    if (!TOOLS.some((t) => t.name === call.name)) return { id: call.id, content: `There is no tool named "${call.name}".`, isError: true };
    delete args.approved; // never taken from the model directly
    const confirmed = args.confirm === true; // solo play: its own second, deliberate yes
    delete args.confirm;

    if (call.name === "set_notes") {
      this.memory.notes = String(args.notes ?? "").slice(0, 6000);
      this.#saveMemory();
      return { id: call.id, content: "Notes saved." };
    }
    if (call.name === "read_manual") {
      const page = readManual(args.topic);
      return { id: call.id, content: page.text, isError: !page.ok };
    }
    if (call.name === "journal") {
      const added = this.journal.add(args.entry);
      if (added) this.log("info", `Journal: ${String(args.entry).slice(0, 200)}`);
      return { id: call.id, content: added ? `Written in the journal (${this.journal.entries.length} entries).` : "Nothing written (empty, or the same as the last entry).", isError: !added };
    }
    if (call.name === "recall") {
      const found = this.journal.search(args.query);
      return { id: call.id, content: found.length ? found.join("\n") : "Nothing in the journal matches that." };
    }
    if (call.name === "remember_about_myself") {
      const fact = String(args.fact ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
      if (!fact) return { id: call.id, content: "remember_about_myself needs a fact.", isError: true };
      if (!this.memory.self.includes(fact)) this.memory.self.push(fact);
      this.memory.self = this.memory.self.slice(-15);
      this.#saveMemory();
      this.log("info", `About itself: ${fact}`);
      return { id: call.id, content: "Remembered." };
    }
    if (call.name === "project") return { id: call.id, ...this.#project(args) };
    if (call.name === "lesson" || call.name === "add_lesson") {
      const action = call.name === "add_lesson" ? "add" : String(args.action ?? "add");
      const text = String(args.text ?? args.lesson ?? "");
      const result = action === "add" ? addLesson(this.memory.lessons, text) : action === "replace" ? replaceLesson(this.memory.lessons, args.id, text) : action === "upvote" ? upvoteLesson(this.memory.lessons, args.id) : action === "drop" ? dropLesson(this.memory.lessons, args.id) : { ok: false, text: 'action must be "add", "replace", "upvote" or "drop".' };
      if (result.ok) {
        this.#saveMemory();
        this.log("info", `Lessons: ${result.text.slice(0, 200)}`);
      }
      return { id: call.id, content: result.text, isError: !result.ok };
    }
    if (call.name === "say") {
      await this.say(String(args.message ?? ""));
      return { id: call.id, content: "Said in chat." };
    }

    // The same call, on the same state, that failed a moment ago will fail again: say so instead of trying.
    const signature = `${call.name} ${JSON.stringify(args)}`;
    const earlier = REPEATABLE.has(call.name) ? undefined : this.failedCalls.get(signature);
    if (earlier && earlier.status === this.lastStatus) {
      this.log("fail", `Refused a repeat of ${call.name}: nothing has changed since it failed.`);
      return { id: call.id, content: `REFUSED: this exact call failed a moment ago and nothing has changed since (same position, same inventory). It failed with: ${earlier.why}\nDo something different: change the position, get the missing item, or pick another job.`, isError: true };
    }
    try {
      let reply = await this.link.rpc(call.name, args);
      if (reply.needsApproval && this.config.get("solo")) {
        // A solo player decides for itself, but never by accident: the first try only explains the risk.
        if (!confirmed) {
          this.log("info", `Risky action held for a second look: ${reply.needsApproval}`);
          return { id: call.id, content: `RISKY, not done: you are about to ${reply.needsApproval}. You play solo, so this is your call and nobody will catch a mistake. If you have checked the state and it is worth it, send the same call again with confirm: true. Otherwise do it another way.`, isError: true };
        }
        this.log("info", `Solo decision, going ahead: ${reply.needsApproval}`);
        reply = await this.link.rpc(call.name, { ...args, approved: true });
      } else if (reply.needsApproval) {
        const approved = await this.#askPermission(reply.needsApproval);
        if (approved === null) return { id: call.id, content: `Not done: this needs the human's permission (${reply.needsApproval}) and nobody answered. Do something else, or ask them again later.`, isError: true };
        if (!approved) return { id: call.id, content: `Not done: the human said NO to this (${reply.needsApproval}). Do not try it again unless they ask.`, isError: true };
        reply = await this.link.rpc(call.name, { ...args, approved: true });
      }
      const text = String(reply.text ?? "");
      this.log(reply.ok ? "result" : "fail", text.length > 500 ? text.slice(0, 500) + "…" : text);
      const status = text.split("\n").reverse().find((l) => l.startsWith("You are at ")) ?? "";
      if (status) this.lastStatus = status;
      if (reply.ok) this.failedCalls.delete(signature);
      else if (reply.kind !== "interrupted") this.failedCalls.set(signature, { status: this.lastStatus, why: text.split("\n").find((l) => l.startsWith("FAILED")) ?? text.split("\n")[0] });
      if (!reply.ok) this.#noteFailure(call.name, args, text);
      else if (this.current && !READ_ONLY.has(call.name)) this.current.changed++;
      return { id: call.id, content: text || (reply.ok ? "Done." : "Failed."), isError: !reply.ok };
    } catch (error) {
      this.log("fail", error.message);
      return { id: call.id, content: `The game did not respond: ${error.message}`, isError: true };
    }
  }

  #project(args) {
    const name = String(args.name ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!name) return { content: "A project needs a name.", isError: true };
    const stages = Array.isArray(args.stages) ? args.stages.slice(0, 10).map((s) => ({ goal: String(s?.goal ?? "").slice(0, 160), progress: String(s?.progress ?? "not started").slice(0, 60) })).filter((s) => s.goal) : undefined;
    const existing = this.memory.projects.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (args.action === "start") {
      if (existing) return { content: `"${name}" already exists. Use action "update".`, isError: true };
      if (this.memory.projects.length >= 4) return { content: "You already have 4 open projects. Finish or drop one first.", isError: true };
      if (!stages?.length) return { content: "Give the project at least one stage.", isError: true };
      this.memory.projects.push({ name, why: String(args.why ?? "").slice(0, 240), stages, started: new Date().toLocaleDateString("en-CA") });
      this.journal.add(`I started a project: ${name}.${args.why ? " " + String(args.why).slice(0, 160) : ""}`);
      this.log("info", `Project started: ${name}`);
    } else if (!existing) {
      return { content: `No open project named "${name}". Open projects: ${this.memory.projects.map((p) => p.name).join(", ") || "none"}.`, isError: true };
    } else if (args.action === "update") {
      if (stages?.length) existing.stages = stages;
      if (typeof args.why === "string" && args.why) existing.why = args.why.slice(0, 240);
    } else if (args.action === "finish" || args.action === "drop") {
      this.memory.projects = this.memory.projects.filter((p) => p !== existing);
      this.journal.add(args.action === "finish" ? `I finished the project ${name}.` : `I dropped the project ${name}.`);
      this.log("info", `Project ${args.action === "finish" ? "finished" : "dropped"}: ${name}`);
    } else {
      return { content: 'action must be "start", "update", "finish" or "drop".', isError: true };
    }
    this.#saveMemory();
    return { content: `Saved. Open projects: ${this.memory.projects.map((p) => p.name).join(", ") || "none"}.` };
  }

  /** Remember what recently went wrong, so the next task does not walk into the same wall. */
  #noteFailure(name, args, text) {
    if (/^FAILED \(interrupted\)|Stopped by the player/.test(String(text))) return; // an interruption teaches nothing
    const what = `${name} ${JSON.stringify(args).slice(0, 100)}`;
    const entry = { what, why: (String(text).split("\n").find((l) => l.startsWith("FAILED")) ?? String(text).split("\n")[0]).slice(0, 200) };
    this.memory.failures = this.memory.failures.filter((f) => f.what !== what);
    this.memory.failures.push(entry);
    this.memory.failures = this.memory.failures.slice(-8);
    this.#saveMemory();
  }

  /** Ask the human to allow a risky action. Resolves true, false, or null (no answer). */
  async #askPermission(what) {
    const question = `I want to ${what}. OK? Answer yes or no.`;
    this.log("ask", question);
    await this.say(question);
    const seconds = Math.max(10, this.config.get("approvalTimeoutSec"));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.approval?.resolve === finish) this.approval = null;
        this.log("info", "Nobody answered the permission request.");
        resolve(null);
      }, seconds * 1000);
      const finish = (yes) => {
        clearTimeout(timer);
        resolve(yes);
      };
      this.approval = { question, resolve: finish };
    });
  }

  view() {
    return {
      working: this.working,
      task: this.current ? (this.current.sender ? this.current.instruction : "Playing on its own") : "",
      approval: this.approval?.question ?? "",
      notes: this.memory.notes,
      recent: this.memory.recent,
      lessons: this.memory.lessons.map((l) => l.text),
      projects: this.memory.projects,
      self: this.memory.self,
      journal: this.journal.latest(12),
      coins: this.world?.coins ?? null,
      missions: this.world?.missions ?? "",
    };
  }

  clearMemory() {
    this.memory = emptyMemory();
    this.journal.clear();
    this.#saveMemory();
  }
}

/** Calls whose result depends on time or on things that move, so a repeat is not pointless. */
const REPEATABLE = new Set(["observe", "attack", "wait", "wait_for_day", "sleep_in_bed", "farm", "spawner", "market", "missions", "auction", "buy", "sell", "harvest_generator", "take_shelter", "leave_shelter", "come_to_player", "give_to_player", "chop_tree", "kit", "bank", "light_area"]);

/** Actions that only look; a task made of these alone changed nothing. */
const READ_ONLY = new Set(["observe", "look_in_chest", "wait", "wait_for_day", "move_to", "come_to_player", "go_to", "missions", "market", "auction"]);


// `home` is written by the server owner (a settled description of where the AI lives); the AI's own tools do not change it.
const emptyMemory = () => ({ notes: "", home: "", recent: [], lessons: [], failures: [], projects: [], self: [], players: {}, gains: [] });

/** "3 days ago" from an ISO time. */
function ago(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 2) return "a moment ago";
  if (minutes < 90) return `${minutes} minutes ago`;
  if (minutes < 36 * 60) return `${Math.round(minutes / 60)} hours ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

function defaultProvider(account) {
  return account.kind === "anthropic" ? new AnthropicProvider(account) : new OpenAICompatibleProvider(account);
}
