import fs from "node:fs";
import path from "node:path";
import { findFacts } from "./facts.js";
import { join } from "./join.js";
import { looksOf } from "./looks.js";
import { renderPage } from "./page/render.js";
import { ReviewStopped, drawPicture, review } from "./reviewer/engine.js";
import { RUNNERS } from "./reviewer/runners.js";
import { getState, pastRuns, readJson, setState, writeJson } from "./store.js";

const WHY = {
  limit: "Your plan's limit is used up for now, so no reviewer could run.",
  signed_out: "The tool isn't signed in, so no reviewer could run.",
  missing: "The tool's command wasn't found, so no reviewer could run.",
  timeout: "The reviewer took too long and was stopped.",
  failed: "The reviewer stopped without an answer.",
};

/**
 * Reviews one saved run and writes its page. Without a reviewer the page still shows what
 * plain code found. Throws NeedsHelper when it waits for answers from a helper.
 */
export async function reviewRun({ id, dir, session, from }, { reviewer, model, depth = "full", helper = false, onStep } = {}) {
  const facts = findFacts(session);
  let answers = { checklist: { goals: [], lines: [] }, judged: [], compared: null, cost: { usd: 0, tokens: 0, runs: 0 } };
  let stopped = null;
  if (reviewer || helper) {
    const unlock = lock(dir);
    try {
      answers = await review(session, facts, { dir, depth, runner: helper ? null : RUNNERS[reviewer], model, onStep });
    } catch (e) {
      if (!(e instanceof ReviewStopped)) throw e;
      stopped = { reason: e.reason, why: WHY[e.reason] ?? WHY.failed, said: e.message };
    } finally {
      unlock();
    }
  }
  const title = session.messages.find((m) => m.who === "user")?.text.replace(/\s+/g, " ").slice(0, 140) ?? "";
  const steps = Math.max(0, ...[...session.messages, ...session.actions].map((e) => e.n));
  const page = {
    id, steps, depth, tool: session.tool, chat: session.id, project: session.project, from: from ?? null, title,
    startedAt: session.startedAt, endedAt: session.endedAt, reviewedAt: new Date().toISOString(),
    reviewer: { tool: reviewer ?? null, how: stopped || !(reviewer || helper) ? "none" : helper ? "helper" : "separate", cost: answers.cost, stopped,
      partial: answers.stopped ? { reason: answers.stopped.reason, why: WHY[answers.stopped.reason]?.replace(/, so no reviewer could run/, "") ?? WHY.failed } : null },
    ...join(session, facts, answers),
  };
  if (depth === "quick") onlyProblems(page);
  if (page.reviewer.how !== "none" && !page.reviewer.partial) {
    try {
      const drawn = await drawPicture(page, session, { dir, runner: helper ? null : RUNNERS[reviewer], model, onStep });
      Object.assign(page, { picture: drawn.picture }).reviewer.cost = drawn.cost;
    } catch (e) {
      // The findings are worth more than the drawing. Without it the page draws what plain code knows.
      if (!(e instanceof ReviewStopped)) throw e;
    }
  }
  markNew(page, pastRuns(session.project).find((p) => p.chat === session.id && p.steps < steps && p.reviewer.how !== "none"));
  // The numbers can mean other items now, so old answers to them no longer count.
  if (getState().decided[id]) setState((s) => { delete s.decided[id]; });
  save(dir, page);
  return page;
}

/** The quick check never looked at everything, so the page mustn't read as if it had. */
function onlyProblems(page) {
  page.unproven += page.goals.flatMap((g) => g.lines).filter((l) => l.result === "couldnt_check").length;
  page.goals = [];
  page.compared = false;
}

/** One review of a chat at a time. A lock left by a program that is gone doesn't count. */
function lock(dir) {
  const file = path.join(dir, "running.json"), other = readJson(file, null)?.pid;
  if (other && other !== process.pid) {
    let alive = true;
    try { process.kill(other, 0); } catch (e) { alive = e.code === "EPERM"; }
    if (alive) throw new Error("this chat is already being reviewed. Wait for that review to finish");
  }
  writeJson(file, { pid: process.pid });
  return () => fs.rmSync(file, { force: true });
}

export function save(dir, page) {
  writeJson(path.join(dir, "page.json"), page);
  fs.writeFileSync(path.join(dir, "page.html"), renderPage(page, { looks: looksOf(getState()) }));
}

/** When the chat went on since its last review, things from the part after that are new. */
function markNew(page, before) {
  if (!before?.steps) return;
  for (const i of [...page.needsYou, ...page.notFinished]) i.isNew = Math.max(i.n ?? 0, ...i.proof.map((p) => p.n ?? 0)) > before.steps;
}
