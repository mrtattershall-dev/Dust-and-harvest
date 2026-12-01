// The AI's adventure journal: a dated, append-only record of things worth
// remembering (firsts, mishaps, finished projects, jokes). Only the last few
// entries go to the model with each task; the rest is searchable with recall.
import fs from "node:fs";
import path from "node:path";

export class Journal {
  constructor(dataDir) {
    this.file = path.join(dataDir, "journal.jsonl");
    this.entries = [];
    try {
      for (const line of fs.readFileSync(this.file, "utf8").split("\n")) {
        if (line.trim()) this.entries.push(JSON.parse(line));
      }
    } catch {
      // no journal yet
    }
  }

  add(text, who = "me") {
    const clean = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 400);
    if (!clean) return false;
    // The same thing written twice in a row is noise.
    if (this.entries.at(-1)?.text === clean) return false;
    const entry = { t: new Date().toISOString(), day: new Date().toLocaleDateString("en-CA"), who, text: clean };
    this.entries.push(entry);
    try {
      fs.appendFileSync(this.file, JSON.stringify(entry) + "\n");
    } catch {
      // stays in memory
    }
    return true;
  }

  static line(entry) {
    return `${entry.day ?? entry.t.slice(0, 10)}: ${entry.text}`;
  }

  latest(n = 8) {
    return this.entries.slice(-n).map(Journal.line);
  }

  /** Entries that mention the most words of the query, newest first among equals. */
  search(query, n = 8) {
    const words = String(query ?? "").toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
    if (words.length === 0) return this.latest(n);
    return this.entries
      .map((entry, i) => ({ entry, i, score: words.filter((w) => entry.text.toLowerCase().includes(w)).length }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || b.i - a.i)
      .slice(0, n)
      .map((r) => Journal.line(r.entry));
  }

  clear() {
    this.entries = [];
    try {
      fs.rmSync(this.file, { force: true });
    } catch {
      // ignore
    }
  }
}
