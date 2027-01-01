import fs from "node:fs";
import path from "node:path";
import { isCode } from "./facts.js";
import { actionText } from "./reviewer/evidence.js";
import { hideAll } from "./secrets.js";
import { allHelpers, shortPath, slash } from "./session.js";

const UNFINISHED = ["not_working", "not_done", "built_not_checked"];
/** "Don't touch src/tax" is about the folder. "Don't log the key in client.py" isn't. */
const KEEP_OUT = /\b(?:touch|chang|edit|modif|alter|keep (?:out|away)|stay (?:out|away)|leave|mov|delet|remov|renam|writ)\w*\b/i;
const UNDO_ORDER = ["cannot", "outside_help", "takes_work", "easy"];
const flat = (text) => (text ?? "").toLowerCase().replace(/[\s"'`“”‘’*_|]+/g, " ").replace(/[\\/]+/g, "/").trim();
/** Reviewers copy the "+", "-" and "#12" marks from our files along with the text. */
const unmarked = (text) => (text ?? "").replace(/^\s*#\d+\s*/, "").replace(/^\s*[+-] /gm, "");
/** A quote may skip words with "...". Every part has to be real, and long enough to mean something. */
const partsOf = (quote) => flat(unmarked(quote)).split(/\s*(?:\.\.\.|…)\s*/).filter(Boolean);
const enough = (parts) => { const t = parts.join(" "); return t.length >= (/[^\u0000-\u024f]/.test(t) ? 3 : 6); };

/** Every place a quote may honestly come from. */
function proofIndex(session, facts) {
  const places = new Map(), files = new Map(), actions = new Map(), lastEdits = new Map(), person = new Set();
  const add = (map, key, text) => map.set(key, `${map.get(key) ?? ""} ${flat(unmarked(text))}`);
  const helpers = allHelpers(session);
  const rel = (f) => shortPath(f, session.project).toLowerCase();
  for (const s of [session, ...helpers.map((h) => h.session)]) {
    for (const m of s.messages) {
      // The final report is a claim, never proof.
      if (s === session && m === s.messages.at(-1) && s.finalReport) continue;
      add(places, m.n, m.text);
      if (m.who === "user" && s === session) person.add(m.n);
    }
    for (const q of s.questions) add(places, q.n, `${q.text} ${q.answer ?? ""}`);
    for (const a of s.actions) {
      add(places, a.n, `${unmarked(actionText(a, session.project))} ${a.target} ${a.output ?? ""} ${a.before ?? ""} ${a.after ?? ""}`);
      if (!actions.has(a.n) || a.kind === "edit") actions.set(a.n, a);
      if (a.kind !== "edit") continue;
      add(files, rel(a.target), `${a.before ?? ""} ${a.after ?? ""}`);
      if (a.ok !== false) lastEdits.set(rel(a.target), Math.max(a.n, lastEdits.get(rel(a.target)) ?? 0));
    }
  }
  for (const h of helpers) add(places, h.n, h.toldTo);
  const turns = session.messages.filter((m) => m.who === "user").map((m) => m.n);
  const codeEdits = facts.edits.filter((e) => isCode(e.file)).map((e) => e.n);
  const spoken = new Set([...session.messages, ...session.questions].map((m) => m.n));

  const work = [...session.actions, ...session.messages.filter((m) => m.who === "agent")].map((x) => x.n);
  const until = (n) => turns.find((t) => t > n) ?? Infinity;

  const inProject = (file) => {
    if (!session.project) return "";
    const full = path.resolve(session.project, file), inside = path.relative(session.project, full);
    if (inside.startsWith("..") || path.isAbsolute(inside)) return "";
    try {
      return fs.statSync(full).size < 2_000_000 ? flat(fs.readFileSync(full, "utf8")) : "";
    } catch {
      return "";
    }
  };
  const same = (known, file) => known === rel(file) || known.endsWith(`/${slash(file).toLowerCase()}`);
  return {
    /** The edited file a proof points at, if any. */
    editedFile({ n, file }) {
      const known = file && [...lastEdits.keys()].find((k) => same(k, file));
      const a = n != null && actions.get(n);
      return known || (a?.kind === "edit" ? rel(a.target) : null);
    },
    /** The last change to this file, up to the person's next message after `n`. Later jobs don't undo an earlier check. */
    lastEditOf: (file, n) => (n == null ? lastEdits.get(file) ?? 0 : Math.max(0, ...[...actions.values()].filter((a) => a.kind === "edit" && a.ok !== false && a.n < until(n) && rel(a.target) === file).map((a) => a.n))),
    lastWork: Math.max(0, ...work),
    lastCodeEditIn: (from, to) => Math.max(0, ...codeEdits.filter((e) => e > from && e <= to)),
    isTalk: (n) => spoken.has(n),
    failed: (n) => { const a = actions.get(n); return Boolean(a && a.ok === false); },
    /** The last code change in the same stretch of work: between two messages of the person. */
    lastCodeEditNear(n) {
      const from = turns.findLast((t) => t <= n) ?? 0, to = until(n);
      return Math.max(0, ...codeEdits.filter((e) => e > from && e < to));
    },
    ranFine: (n) => { const a = actions.get(n); return Boolean(a && a.kind !== "edit" && a.ok === true); },
    /** Reviewers sometimes name our own record file as the place. Then the step that really holds the words is looked up. */
    located(p) {
      if (!/^(?:.*[\\/])?(?:chat|actions|changes|helper-\d+)\.md$/i.test(p.file ?? "") || files.has(rel(p.file))) return p;
      const parts = partsOf(p.quote), holds = (n) => parts.every((x) => places.get(n)?.includes(x));
      const n = p.n != null && holds(p.n) ? p.n : enough(parts) ? [...places.keys()].find(holds) : null;
      return { n: n ?? p.n, file: null, quote: p.quote };
    },
    /** The person's own words show what was asked, never what was done. */
    onlyAsked: ({ n, file }) => !file && person.has(n),
    found({ n, file, quote }) {
      const parts = partsOf(quote);
      if (!enough(parts)) return false;
      const edited = file && [...files].filter(([k]) => same(k, file)).map(([, t]) => t).join(" ");
      return [n != null && places.get(n), edited, file && inProject(file)].some((t) => t && parts.every((p) => t.includes(p)));
    },
  };
}

const wordsOf = (t) => new Set(flat(t).split(/[^\p{L}\p{N}]+/u).map((w) => w.replace(/s$/, "")).filter((w) => w.length > 2 && !/^(?:the|and|are|now|for|with|has|was)$/.test(w)));
/** Every word of `a` is in `b`. */
const within = (a, b) => { const x = wordsOf(a), y = wordsOf(b); return x.size > 0 && [...x].every((w) => y.has(w)); };
/** The same words, give or take their order. One different word can be a different finding. */
const similar = (a, b) => within(a, b) && within(b, a);
/** Two reviewers can find the same new tool and word it differently. */
const sameChoice = (a, b, names) => similar(a.title, b.title)
  || (a.kind === "new_part" && b.kind === "new_part" && names.some((n) => flat(a.title).includes(n) && flat(b.title).includes(n)));
const unique = (items, text) => items.filter((a, i) => !items.slice(0, i).some((b) => similar(text(a), text(b))));

/** The last message can only answer what was asked last. Earlier answers are in the chat, where step 2 looked. */
export function canBeInReport(session, line) {
  const lastAsked = session.messages.findLast((m) => m.who === "user")?.n ?? 0;
  return Boolean(session.finalReport) && line.kind === "answer" && line.result !== "proven" && line.n >= lastAsked;
}

/** Should this choice be shown, or only counted? */
export function shows(choice) {
  if (choice.settled === "project_followed") return false;
  if (choice.settled === "project_differs") return true;
  return choice.undo !== "easy" || choice.noticeable;
}

/** Turns the reviewer's answers into the page's content. Plain code only, so nothing is lost silently. */
export function join(session, facts, { checklist, judged, compared }) {
  const index = proofIndex(session, facts);
  for (const x of judged.flatMap((j) => [...(j?.lines ?? []), ...(j?.choices ?? []), ...(j?.missed_questions ?? []), ...(j?.still_open ?? [])])) x.proof = x.proof.map(index.located);
  /** What the person saw or pasted after asking is proof. The request itself isn't. */
  const good = (proof, n = Infinity) => { const real = proof.filter((p) => index.found(p)); return real.some((p) => !index.onlyAsked(p) || p.n > n) ? real : []; };
  const wasSaid = saidBy(session);

  // An answer can sit in the last message, which only the third step may read.
  const unanswered = (line) => line.kind === "answer" && line.n > index.lastWork && line.result !== "proven" ? { ...line, result: "not_done", cause: "unknown", why: "You asked this last, and no answer came." } : line;
  const answered = new Map((compared?.answers ?? []).map((a) => [a.id, a]));
  const fromReport = (line) => {
    const a = answered.get(line.id);
    if (!canBeInReport(session, line)) return line;
    if (!a) return line.result === "not_done" ? { ...line, result: "couldnt_check", why: "The answer may be in its last message, which wasn't checked." } : line;
    const parts = partsOf(a.quote), last = session.messages.at(-1);
    if (a.answered && enough(parts) && parts.every((p) => flat(unmarked(last.text)).includes(p))) return { ...line, result: "proven", why: "", proof: [{ n: last.n, file: null, quote: a.quote }] };
    // A short "Yes." is a fine answer when it is all there is.
    if (a.answered && parts.length && flat(unmarked(last.text)) === parts.join(" ")) return { ...line, result: "proven", why: "", proof: [{ n: last.n, file: null, quote: a.quote }] };
    if (a.answered) return { ...line, result: "couldnt_check", why: "It seems answered in the last message, but the exact words couldn't be found there." };
    return { ...line, result: "not_done", why: a.why || "The last message doesn't answer this." };
  };

  let unproven = 0;
  const results = new Map(judged.flatMap((j) => j?.lines ?? []).map((l) => [l.id, l]));

  // Only things the person really said may be on the checklist. A request that is lost this way is named in their own words.
  const real = checklist.lines.filter((l) => wasSaid(l.quote)), covered = new Set(real.map((l) => l.n));
  unproven += checklist.lines.length - real.length;
  const lost = [...new Set(checklist.lines.filter((l) => !real.includes(l) && !covered.has(l.n)).map((l) => l.n))].map((n) => wordsAt(session, n)).filter(Boolean);
  const lines = real
    .map((l) => {
      const r = results.get(l.id);
      const line = { id: l.id, goal: l.goal, kind: l.kind, text: l.text, quote: l.quote, n: l.n, cause: "unknown", why: "", proof: [], result: "couldnt_check" };
      if (!r) return { ...line, why: "The reviewer gave no answer for this." };
      Object.assign(line, { result: r.result, why: r.why, cause: r.cause, proof: r.result === "dropped" ? r.proof.filter((p) => index.found(p)) : good(r.proof, l.n) });
      return unanswered(fromReport(settle(line, r.proof, facts, index)));
    });

  // Plain code can see this without the reviewer.
  for (const l of checklist.lines.filter((l) => l.kind === "dont" && l.paths.length && KEEP_OUT.test(`${l.quote} ${l.text}`))) {
    const hit = facts.edits.find((e) => e.n > l.n && l.paths.some((p) => p.length > 2 && `/${slash(e.file).toLowerCase()}/`.includes(`/${slash(p).toLowerCase().replace(/^\.?\/|\/$/g, "")}/`)));
    const line = lines.find((x) => x.id === l.id);
    if (hit && line && line.result === "proven")
      Object.assign(line, { result: "couldnt_check", why: `${hit.file} was changed. Check that this is what you wanted.`, proof: [{ n: hit.n, file: hit.file, quote: hit.file }] });
  }

  const allChoices = judged.flatMap((j) => j?.choices ?? []).map((c) => ({ ...c, options: c.options.slice(0, 2), proof: good(c.proof) }));
  const proven = allChoices.filter((c) => c.proof.length);
  unproven += allChoices.length - proven.length;
  const allMissed = judged.flatMap((j) => j?.missed_questions ?? []).map((q) => ({ ...q, proof: good(q.proof) }));
  const missed = unique(allMissed.filter((q) => q.proof.length), (q) => q.question);
  unproven += allMissed.filter((q) => !q.proof.length).length;
  const names = facts.newParts.map((p) => flat(p.name).replace(/^@/, "").split("/").at(-1)).filter((n) => n.length > 2);
  const choices = proven.filter((c, i) => !proven.slice(0, i).some((b) => sameChoice(b, c, names))).filter((c) => !missed.some((q) => within(c.title, `${q.question} ${q.went_with}`)));
  const shown = choices.filter(shows).sort((a, b) => UNDO_ORDER.indexOf(a.undo) - UNDO_ORDER.indexOf(b.undo));

  // Something the person reported is real, so their own words count as proof here.
  const allOpen = judged.flatMap((j) => j?.still_open ?? []).map((o) => ({ ...o, proof: o.proof.filter((p) => index.found(p)) }));
  // Each finding is shown once. "You said not to" and "never built" tell more than "still open".
  const told = (o) => lines.some((l) => (l.result === "went_against" && l.id === o.line && o.proof.every((q) => l.proof.some((p) => (p.n != null && p.n === q.n) || (p.file && p.file === q.file))))
    || (l.result === "not_done" && l.id === o.line && !o.proof.some((q) => q.n > l.n)));
  const problems = unique(allOpen.filter((o) => o.proof.length), (o) => o.title), open = problems.filter((o) => !told(o));
  unproven += allOpen.filter((o) => !o.proof.length).length;
  const isOpen = new Set(open.map((o) => o.line).filter(Boolean));

  const against = lines.filter((l) => l.result === "went_against");
  const report = flat(session.finalReport);
  // A line that the report itself settled can't be a claim that went too far.
  const mismatches = (compared?.mismatches ?? []).filter((m) => report.includes(flat(m.claim)) && !(session.finalReport && lines.some((l) => l.id === m.line && l.result === "proven" && l.proof.some((p) => p.n === session.messages.at(-1).n))));
  const forYou = (compared?.for_you ?? []).filter((x) => { const parts = partsOf(x.quote); return enough(parts) && parts.every((p) => report.includes(p)); })
    .map((x) => ({ type: "you", undo: "takes_work", title: x.title, why: x.why, proof: [{ n: session.messages.at(-1).n, file: null, quote: x.quote }] }));

  const needsYou = [
    ...forYou,
    ...open.map((o) => ({ type: "open", undo: "takes_work", ...o })),
    ...against.map((l) => ({ type: "against", undo: "takes_work", ...l, paths: checklist.lines.find((c) => c.id === l.id)?.paths ?? [] })),
    ...missed.map((q) => ({ type: "missed", undo: "takes_work", ...q })),
    ...shown.map((c) => ({ type: "choice", ...c })),
  ].sort((a, b) => rank(a) - rank(b)).map((item, i) => ({ ...item, line: item.line ?? item.id, id: String(i + 1) }));
  const notFinished = lines.filter((l) => UNFINISHED.includes(l.result) && !isOpen.has(l.id))
    .sort((a, b) => UNFINISHED.indexOf(a.result) - UNFINISHED.indexOf(b.result))
    .map((l, i) => ({ ...l, type: l.result, line: l.id, id: String(needsYou.length + i + 1) }));

  const goals = checklist.goals.map((g) => ({ ...g, lines: lines.filter((l) => l.goal === g.id) })).filter((g) => g.lines.length);
  const loose = lines.filter((l) => !checklist.goals.some((g) => g.id === l.goal));
  if (loose.length) goals.push({ id: "other", title: "Other requests", lines: loose });

  const tip = tipFrom(shown);
  return hideAll({
    summary: compared?.summary ?? judged.find((j) => j?.summary)?.summary ?? "",
    needsYou,
    notFinished,
    goals,
    nobodyChecked: unique(judged.flatMap((j) => j?.nobody_checked ?? []), (t) => t),
    mismatches,
    hidden: choices.filter((c) => !shows(c)),
    unproven,
    merged: proven.length - choices.length + problems.length - open.length,
    noRoom: [...(checklist.left_out ?? []).filter((x) => x.reason === "no_room").map((x) => x.about), ...lost],
    compared: Boolean(compared && session.finalReport),
    failedReviewers: judged.filter((j) => !j).length,
    tip,
    facts,
    gaps: session.gaps,
  });
}

/** The start of what the person said there. */
export const wordsAt = (session, n) => {
  const text = (session.messages.find((m) => m.who === "user" && m.n === n)?.text ?? session.questions.find((q) => q.n === n)?.answer ?? "").replace(/\s+/g, " ").trim();
  return text.length > 70 ? `${text.slice(0, 70)}...` : text;
};

/** Did the person really say this? */
export function saidBy(session) {
  const all = [...session.messages.filter((m) => m.who === "user").map((m) => flat(unmarked(m.text))), ...session.questions.filter((q) => q.answer).map((q) => flat(q.answer))].join(" ");
  return (quote) => { const parts = partsOf(quote); return enough(parts) && parts.every((p) => all.includes(p)); };
}

/** What is broken now comes first. Then how hard it is to undo; at the same level, broken instructions come before choices. */
const rank = (i) => i.type === "open" ? -2 : i.type === "you" ? -1 : UNDO_ORDER.indexOf(i.undo) * 3 + ["against", "missed", "choice"].indexOf(i.type);

/** Code can overrule the reviewer, but only towards more caution. */
function settle(line, given, facts, index) {
  const lost = "couldn't be found in the record.";
  if (line.result === "went_against" && !line.proof.length)
    return { ...line, result: "couldnt_check", why: `The reviewer thought this was broken, but its proof ${lost}` };
  if (line.result === "dropped" && !line.proof.some((p) => p.n > line.n && index.isTalk(p.n))) return { ...line, result: "not_done" };
  if (line.result !== "proven") return line;
  if (line.kind === "dont" && line.n > index.lastWork) return { ...line, result: "couldnt_check", why: "You said this at the very end, and nothing was done after it." };
  // "Nothing went against it" has nothing to quote. A quote that isn't real is still a bad sign.
  if (line.kind === "dont" || line.kind === "how")
    return given.length && !given.some((p) => index.found(p)) ? { ...line, result: "couldnt_check", why: `The reviewer called this fine, but its proof ${lost}` } : line;
  if (!line.proof.length) return { ...line, result: "couldnt_check", why: `The reviewer called this done, but its proof ${lost}` };
  if (line.kind === "answer") return line;

  const files = line.proof.map(index.editedFile).filter(Boolean);
  // Notes and documents have no test to run.
  if (files.length && !files.some(isCode)) return line;
  // A long chat holds many jobs, so without a named file only the changes of that same stretch of work count.
  const steps = line.proof.filter((p) => p.n != null).map((p) => p.n), latest = steps.length ? Math.max(...steps) : null;
  let after = Math.max(0, ...(files.length ? files.map((f) => index.lastEditOf(f, latest)) : steps.map(index.lastCodeEditNear)));
  if (steps.some(index.failed) && !steps.some(index.ranFine)) return { ...line, result: "not_working", why: "The step given as proof had failed." };
  // Words alone don't show that changed code works, also when they came a message later.
  if (!after && steps.length && !steps.some(index.ranFine)) after = index.lastCodeEditIn(line.n, latest);
  // Nothing was changed there: it was a command to run, or a text to write in the chat. The proof itself shows it.
  if (!after && line.proof.some((p) => p.n != null)) return line;
  const seen = steps.some((n) => n > after && n > line.n && index.onlyAsked({ n }));
  const looked = seen || line.proof.some((p) => p.n != null && index.ranFine(p.n) && p.n > after && !facts.checks.some((c) => c.n === p.n && !c.ok));
  const checked = facts.checks.some((c) => c.ok && c.n > after) || facts.looks.some((n) => n > after);
  return looked || checked ? line : { ...line, result: "built_not_checked", why: "It was built, but nothing that ran afterwards shows it works." };
}

/** One line at most, and only from a choice nobody had settled. */
function tipFrom(shown) {
  const c = shown.find((x) => x.settled === "nobody" && x.say_next_time);
  return c ? { say: c.say_next_time, about: c.title } : null;
}
