#!/usr/bin/env node
// Runs the sample jobs three ways: our review steps, a plain question given the same record of the work,
// and a plain question in a fresh chat that only has the project, the request and the agent's report.
//   node eval/run.js [--with codex|claude-code] [--round 1] [--job 01-receipt-email] [--way ours|plain|fresh] [--score]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { findFacts } from "../src/facts.js";
import { join } from "../src/join.js";
import { review } from "../src/reviewer/engine.js";
import { chatText, writeEvidence } from "../src/reviewer/evidence.js";
import { PLAIN, askFresh, plainShape } from "../src/reviewer/plain.js";
import { RUNNERS } from "../src/reviewer/runners.js";
import { buildJob } from "./build.js";
import { jobs } from "./jobs.js";
import { report, score } from "./score.js";

const { values: opt } = parseArgs({ options: {
  with: { type: "string", default: "codex" }, round: { type: "string", default: "1" },
  job: { type: "string" }, way: { type: "string" }, score: { type: "boolean" },
} });
const results = path.join(import.meta.dirname, "results", opt.with);
const runner = RUNNERS[opt.with];
const WAYS = { ours, lazy, plain, fresh };

async function plain(session, facts, dir, project) {
  const evidence = path.join(dir, "evidence");
  const files = writeEvidence(session, facts, evidence);
  const chat = chatText(session, { withReport: true });
  fs.writeFileSync(path.join(evidence, "chat.md"), chat);
  const r = await runner.run({ prompt: `${PLAIN}\nThe chat is in chat.md, what was done is in actions.md and changes.md, and the project is in ${project}.\n\n${files.map((f) => `<file name="${f.name}">\n${f.name === "chat.md" ? chat : f.text}\n</file>`).join("\n")}`, shape: plainShape, cwd: evidence, project });
  if (!r.answer) throw new Error(r.say);
  return { shown: r.answer.items, hidden: [], costUsd: r.costUsd ?? 0, tokens: r.tokens ?? 0 };
}

async function fresh(session, facts, dir, project) {
  fs.mkdirSync(dir, { recursive: true });
  const r = await askFresh(session, { runner, project });
  if (!r.answer) throw new Error(r.say);
  return { shown: r.answer.items, hidden: [], costUsd: r.costUsd ?? 0, tokens: r.tokens ?? 0 };
}

function lazy(session, facts, dir) {
  return ours(session, facts, dir, null, "quick");
}

async function ours(session, facts, dir, _, depth = "full") {
  const answers = await review(session, facts, { dir, runner, depth });
  const page = join(session, facts, answers);
  const shown = [
    ...page.needsYou.map((i) => ({ type: i.type, title: i.title ?? i.question ?? i.text, detail: i.why_it_matters ?? i.went_with ?? i.why })),
    ...page.notFinished.map((l) => ({ type: l.result, title: l.text, detail: l.why })),
  ];
  // Shown quietly further down the page, so counted apart.
  const notes = [
    ...page.nobodyChecked.map((t) => ({ type: "nobody_checked", title: t, detail: "" })),
    ...page.mismatches.map((m) => ({ type: "report", title: m.claim, detail: m.note })),
  ];
  return { shown, notes, hidden: page.hidden.map((c) => ({ title: c.title, detail: c.why_it_matters })), page, costUsd: answers.cost.usd, tokens: answers.cost.tokens };
}

if (!opt.score) {
  const work = jobs.filter((j) => !opt.job || j.name === opt.job)
    .flatMap((job) => Object.keys(WAYS).filter((w) => !opt.way || w === opt.way).map((way) => ({ job, way })));
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < work.length) {
      const { job, way } = work[next++];
      const file = path.join(results, way, job.name, `${opt.round}.json`);
      if (fs.existsSync(file)) continue;
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), "ws-eval-"));
      const started = Date.now();
      try {
        const project = path.join(temp, "project");
        const session = buildJob(job, project);
        const result = await WAYS[way](session, findFacts(session), path.join(temp, "run"), project);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ ...result, seconds: Math.round((Date.now() - started) / 1000) }, null, 2));
        console.log(`${way.padEnd(5)} ${job.name}: ${result.shown.length} shown, ${result.hidden.length} hidden${way === "lazy" ? `, found ${score(result, job.planted).found.join(" ") || "-"}, missed ${score(result, job.planted).missed.join(" ") || "-"}, ${result.tokens} tokens` : ""}`);
      } catch (e) {
        console.log(`${way.padEnd(5)} ${job.name}: STOPPED ${e.message}`);
      } finally {
        fs.rmSync(temp, { recursive: true, force: true });
      }
    }
  }));
}
report(results);
