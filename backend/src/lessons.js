// The AI's lessons: short advice it leaves for its future self. Kept as a
// small list with rules, because an unmanaged list fills up with
// near-duplicates and with fears that are never tested again:
//   - a new lesson that says the same as an old one is refused (improve or
//     upvote the old one instead);
//   - each lesson carries votes; an upvote says "this held true again";
//   - a lesson that only says what NOT to do expires after a day and a half
//     unless it was confirmed, because obeying it means it is never checked;
//   - a lesson may not tell the player to stop playing or wait to be rescued.
const MAX = 12;
const AVOID_HOURS = 36;
const KEEP_VOTES = 3;

const AVOID = /\b(do not|don't|dont|never|avoid|stay (out|off|away|sealed|inside)|leave .{0,30} alone|not worth)\b/i;
const GIVING_UP = /wait for (a |the )?human|until a human|end the session|stop(ped)? for the (day|night|session)|call(ed)? it for the (day|night)|do not move|save notes and (end|stop)|stop playing/i;
const STOP = new Set(["the", "and", "with", "that", "this", "from", "have", "will", "your", "you", "for", "not", "are", "was", "but", "into", "when", "then", "them", "they", "near", "does", "only", "before", "after", "keep", "still"]);

const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
const words = (text) => new Set(clean(text).toLowerCase().replace(/[^a-z0-9_ ]/g, " ").split(" ").filter((w) => w.length > 2 && !STOP.has(w)));

/** How alike two lessons are, 0 to 1 (shared words over all words). */
export function similarity(a, b) {
  const x = words(a);
  const y = words(b);
  if (x.size === 0 || y.size === 0) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared / (x.size + y.size - shared);
}

const kindOf = (text) => (AVOID.test(text) ? "avoid" : "how");

/** Bring a stored list (older versions kept plain strings) into the current shape. */
export function normaliseLessons(list) {
  const out = [];
  let id = 1;
  for (const entry of Array.isArray(list) ? list : []) {
    const text = clean(typeof entry === "string" ? entry : entry?.text);
    if (!text) continue;
    out.push({ id: Number(entry?.id) || id, text, kind: kindOf(text), votes: Math.min(Number(entry?.votes) || 1, 9), at: Number(entry?.at) || Date.now(), ...(entry?.voted ? { voted: Number(entry.voted) } : {}) });
    id = Math.max(id, out[out.length - 1].id) + 1;
  }
  return out;
}

const nextId = (list) => list.reduce((m, l) => Math.max(m, l.id), 0) + 1;
const find = (list, id) => list.find((l) => l.id === Number(String(id ?? "").replace("#", "")));

function check(list, text, except) {
  if (!text) return "A lesson needs text.";
  if (GIVING_UP.test(text)) return "Not saved: a lesson may not tell you to stop playing, end the session or wait for a human. Nobody is coming. Write what to DO differently next time instead (what to carry, what to buy, where to stand).";
  const twin = list.filter((l) => l !== except).map((l) => ({ l, s: similarity(l.text, text) })).sort((a, b) => b.s - a.s)[0];
  if (twin && twin.s >= 0.45) return `Not saved: this says nearly the same as lesson #${twin.l.id} ("${twin.l.text}"). If it held true again, upvote #${twin.l.id}; if you can say it better, replace #${twin.l.id}.`;
  return "";
}

export function addLesson(list, raw) {
  const text = clean(raw);
  const problem = check(list, text);
  if (problem) return { ok: false, text: problem };
  if (list.length >= MAX) {
    const weakest = [...list].sort((a, b) => a.votes - b.votes || a.at - b.at)[0];
    return { ok: false, text: `Not saved: you already keep ${MAX} lessons. Replace or drop one first; the weakest is #${weakest.id} ("${weakest.text}").` };
  }
  const lesson = { id: nextId(list), text, kind: kindOf(text), votes: 1, at: Date.now() };
  list.push(lesson);
  return { ok: true, text: `Lesson #${lesson.id} saved (${list.length} of ${MAX}).${lesson.kind === "avoid" ? ` It only says what to avoid, so it expires in ${AVOID_HOURS} hours unless you upvote it after it proves right again. A lesson that says what to do instead lasts.` : ""}` };
}

export function replaceLesson(list, id, raw) {
  const lesson = find(list, id);
  if (!lesson) return { ok: false, text: `There is no lesson ${id}. Lessons: ${list.map((l) => "#" + l.id).join(", ") || "none"}.` };
  const text = clean(raw);
  const problem = check(list, text, lesson);
  if (problem) return { ok: false, text: problem };
  lesson.text = text;
  lesson.kind = kindOf(text);
  lesson.at = Date.now();
  return { ok: true, text: `Lesson #${lesson.id} replaced.` };
}

const VOTE_HOURS = 12;

export function upvoteLesson(list, id, now = Date.now()) {
  const lesson = find(list, id);
  if (!lesson) return { ok: false, text: `There is no lesson ${id}.` };
  // A vote means "this proved right again", not "I still agree": one per lesson per half day.
  if (lesson.voted && now - lesson.voted < VOTE_HOURS * 3600000) return { ok: false, text: `Lesson #${lesson.id} was already upvoted in the last ${VOTE_HOURS} hours (${lesson.votes} votes). A vote is for when it proves right again in a new situation, not every session.` };
  lesson.votes += 1;
  lesson.voted = now;
  lesson.at = now;
  return { ok: true, text: `Lesson #${lesson.id} now has ${lesson.votes} votes.` };
}

export function dropLesson(list, id) {
  const lesson = find(list, id);
  if (!lesson) return { ok: false, text: `There is no lesson ${id}.` };
  list.splice(list.indexOf(lesson), 1);
  return { ok: true, text: `Lesson #${lesson.id} dropped.` };
}

/** Remove avoid-only lessons that were never confirmed. Returns the ones removed. */
export function expireLessons(list, now = Date.now()) {
  const gone = list.filter((l) => l.kind === "avoid" && l.votes < KEEP_VOTES && now - l.at > AVOID_HOURS * 3600000);
  for (const l of gone) list.splice(list.indexOf(l), 1);
  return gone;
}

/** Lines for the task message. `withoutAvoid` leaves the cautious ones out (used when the game says the player has stalled). */
export function lessonLines(list, { withoutAvoid = false } = {}) {
  return list.filter((l) => !(withoutAvoid && l.kind === "avoid")).map((l) => `#${l.id} [${l.votes} vote${l.votes === 1 ? "" : "s"}] ${l.text}`);
}
