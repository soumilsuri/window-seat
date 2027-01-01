import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canBeInReport, join, saidBy, wordsAt } from "../join.js";
import { allHelpers } from "../session.js";
import { KIND } from "../words.js";
import { readJson, writeJson } from "../store.js";
import { rulesText, said, userWords, writeEvidence } from "./evidence.js";
import { checklistPrompt, comparePrompt, judgePrompt, lazyPrompt, picturePrompt } from "./prompts.js";
import { parseAnswer, withShape } from "./runners.js";
import { checklistShape, compareShape, judgeShape, lazyShape, pictureShape, problems } from "./shapes.js";

const AT_ONCE = 4;
const INLINE = 150_000;
const BIG = { lines: 14, actions: 400, helpers: 5 };

export const CHECKS = ["auto", "quick", "full"];
/** Auto takes the full review only for long jobs. On short ones it can cost more than the chat itself. */
const LONG = { actions: 200, helpers: 5, messages: 20 };
export function depthFor(session, wanted = "auto") {
  if (wanted !== "auto") return wanted;
  const actions = session.actions.length + allHelpers(session).reduce((n, h) => n + h.session.actions.length, 0);
  const long = actions >= LONG.actions || session.helpers.length >= LONG.helpers || session.messages.filter((m) => m.who === "user").length >= LONG.messages;
  return long ? "full" : "quick";
}

/** The reviewer couldn't run at all: a limit, a sign-in, or a missing tool. */
export class ReviewStopped extends Error {
  constructor({ error, say }) {
    super(say);
    this.reason = error;
  }
}

/** Steps are waiting for a clean helper inside the person's own tool. */
export class NeedsHelper extends Error {
  constructor(steps) {
    super("Waiting for a helper");
    this.steps = steps;
  }
}

/**
 * Runs the three review steps. Each finished answer is saved in `dir`, so a second start
 * picks up where the last one stopped. With no `runner`, prompts are written to files for a helper.
 */
export async function review(session, facts, { dir, depth = "full", runner = null, model, onStep = () => {} }) {
  const evidence = path.join(dir, "evidence");
  fs.mkdirSync(dir, { recursive: true });
  const files = writeEvidence(session, facts, evidence);
  const small = files.reduce((n, f) => n + f.text.length, 0) <= INLINE;
  const { ask, cost } = asker({ dir, cwd: evidence, project: existing(session.project), runner, model, onStep });

  if (depth === "quick") {
    const answer = await ask("1-lazy", lazyPrompt({ rules: Boolean(rulesText(session.project)), helpers: allHelpers(session).length, project: existing(session.project), inline: small ? files : null, report: session.finalReport?.slice(0, 20_000) }), lazyShape);
    if (!answer) throw new ReviewStopped({ error: "failed", say: "The reviewer gave no usable answer." });
    return { ...unpack(session, answer), cost };
  }
  const checklist = await firstStep();
  /** On long chats a reviewer tends to list only the last job. */
  function skipped({ lines, left_out }) {
    const missing = untold({ lines, left_out }), wasSaid = saidBy(session), wrong = lines.filter((l) => !wasSaid(l.quote));
    return [...(wrong.length ? [`these quotes are not the person's exact words: ${wrong.slice(0, 8).map((l) => `"${l.quote}"`).join(", ")}. Copy them unchanged, or leave the line out`] : []), ...(missing.length ? [`these messages are neither on the list nor in left_out: ${missing.map((n) => `#${n}`).join(", ")}. Look at them again and add what they ask for`] : [])];
  }
  function untold({ lines, left_out }) {
    const told = new Set([...lines, ...left_out].map((x) => x.n));
    return said(session).filter((n) => !told.has(n));
  }
  async function firstStep() {
    const c = await ask("1-checklist", checklistPrompt(userWords(session)), checklistShape, skipped);
    // Still skipped after asking twice: then the page says nobody checked them.
    return c && numbered({ ...c, left_out: [...c.left_out, ...untold(c).map((n) => ({ n, reason: "no_room", about: wordsAt(session, n) }))] });
  }
  if (!checklist) throw new ReviewStopped({ error: "failed", say: "The reviewer couldn't make a checklist." });

  const base = { rules: Boolean(rulesText(session.project)), helpers: allHelpers(session).length, project: existing(session.project), shortened: session.shortenedAt.length > 0, inline: small ? files : null };
  const groups = split(checklist, session);
  const tasks = groups.map((g, i) => () =>
    ask(groups.length > 1 ? `2-judge-${i + 1}` : "2-judge",
      judgePrompt({ ...base, checklist: g.lines, only: groups.length > 1 ? "lines" : null, goals: g.goals.map((x) => `"${x.title}"`).join(", ") }), judgeShape));
  // On a big job, reviewers busy with their lines overlook the choices.
  const short = checklist.lines.map((l) => ({ id: l.id, n: l.n, text: l.text }));
  if (groups.length > 1) for (const only of ["open", "choices"]) tasks.unshift(() => ask(`2-judge-${only}`, judgePrompt({ ...base, checklist: short, only }), judgeShape));
  const { results, stopped } = await pool(tasks, AT_ONCE);
  // Someone who read one goal can't know what the rest of the chat checked or left open.
  const judged = results.map((j, i) => (j && groups.length > 1 && i > 1 ? { ...j, nobody_checked: [], still_open: [] } : j));
  if (judged.every((j) => !j)) throw stopped ?? new ReviewStopped({ error: "failed", say: "No reviewer gave a usable answer." });
  if (stopped) return { checklist, judged, compared: null, cost, stopped };

  // The last step sees only what survived our own proof checks, so nothing unproven reaches the summary.
  const kept = join(session, facts, { checklist, judged, compared: null });
  const lines = kept.goals.flatMap((g) => g.lines);
  const answers = {
    // An answer that may sit in the last message hasn't been judged yet.
    lines: lines.map((l) => ({ id: l.id, asked: l.text, result: l.result, why: canBeInReport(session, l) ? "" : l.why })),
    choices: kept.needsYou.filter((i) => i.type === "choice").map((i) => i.title),
    still_open: kept.needsYou.filter((i) => i.type === "open").map(({ title, why }) => ({ title, why })),
    nobody_checked: kept.nobodyChecked,
  };
  const open = lines.filter((l) => canBeInReport(session, l)).map((l) => ({ id: l.id, asked: l.text }));
  let compared = null;
  try {
    compared = await ask("3-compare", comparePrompt({ report: session.finalReport?.slice(0, 60_000), answers, open, last: lastWords(session) }), compareShape);
  } catch (e) {
    // The findings are worth more than the comparison.
    if (!(e instanceof ReviewStopped)) throw e;
    return { checklist, judged, compared: null, cost, stopped: e };
  }
  return { checklist, judged, compared, cost };
}

/** Asks the reviewer one thing, or picks up its saved answer. */
function asker({ dir, cwd, project, runner, model, onStep }) {
  // Kept over restarts, so the page tells the whole cost.
  const costFile = path.join(dir, "cost.json"), cost = readJson(costFile, { usd: 0, tokens: 0, runs: 0 });
  /** `also` finds what the shape alone can't: a list of problems, empty when all is well. */
  const ask = async (name, prompt, shape, also = () => []) => {
    const check = (answer) => { const wrong = problems(answer, shape); return wrong.length ? wrong : also(answer); };
    const file = path.join(dir, `${name}.answer.json`), asked = path.join(dir, `${name}.asked-again`);
    const saved = readAnswer(file, shape);
    // What `also` finds is asked for once more. After that a usable answer is better than none.
    if (saved && (fs.existsSync(asked) || !also(saved).length)) return saved;
    if (!runner) {
      if (saved) fs.writeFileSync(asked, "");
      return pend(dir, name, prompt, shape, cwd, check);
    }
    onStep(name);
    let extra = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await runner.run({ prompt: prompt + extra, shape, cwd, project, model });
      if (r.error && r.error !== "failed") throw new ReviewStopped(r);
      cost.usd += r.costUsd ?? 0;
      cost.tokens += r.tokens ?? 0;
      cost.runs++;
      if (r.model) cost.model = r.model;
      writeJson(costFile, cost);
      const wrong = r.answer ? check(r.answer) : [r.say ?? "no JSON answer"];
      const usable = r.answer && !problems(r.answer, shape).length;
      if (!wrong.length || (attempt && usable)) {
        if (wrong.length) fs.writeFileSync(asked, "");
        fs.writeFileSync(file, JSON.stringify(r.answer, null, 2));
        return r.answer;
      }
      extra = `\n\nYour last answer couldn't be used: ${wrong.slice(0, 5).join("; ")}. Answer again in the exact shape.`;
      if (attempt && r.error) throw new ReviewStopped(r);
    }
    return null;
  };
  return { ask, cost };
}

/** Puts the checked findings in plain words, in technical words and in a drawing. It sees nothing else, so it stays cheap and has nothing to make up from. */
export async function drawPicture(page, session, { dir, runner = null, model, onStep = () => {} }) {
  const cwd = path.join(dir, "empty");
  fs.mkdirSync(cwd, { recursive: true });
  const { ask, cost } = asker({ dir, cwd, project: null, runner, model, onStep });
  const items = [...page.needsYou, ...page.notFinished], ids = new Set(items.map((i) => i.id));
  const findings = items.map((i) => ({ number: i.id, kind: KIND[i.type], what: i.title ?? i.question ?? i.text, means: i.why_it_matters ?? i.went_with ?? i.why, ...(i.options?.length ? { other_options: i.options } : {}), proof: i.proof.map((p) => ({ words: p.quote.slice(0, 300), file: p.file, step: p.n })) }));
  const asked = session.messages.filter((m) => m.who === "user").map((m) => `- ${m.text.replace(/\s+/g, " ").slice(0, 220)}`).join("\n").slice(0, 6000);
  const goals = page.goals.map((g) => `- ${g.title}`).join("\n");
  const wrong = (p) => {
    const boxes = new Set(p.boxes.map((b) => b.id)), on = new Set(p.boxes.flatMap((b) => b.items));
    return [...(p.boxes.length < 2 || p.boxes.length > 9 ? ["give 4 to 7 boxes"] : []), ...(boxes.size < p.boxes.length ? ["two boxes have the same id"] : []),
      ...(p.arrows.some((a) => !boxes.has(a.from) || !boxes.has(a.to)) ? ["an arrow points at a box that isn't there"] : []),
      ...items.filter((i) => !on.has(i.id)).map((i) => `finding ${i.id} is on no box`), ...[...on].filter((id) => !ids.has(id)).map((id) => `there is no finding ${id}`)];
  };
  const picture = await ask(`4-picture-${crypto.createHash("sha256").update(JSON.stringify(findings)).digest("hex").slice(0, 6)}`, picturePrompt({ about: [page.summary, goals].filter(Boolean).join("\n\n"), findings, said: asked }), pictureShape, wrong);
  return { picture, cost };
}

const REQUEST = ["against", "not_working", "not_done", "built_not_checked"];
/** Turns the one lazy answer into the parts of a full review, so the same plain code checks its proof. */
function unpack(session, { summary, items, nobody_checked }) {
  const places = [...session.messages.filter((m) => m.who === "user").map((m) => [m.n, m.text]), ...session.questions.filter((q) => q.answer).map((q) => [q.n, q.answer])];
  const requests = items.filter((i) => REQUEST.includes(i.type)).map((i, k) => ({ ...i, id: `l${k + 1}`, n: places.find(([, text]) => saidBy({ messages: [{ who: "user", text }], questions: [] })(i.quote))?.[0] ?? 0 }));
  const of = (type) => items.filter((i) => i.type === type);
  return {
    checklist: { goals: [], left_out: [], lines: requests.map((i) => ({ id: i.id, goal: "", kind: i.type !== "against" ? "build" : i.paths.length ? "dont" : "how", text: i.title, quote: i.quote, n: i.n, paths: i.paths })) },
    judged: [{
      summary, nobody_checked,
      lines: requests.map((i) => ({ id: i.id, result: i.type === "against" ? "went_against" : i.type, why: i.why, cause: "unknown", proof: i.proof })),
      choices: of("choice").map((i) => ({ title: i.title, why_it_matters: i.why, kind: "choice", settled: "nobody", undo: i.undo, noticeable: true, options: i.options, before: null, after: null, say_next_time: null, proof: i.proof })),
      missed_questions: of("missed").map((i) => ({ question: i.title, went_with: i.why, proof: i.proof })),
      still_open: of("open").map((i) => ({ title: i.title, why: i.why, line: null, proof: i.proof })),
    }],
    compared: { summary, answers: [], mismatches: [], for_you: of("you").map((i) => ({ title: i.title, why: i.why, quote: i.quote })) },
  };
}

/** What the person said last, so a summary can't call something untried that they tried themselves. */
const lastWords = (session) => session.messages.filter((m) => m.who === "user").slice(-10).map((m) => `#${m.n}: ${m.text.slice(0, 800)}`).join("\n");

/** Reviewers sometimes use one id twice, and then one result would replace another. */
function numbered({ goals, lines, left_out }) {
  const ids = new Map(goals.map((g, i) => [g.id, `g${i + 1}`]));
  return { goals: goals.map((g, i) => ({ ...g, id: `g${i + 1}` })), lines: lines.map((l, i) => ({ ...l, id: `l${i + 1}`, goal: ids.get(l.goal) ?? l.goal })), left_out };
}

const existing = (dir) => (dir && fs.existsSync(dir) ? dir : null);

function readAnswer(file, shape) {
  if (!fs.existsSync(file)) return null;
  const answer = parseAnswer(fs.readFileSync(file, "utf8"));
  return answer && !problems(answer, shape).length ? answer : null;
}

function pend(dir, name, prompt, shape, evidence, check) {
  const answerFile = path.join(dir, `${name}.answer.json`);
  const promptFile = path.join(dir, `${name}.prompt.md`);
  const wrong = fs.existsSync(answerFile) ? check(parseAnswer(fs.readFileSync(answerFile, "utf8")) ?? "").slice(0, 5) : [];
  const note = wrong.length ? `\n\nThe last answer couldn't be used: ${wrong.join("; ")}.` : "";
  fs.writeFileSync(promptFile, `${withShape(prompt, shape)}\n\nThe files are in: ${evidence}${note}\n`);
  throw new NeedsHelper([{ name, promptFile, answerFile }]);
}

/** Runs tasks a few at a time. Waiting helpers are gathered so they can all start together. */
async function pool(tasks, size) {
  const results = new Array(tasks.length), waiting = [];
  let next = 0, stopped = null;
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, async () => {
    while (next < tasks.length && !stopped) {
      const i = next++;
      try {
        results[i] = await tasks[i]();
      } catch (e) {
        if (e instanceof NeedsHelper) waiting.push(...e.steps);
        else stopped = e;
      }
    }
  }));
  if (stopped && !(stopped instanceof ReviewStopped)) throw stopped;
  if (waiting.length) throw new NeedsHelper(waiting);
  return { results: Array.from(results, (x) => x ?? null), stopped };
}

/** Big jobs get one reviewer per goal. Small jobs get one reviewer. */
function split(checklist, session) {
  const { goals, lines } = checklist;
  const actions = session.actions.length + allHelpers(session).reduce((n, h) => n + h.session.actions.length, 0);
  const big = lines.length > BIG.lines || actions > BIG.actions || session.helpers.length >= BIG.helpers;
  const used = goals.filter((g) => lines.some((l) => l.goal === g.id));
  if (!big || used.length < 2) return [{ goals, lines }];
  const known = new Set(used.map((g) => g.id));
  return used.map((g, i) => ({ goals: [g], lines: lines.filter((l) => l.goal === g.id || (i === 0 && !known.has(l.goal))) }));
}
