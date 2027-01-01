/**
 * Measures Window Seat on a person's own past chats. The program counts time, tokens and results,
 * the person only says what is true. The file it writes has numbers and no words from any chat.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isOurs } from "./actions/fix.js";
import { findFacts } from "./facts.js";
import { reviewRun } from "./job.js";
import { isBig } from "./offer.js";
import { itemsOf } from "./page/picture.js";
import { READERS, listSessions, readSession } from "./readers/index.js";
import { depthFor } from "./reviewer/engine.js";
import { askFresh } from "./reviewer/plain.js";
import { RUNNERS, installed } from "./reviewer/runners.js";
import { home, isInside, loadRun, openRun, readJson, writeJson } from "./store.js";

const DAY = 86_400_000, QUIET = 15 * 60_000;
const SHOWN = 5; // for each way, so neither wins by listing more
const COMPARED = 3; // chats that are also checked the simple way
const WAIT = new Set(["limit", "signed_out", "missing"]);
export const ANSWERS = { 1: "true, and new to me", 2: "true, but I knew or don't care", 3: "partly true", 4: "wrong", 5: "can't tell" };

/** A mistake in what was typed, not in the program. */
const sorry = (text) => Object.assign(new Error(text), { sorry: true });
const file = () => path.join(home(), "study", "study.json");
const dump = () => path.join(home(), "study", "window-seat-results.json");
const load = () => readJson(file(), null);
const keep = (study) => writeJson(file(), study);

/** What makes a chat worth testing. The sample should have some of each. */
export function kindsOf(session, facts) {
  const asks = session.messages.filter((m) => m.who === "user"), big = isBig(facts, session) || depthFor(session) === "full";
  return [
    big ? "big" : facts.edits.length <= 5 && session.actions.length <= 30 ? "small" : "medium",
    ...(session.helpers.length ? ["helpers"] : []),
    ...(asks.length >= 20 ? ["long talk"] : []),
    ...(session.shortenedAt.length ? ["shortened"] : []),
    ...(facts.neverChecked ? ["never tested"] : []),
    ...(facts.lastCheckFailed ? ["ended with a failed test"] : []),
    ...(facts.unanswered.length ? ["missed question"] : []),
    ...(asks.some((m) => /\b(?:don'?t|do not|never|only|without)\b/i.test(m.text)) ? ["has a limit from you"] : []),
  ];
}

/** Takes the chat that adds most of what is still missing, again and again. */
export function pickMix(all, count) {
  const left = [...all], chosen = [], seen = new Map(), times = (k) => seen.get(k) ?? 0;
  const worth = (c) => c.kinds.reduce((n, k, i) => n + (i ? 1 : 3) / (1 + 2 * times(k)), 0) + 1 / (1 + times(c.project));
  while (left.length && chosen.length < count) {
    const best = left.reduce((a, b) => (worth(b) > worth(a) ? b : a));
    left.splice(left.indexOf(best), 1);
    chosen.push(best);
    for (const k of [...best.kinds, best.project]) seen.set(k, times(k) + 1);
  }
  return chosen;
}

export async function start({ tool, count, version, onStep = () => {} }) {
  const refs = (await listSessions({ tool, limit: 400, since: Date.now() - 180 * DAY, quick: true })).filter((r) => installed(r.tool) && !(r.size > 80_000_000) && Date.now() - r.at > QUIET && !isInside(r.project, os.tmpdir()));
  const found = [];
  // The 120 newest chats are enough to choose from.
  for (const ref of refs.slice(0, 120)) {
    const session = await readSession(ref).catch(() => null);
    if (!session?.finalReport || isOurs(session) || session.actions.length < 5) continue;
    const facts = findFacts(session);
    if (facts.edits.length) found.push({ ref, project: session.project, kinds: kindsOf(session, facts) });
    if (found.length && found.length % 20 === 0) onStep(`Looked at ${found.length} chats with real work.`);
  }
  const chosen = pickMix(found, count), chats = [];
  for (const { ref, kinds, project } of chosen) {
    const session = await readSession(ref), facts = findFacts(session), run = openRun(session, { again: true });
    chats.push({
      run: run.id, title: session.messages.find((m) => m.who === "user")?.text.replace(/\s+/g, " ").slice(0, 90) ?? "", folder: path.basename(project), kinds, tool: session.tool,
      size: { messages: session.messages.filter((m) => m.who === "user").length, actions: session.actions.length, edits: facts.edits.length, files: new Set(facts.edits.map((e) => e.file)).size, helpers: session.helpers.length, shortened: session.shortenedAt.length,
        hours: Math.round((new Date(session.endedAt) - new Date(session.startedAt)) / 360_000) / 10, daysOld: Math.round((Date.now() - new Date(session.endedAt)) / DAY) },
      ours: null, simple: null, answers: null, missed: null,
    });
  }
  // One of each size is also checked the simple way. The project has to be there for that.
  const fit = chats.filter((c) => fs.existsSync(loadRun(c.run).session.project));
  const firsts = ["small", "medium", "big"].map((s) => fit.find((c) => c.kinds[0] === s)).filter(Boolean);
  for (const c of [...new Set([...firsts, ...fit])].slice(0, COMPARED)) c.compare = true;
  const study = { version, id: crypto.randomBytes(4).toString("hex"), system: process.platform, node: process.versions.node, looked: found.length, startedAt: new Date().toISOString(), chats, end: null };
  keep(study);
  return study;
}

/** Runs what is still missing, so it can be stopped and started again at any time. */
export async function run({ model, onStep = () => {}, runners = RUNNERS }) {
  const study = need();
  for (const [i, c] of study.chats.entries()) {
    const saved = loadRun(c.run);
    if (!saved) { c.ours ??= { failed: "the copy of the chat is gone" }; continue; }
    if (!c.ours || c.ours.failed && !c.ours.twice) {
      onStep(`Chat ${i + 1} of ${study.chats.length} (${c.kinds[0]})`);
      const began = Date.now(), before = c.ours?.seconds ?? c.spent ?? 0;
      const page = await reviewRun({ ...saved, from: null }, { reviewer: c.tool, depth: depthFor(saved.session), model });
      const seconds = before + Math.round((Date.now() - began) / 1000), stop = page.reviewer.stopped?.reason ?? page.reviewer.partial?.reason;
      if (WAIT.has(stop)) { c.spent = seconds; keep(study); return { stop, say: page.reviewer.stopped?.why ?? page.reviewer.partial?.why }; }
      c.ours = stop ? { failed: stop, seconds, twice: Boolean(c.ours) } : oursOf(page, seconds);
      keep(study);
    }
    if (c.compare && !c.simple) {
      onStep(`Chat ${i + 1}: asking a fresh chat, to compare`);
      const began = Date.now(), r = await askFresh(saved.session, { runner: runners[c.tool], project: saved.session.project, model });
      if (WAIT.has(r.error)) return { stop: r.error, say: r.say };
      c.simple = r.answer?.items ? { seconds: Math.round((Date.now() - began) / 1000), tokens: r.tokens ?? null, usd: r.costUsd ?? null, found: r.answer.items.length, words: r.answer.items.slice(0, SHOWN) } : { failed: r.error ?? "no usable answer" };
      keep(study);
    }
  }
  return { stop: null };
}

const oursOf = (page, seconds) => {
  const items = itemsOf(page), types = {};
  for (const i of items) types[i.type] = (types[i.type] ?? 0) + 1;
  return {
    seconds, tokens: page.reviewer.cost.tokens || null, usd: page.reviewer.cost.usd || null, runs: page.reviewer.cost.runs, model: page.reviewer.cost.model ?? null, check: page.depth, found: items.length, types, fixable: items.filter((i) => i.fixable).length,
    noProof: page.unproven, hidden: page.hidden.length, failedParts: page.failedReviewers, plainWords: Boolean(page.picture),
  };
};

/** Both ways mixed in one list. The person is never told which is which, so they can't favour ours. */
export function questionsFor(c) {
  const page = loadRun(c.run)?.page;
  const ours = c.ours && !c.ours.failed && page ? itemsOf(page).slice(0, SHOWN).map((i) => ({ way: "ours", type: i.type, title: i.short, detail: i.what })) : [];
  const simple = (c.simple?.words ?? []).map((i) => ({ way: "simple", type: null, title: i.title, detail: i.detail.slice(0, 260) }));
  const order = (q) => crypto.createHash("sha256").update(c.run + q.way + q.title).digest("hex");
  return [...ours, ...simple].sort((a, b) => order(a).localeCompare(order(b)));
}

export function answer(number, given, missed) {
  const study = need(), c = study.chats[number - 1];
  if (!c) throw sorry(`There is no chat ${number}. There are ${study.chats.length}.`);
  const asked = questionsFor(c), marks = given.split(/[\s,]+/).filter(Boolean);
  if (marks.length !== asked.length || marks.some((m) => !ANSWERS[m])) throw sorry(`Chat ${number} needs ${asked.length} answers, each from 1 to 5. You gave ${marks.length}.`);
  if (!/^\d{1,2}$/.test(missed ?? "")) throw sorry("Also say how many real problems it missed, for example missed=0.");
  c.answers = asked.map((q, i) => ({ way: q.way, type: q.type, said: Number(marks[i]) }));
  c.missed = Number(missed);
  keep(study);
  return study;
}

export function finish(end) {
  const study = need();
  study.end = end;
  keep(study);
  // Titles, folders, run names and wording stay here. Only numbers and kinds go in the file.
  const out = { ...study, chats: study.chats.map(({ run: _, title, folder, spent, simple, ...c }) => ({ ...c, simple: simple && { ...simple, words: undefined } })) };
  writeJson(dump(), { ...out, totals: totals([out]) });
  return dump();
}

const middle = (list) => { const s = list.filter((n) => n != null).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const share = (n, of) => (of ? Math.round((100 * n) / of) : null);

/** The numbers of one person, or of many together. */
export function totals(studies) {
  const chats = studies.flatMap((s) => s.chats), done = chats.filter((c) => c.ours && !c.ours.failed), both = done.filter((c) => c.simple && !c.simple.failed);
  const way = (list, name) => {
    const said = list.flatMap((c) => (c.answers ?? []).filter((a) => a.way === name).map((a) => a.said)), sure = said.filter((n) => n !== 5), ran = list.map((c) => c[name]);
    return { judged: said.length, truePercent: share(sure.filter((n) => n < 3).length, sure.length), partlyPercent: share(sure.filter((n) => n === 3).length, sure.length), wrongPercent: share(sure.filter((n) => n === 4).length, sure.length), trueAndNewPercent: share(sure.filter((n) => n === 1).length, sure.length), trueAndNew: said.filter((n) => n === 1).length, secondsMiddle: middle(ran.map((r) => r.seconds)), tokensMiddle: middle(ran.map((r) => r.tokens)) };
  };
  return {
    people: studies.length, chats: chats.length, reviewed: done.length, failed: chats.filter((c) => c.ours?.failed).length, nothingFound: done.filter((c) => !c.ours.found).length,
    chatsWithSomethingNew: done.filter((c) => c.answers?.some((a) => a.way === "ours" && a.said === 1)).length, missed: done.reduce((n, c) => n + (c.missed ?? 0), 0), all: way(done, "ours"),
    sameChats: { chats: both.length, ours: way(both, "ours"), simple: way(both, "simple") },
  };
}

export const exists = () => Boolean(load());
export const need = () => load() ?? (() => { throw sorry("The test hasn't been started yet. Start it with: study start"); })();
export const drop = (number) => { const study = need(); if (!study.chats[number - 1]) throw sorry(`There is no chat ${number}.`); study.chats.splice(number - 1, 1); keep(study); return study; };
export const isDone = (c) => Boolean(c.ours) && (c.answers !== null || (c.ours.failed && !questionsFor(c).length));
export const nameOf = (c) => `${READERS[c.tool]?.name ?? c.tool}, ${c.folder}: ${c.title}`;
