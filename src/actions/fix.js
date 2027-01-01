import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { clip } from "../reviewer/evidence.js";
import { SENT, recheckPrompt } from "../reviewer/prompts.js";
import { RUNNERS } from "../reviewer/runners.js";
import { problems, recheckShape } from "../reviewer/shapes.js";
import { hideSecrets } from "../secrets.js";
import { slash } from "../session.js";

const headline = (i) => i.title ?? i.question ?? i.text;
const places = (i) => [...new Set((i.proof ?? []).map((p) => p.file).filter(Boolean))].map(slash);

const GOAL = {
  open: (i) => [`Why it matters: ${i.why}`, "Fixed means: this problem is gone, and a check that covers it has passed."],
  against: (i) => [`I had said: "${i.quote}"`, `What happened: ${i.why}`, "Fixed means: the project follows what I said, and nothing else is different."],
  missed: (i) => [`I was asked: "${i.question}"`, `Without my answer, this was done: ${i.went_with}`, "My answer: (write it here)", "Fixed means: the project does what I answered."],
  choice: (i) => [`Nobody asked me about this. ${i.why_it_matters}`, `I want instead: ${i.options?.[0] ?? "(write it here)"}`, "Fixed means: the project does that instead."],
  not_working: (i) => [`I had asked: "${i.quote}"`, `What was found: ${i.why}`, "Fixed means: it works, and a check that covers it was run after the last change and passed."],
  you: (i) => [`Help me do this. Why: ${i.why}`, "Fixed means: it is done, or I know exactly what to do myself."],
  not_done: (i) => [`I had asked: "${i.quote}"`, `What was found: ${i.why}`, "Fixed means: it is built, and a check that covers it has passed."],
  built_not_checked: (i) => [`I had asked: "${i.quote}"`, `What was found: ${i.why}`, "Fixed means: a check that covers it was run after the last change, and it passed. If it fails, repair it and run it again."],
};

/** What the agent will be told: the person's own words, the exact place, what "fixed" means, and what to leave alone. */
export function brief(items) {
  const parts = items.map((i, k) => [
    `${items.length > 1 ? `${k + 1}. ` : ""}${headline(i)}`,
    ...GOAL[i.type](i),
    ...(i.fix && i.type !== "choice" && i.type !== "missed" ? [`The fix I was shown: ${i.fix}`] : []),
    ...(places(i).length ? [`Where to look: ${places(i).join(", ")}`] : []),
  ].join("\n"));
  return `Please fix ${items.length > 1 ? `these ${items.length} things` : "this"} in this project.\n\n${parts.join("\n\n")}\n\nRules for this fix:\n- Change only what is needed. Don't remove or switch off any other feature, test or check.\n- Don't solve it by deleting the feature.\n- Run the project's own checks at the end, if it has any, and tell me what you ran and what it said.\n\n${SENT}\n`;
}

/** A fix we sent is a chat of its own. It isn't offered or picked as if it were the person's job. */
export const isOurs = (session) => Boolean(session.messages.find((m) => m.who === "user")?.text.includes(SENT));

const OTHERS = /^(?:node_modules|\.git|\.hg|\.svn|\.venv|venv|__pycache__|\.next|\.cache)$/;
/** Usually made by a build, but only skipped when the project says so itself. */
const MADE = /^(?:dist|build|out|target|coverage|vendor)$/;
const MAX = { files: 20_000, size: 1_000_000, total: 300_000_000 };

/** A copy of the project's text in memory, to see what a fix changed. Works without git. */
export function snapshot(project) {
  const files = new Map(), marked = new Set();
  let total = 0, complete = true, ignored = "";
  try { ignored = fs.readFileSync(path.join(project, ".gitignore"), "utf8"); } catch { /* none */ }
  for (const l of ignored.split(/\r?\n/)) marked.add(l.trim().replace(/^\/+|\/+$/g, ""));
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { complete = false; return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (!OTHERS.test(e.name) && !(MADE.test(e.name) && marked.has(e.name))) walk(full); continue; }
      if (!e.isFile()) { if (e.isSymbolicLink()) complete = false; continue; }
      if (files.size >= MAX.files || total > MAX.total) { complete = false; return; }
      try {
        const { size, mtimeMs } = fs.statSync(full), name = slash(path.relative(project, full));
        if (size > MAX.size) { files.set(name, { mark: `${size} ${mtimeMs}`, text: null }); continue; }
        const bytes = fs.readFileSync(full);
        total += size;
        files.set(name, { mark: crypto.createHash("sha256").update(bytes).digest("hex"), text: bytes.includes(0) ? null : bytes.toString("utf8") });
      } catch { complete = false; }
    }
  };
  walk(project);
  return { files, complete };
}

export function changes(before, after) {
  const out = [];
  for (const [file, a] of after.files) {
    const b = before.files.get(file);
    if (!b) out.push({ file, what: "created", before: a.text === null ? null : "", after: a.text });
    else if (b.mark !== a.mark) out.push({ file, what: "changed", before: b.text, after: a.text });
  }
  for (const [file, b] of before.files) if (!after.files.has(file)) out.push({ file, what: "deleted", before: b.text, after: b.text === null ? null : "" });
  return out;
}

/** The changed lines, each change with two lines around it. */
export function lineDiff(before, after) {
  const a = before.split("\n"), b = after.split("\n");
  let top = 0, end = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  while (end < a.length - top && end < b.length - top && a.at(-1 - end) === b.at(-1 - end)) end++;
  const x = a.slice(top, a.length - end), y = b.slice(top, b.length - end), all = a.slice(0, top).map((l) => ["  ", l]);
  if (x.length * y.length > 9_000_000) {
    // Two huge rewrites are compared as sets of lines, without their order.
    const inX = new Set(x), inY = new Set(y);
    all.push(...x.filter((l) => !inY.has(l)).map((l) => ["- ", l]), ...y.filter((l) => !inX.has(l)).map((l) => ["+ ", l]));
  } else {
    const w = y.length + 1, best = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i * w + j] = x[i] === y[j] ? best[(i + 1) * w + j + 1] + 1 : Math.max(best[(i + 1) * w + j], best[i * w + j + 1]);
    for (let i = 0, j = 0; i < x.length || j < y.length;) {
      if (i < x.length && j < y.length && x[i] === y[j]) { all.push(["  ", x[i++]]); j++; }
      else if (i < x.length && (j >= y.length || best[(i + 1) * w + j] >= best[i * w + j + 1])) all.push(["- ", x[i++]]);
      else all.push(["+ ", y[j++]]);
    }
  }
  all.push(...a.slice(a.length - end).map((l) => ["  ", l]));
  const near = new Set(all.flatMap(([s], i) => (s === "  " ? [] : [i - 2, i - 1, i, i + 1, i + 2])));
  return all.flatMap(([s, l], i) => (near.has(i) ? [s + l] : near.has(i - 1) ? ["..."] : [])).join("\n");
}

/** Sends the brief once, then has a separate reviewer check only these items, once. It never loops. */
export async function runFix({ page, items, text, doer, reviewer, dir, onStep = () => {} }) {
  if (/\(write it here\)/.test(text)) throw new Error('Fill in the part that says "(write it here)" first.');
  const { project } = page;
  if (!project || !fs.existsSync(project)) throw new Error("The project folder isn't there any more.");
  const before = snapshot(project);
  onStep(`${RUNNERS[doer].name} is working on it.`);
  const done = await RUNNERS[doer].work({ prompt: text, cwd: project });
  const after = snapshot(project), changed = changes(before, after);
  const all = before.complete && after.complete;
  if (done.error) throw new Error(`${done.say}${changed.length ? ` It had already changed: ${changed.map((c) => c.file).slice(0, 5).join(", ")}.` : all ? " Nothing was changed." : " We couldn't look at every file, so check for changes yourself."}`);

  const lines = [];
  const deleted = changed.filter((c) => c.what === "deleted").map((c) => c.file);
  lines.push(changed.length ? `Files changed: ${changed.map((c) => c.file).slice(0, 8).join(", ")}${changed.length > 8 ? ` and ${changed.length - 8} more` : ""}.` : "No file was changed.");
  if (!all) lines.push("We couldn't look at every file, so there may be more changes.");
  if (deleted.length) lines.push(`Deleted: ${deleted.slice(0, 8).join(", ")}. Check that you wanted this.`);

  onStep("A separate reviewer is checking it, once.");
  const evidence = path.join(dir, "recheck");
  fs.mkdirSync(evidence, { recursive: true });
  const diff = hideSecrets(clip(changed.map((c) => `## ${c.file} (${c.what})\n${c.before == null || c.after == null ? "(not a small text file)" : clip(lineDiff(c.before, c.after), 20_000)}`).join("\n\n"), 120_000));
  const check = () => RUNNERS[reviewer].run({
    prompt: recheckPrompt({ items: items.map((i) => ({ id: i.id, about: headline(i) })), told: text, diff, said: clip(hideSecrets(done.text), 8000), project }),
    shape: recheckShape, cwd: evidence, project,
  });
  let r;
  // The fix is already done, so whatever happens here is told together with what changed.
  try { r = await check(); if (r.error === "failed") r = await check(); } catch (e) { r = { say: e.message }; }
  if (!r.answer || problems(r.answer, recheckShape).length) return { changed, checked: false, lines: [...lines, `The check afterwards couldn't run: ${r.say ?? "no usable answer"}. Look at the change yourself.`] };
  const RESULT = { fixed: "Fixed", not_fixed: "Not fixed", couldnt_check: "Couldn't check" };
  for (const i of items) {
    const a = r.answer.items.find((x) => x.id === i.id) ?? { result: "couldnt_check", why: "The reviewer gave no answer for this." };
    lines.push(`${RESULT[a.result]}: ${headline(i)}. ${a.why}`);
  }
  for (const x of r.answer.removed) lines.push(`Also removed: ${x}`);
  return { changed, checked: true, results: r.answer, lines };
}
