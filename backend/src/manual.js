// The Skyblock manual the AI can consult (backend/manual.md), split into topics.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "manual.md");

function load() {
  const topics = new Map();
  let text = "";
  try {
    text = fs.readFileSync(FILE, "utf8");
  } catch {
    return topics;
  }
  for (const part of text.split(/^## /m).slice(1)) {
    const [heading, ...body] = part.split("\n");
    const match = /^([a-z_]+):\s*(.+)$/.exec(heading.trim());
    if (match) topics.set(match[1], { title: match[2], text: body.join("\n").trim() });
  }
  return topics;
}

const TOPICS = load();

export const manualTopics = () => [...TOPICS].map(([name, t]) => `${name} (${t.title})`).join(", ");

/** The text of one topic, or the list of topics when the name is unknown. */
export function readManual(name) {
  const key = String(name ?? "").trim().toLowerCase();
  const topic = TOPICS.get(key) ?? [...TOPICS].find(([k, t]) => key && (k.startsWith(key) || t.title.toLowerCase().includes(key)))?.[1];
  if (!topic) return { ok: false, text: `No manual topic "${key}". Topics: ${manualTopics()}.` };
  return { ok: true, text: `${topic.title}\n${topic.text}` };
}
