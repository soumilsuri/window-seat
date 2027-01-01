import path from "node:path";
import { isShown, itemsOf } from "./page/picture.js";

/** How to run us again from a terminal. It isn't on npm, so a bare name wouldn't be found. */
export const COMMAND = `node "${path.join(import.meta.dirname, "cli.js").replaceAll("\\", "/")}"`;

/** Plain-text versions of what the page shows, for the terminal and for chats. */
export const ago = (at) => {
  const mins = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (mins < 60) return `${mins} min ago`;
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} days ago`;
};
export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const few = (items, max = 5) => [...items.slice(0, max), ...(items.length > max ? [`and ${items.length - max} more`] : [])].join(", ");

/** What plain code found, one short line each. `level` is "look" for things worth a look. */
export function factLines(f) {
  const files = new Set(f.edits.map((e) => e.file)).size;
  const out = [];
  const look = (text) => out.push({ level: "look", text });
  if (f.lastCheckFailed) look("The last check that ran did not pass.");
  if (f.lastCheckUnseen) look("A check was started, but its result was never seen.");
  if (f.neverChecked) look("Code was changed, but we saw no test, build or similar check that passed.");
  if (f.editedAfterCheck.length) look(`Changed after the last passing check: ${few(f.editedAfterCheck)}.`);
  if (f.unanswered.length) look(`${many(f.unanswered.length, "question")} to you had no answer.`);
  for (const t of f.testsCut.slice(0, 5)) look(`${t.what} in ${t.file}.`);
  for (const r of [...new Set(f.risky.map((r) => r.what))]) look(`${r}.`);
  if (f.newParts.length) look(`New libraries or tools: ${few(f.newParts.map((p) => p.name))}.`);
  if (f.placeholders.length) look(`Unfinished marks left in: ${few([...new Set(f.placeholders.map((p) => p.file))])}.`);
  if (f.outside.length) look(`Files changed outside the project: ${few(f.outside, 3)}.`);
  out.push({ level: "info", text: `${many(files, "file")} changed, ${many(f.checks.length, "check")} run, ${many(f.helpers, "helper")} used.` });
  if (f.shortened) out.push({ level: "info", text: `The chat was shortened ${many(f.shortened, "time")}, so early instructions may have been lost.` });
  return out;
}

export const KIND = { open: "Still open", you: "Your move", against: "Went against you", missed: "You missed a question", choice: "Chosen for you", not_working: "Not working", not_done: "Not done", built_not_checked: "Built, not checked" };
const headline = (i) => i.title ?? i.question ?? i.text;

/** The page as a few lines of text. The page itself has the rest. */
export function pageLines(p, look = { words: "technical" }) {
  const out = [`Chat: ${p.title.slice(0, 90)}${p.title.length > 90 ? "..." : ""}`, ""];
  if (p.reviewer.how === "none") {
    out.push(`${p.reviewer.stopped ? `${p.reviewer.stopped.why} ` : ""}This is only what plain code can see:`);
    if (p.reviewer.stopped?.said) out.push(`  (The tool said: ${p.reviewer.stopped.said})`);
    return [...out, ...factLines(p.facts).map((l) => `- ${l.text}`)];
  }
  if (look.words === "plain" && p.picture) return [...out, ...plainLines(p, look)];
  out.push(p.summary);
  const list = (title, items, max) => {
    if (!items.length) return;
    out.push("", `${title} (${items.length})`);
    for (const i of items.slice(0, max)) out.push(`  ${i.id}. ${KIND[i.type]}: ${headline(i)}`);
    if (items.length > max) out.push(`  and ${items.length - max} more on the page`);
  };
  list("Needs you", p.needsYou, 3);
  list("Not finished", p.notFinished, 5);
  const unsure = p.goals.flatMap((g) => g.lines).filter((l) => l.result === "couldnt_check").length;
  if (p.reviewer.partial) out.push("", `${p.reviewer.partial.why} Run catchup again to finish the rest.`);
  else if (p.failedReviewers) out.push("", "Part of the review failed, so this may be missing something.");
  else if (!p.needsYou.length) out.push("", "The reviewer found nothing that needs you.");
  if (unsure) out.push("", `The reviewer couldn't tell for ${many(unsure, "request")} of yours. See the page.`);
  if (p.nobodyChecked.length) out.push("", `Nobody checked: ${p.nobodyChecked.slice(0, 4).join("; ")}`);
  if (p.noRoom?.length) out.push("", `${many(p.noRoom.length, "smaller request")} of yours didn't make the list and ${p.noRoom.length === 1 ? "wasn't" : "weren't"} checked. See the page.`);
  if (p.hidden.length) out.push("", `Hidden: ${many(p.hidden.length, "small choice")}`);
  return out;
}

/** What is wrong and how to fix it, and nothing else. */
function plainLines(p, look) {
  const all = itemsOf(p), show = all.filter((i, n) => isShown(i, n, look.items)), fixable = all.filter((i) => i.fixable).length;
  const out = [p.picture.headline];
  for (const i of show) out.push("", `${i.id}. ${i.short}`, `   ${i.what}`, ...(i.fix ? [`   ${i.type === "choice" ? "Or" : i.onlyYou ? "Only you can" : "Fix"}: ${i.fix}`] : []));
  if (!all.length) out.push("", "The reviewer found nothing that needs you.");
  if (all.length > show.length) out.push("", `${all.length - show.length} more on the page.`);
  if (p.failedReviewers) out.push("", "Part of the review failed, so this may be missing something.");
  if (p.nobodyChecked.length) out.push("", `${many(p.nobodyChecked.length, "thing")} nobody checked. See the page.`);
  if (fixable) out.push("", `An agent can fix ${fixable === all.length ? "all of it" : `${fixable} of ${all.length}`}. To see what it would be told: ${COMMAND} fix all`);
  return out;
}

export function whyLines(i, { proof = true } = {}) {
  const out = [`${i.id}. ${KIND[i.type]}: ${headline(i)}`];
  const add = (name, text) => text && out.push(`   ${name}: ${text}`);
  add("You said", i.quote && `"${i.quote}"`);
  add("Why it matters", i.why_it_matters);
  add("It went with", i.went_with);
  add(i.type === "open" || i.type === "you" ? "What it means" : "What was found", i.why);
  add("Could also be", i.options?.join(" / "));
  if (proof) for (const p of i.proof ?? []) add("Proof", `"${p.quote}" (${[p.file, p.n != null ? `step ${p.n}` : ""].filter(Boolean).join(", ")})`);
  return out;
}
