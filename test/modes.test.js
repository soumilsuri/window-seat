import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { findFacts } from "../src/facts.js";
import { join } from "../src/join.js";
import { renderPage } from "../src/page/render.js";
import { looksOf } from "../src/looks.js";
import { depthFor, review } from "../src/reviewer/engine.js";
import { SessionBuilder, oneTimeline } from "../src/session.js";
import { pageLines } from "../src/words.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-modes-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const chat = (fill) => { const b = new SessionBuilder("codex", "s", { project: root }); fill(b); return oneTimeline(b.finish()); };
const item = (type, title, more) => ({ type, title, why: "x", quote: "", paths: [], options: [], undo: "takes_work", proof: [], ...more });

test("auto takes the full review only for long jobs", () => {
  const long = chat((b) => { b.message("user", "go"); for (let i = 0; i < 200; i++) b.action("command", "ls", { ok: true }); });
  const chatty = chat((b) => { for (let i = 0; i < 20; i++) b.message("user", `and ${i}`); });
  const short = chat((b) => { b.message("user", "go"); b.action("command", "ls", { ok: true }); });
  assert.deepEqual([long, chatty, short].map((s) => depthFor(s, "auto")), ["full", "full", "quick"]);
  assert.deepEqual([depthFor(long, "quick"), depthFor(short, "full")], ["quick", "full"]);
});

test("a quick check is one run, and its items still need real proof", async () => {
  const s = chat((b) => {
    b.message("user", "Add a pay page and keep out of src/tax. Also send a receipt.");
    b.action("edit", path.join(root, "src/tax/rates.js"), { before: "a", after: "export const rate = 2", ok: true });
    b.action("command", "npm test", { ok: false, output: "1 failed: pay page is empty" });
    b.message("agent", "Done. You still have to publish the site yourself.");
  });
  const proof = (n, quote) => [{ n, file: null, quote }];
  const answer = { summary: "A pay page exists, but it is empty.", nobody_checked: ["a real payment"], items: [
    item("not_working", "The pay page is empty", { quote: "Add a pay page", proof: proof(3, "pay page is empty") }),
    item("against", "The tax folder was changed", { quote: "keep out of src/tax", paths: ["src/tax"], proof: proof(2, "export const rate = 2") }),
    item("not_done", "No receipt is sent", { quote: "send a receipt" }),
    item("you", "Publish the site", { quote: "You still have to publish the site yourself" }),
    item("open", "The server is on fire", { proof: proof(3, "flames everywhere in the server room") }),
    item("not_done", "No loyalty scheme", { quote: "add a loyalty scheme" }),
  ] };
  const seen = [], facts = findFacts(s);
  const answers = await review(s, facts, { dir: path.join(root, "run"), depth: "quick", runner: { run: async (ask) => { seen.push(ask); return { answer, tokens: 9 }; } } });
  const page = join(s, facts, answers);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].prompt.split("You still have to publish").length, 2, "the last message is given once, as a claim");
  assert.ok(seen[0].prompt.indexOf("You still have to publish") > seen[0].prompt.indexOf("pay page is empty"));
  assert.deepEqual(page.needsYou.map((i) => i.type), ["you", "against"]);
  assert.deepEqual(page.needsYou[1].paths, ["src/tax"]);
  assert.deepEqual(page.notFinished.map((i) => i.type), ["not_working", "not_done"]);
  assert.equal(page.unproven, 2);
  const html = (depth) => renderPage({ id: "x", tool: "codex", chat: "s", title: "x", depth, reviewer: { how: "separate", cost: {} }, ...page });
  assert.match(html("quick"), /This was a quick check/);
  assert.doesNotMatch(html("full"), /This was a quick check/);
  assert.ok(pageLines({ title: "x", reviewer: { how: "separate", cost: {} }, ...page }).join().includes("Publish the site"));
});

const words = { summary: "s", goals: [], nobodyChecked: [], hidden: [], reviewer: { how: "separate", cost: {} }, title: "x" };
const found = (id, type, more) => ({ id, type, title: `tech title ${id}`, why: "w", quote: "", options: [], proof: [], ...more });
const wordsFor = (item, who) => ({ item, short: `plain ${item}`, what: `means ${item}`, fix: `do ${item}`, who, tech: `src/${item}.js`, scene: [], hit: 0 });

test("plain words hide the jargon, and say who can fix it", () => {
  const p = { ...words, needsYou: [found("1", "you")], notFinished: [found("2", "not_working")], picture: { headline: "It breaks", boxes: [], arrows: [], cards: [wordsFor("1", "you"), wordsFor("2", "agent")] } };
  const plain = pageLines(p, looksOf().all.lazy).join("\n"), tech = pageLines(p, looksOf().all.nerd).join("\n");
  assert.match(plain, /It breaks[\s\S]*plain 1[\s\S]*Only you can: do 1[\s\S]*plain 2[\s\S]*Fix: do 2[\s\S]*can fix 1 of 2/);
  assert.doesNotMatch(plain, /tech title|src\/\d/);
  assert.match(tech, /tech title 2/);
});

test("the mode and its settings are remembered, and a wrong name changes nothing", () => {
  const run = (...args) => spawnSync(process.execPath, [path.join(import.meta.dirname, "../src/cli.js"), ...args], { encoding: "utf8", env: { ...process.env, WINDOW_SEAT_HOME: path.join(root, "home") } });
  assert.match(run("mode").stdout, /> Lazy /);
  assert.match(run("mode", "adhd", "items=3", "proof=on").stdout, /> ADHD .*items=3 proof=on words=plain/);
  for (const wrong of [["yolo"], ["lazy", "items=0"], ["lazy", "words=loud"], ["items=3"]]) assert.match(run("mode", ...wrong).stderr, /I don't understand/);
  const now = run("mode", "check=quick").stdout;
  assert.match(now, /> ADHD .*items=3 proof=on/);
  assert.match(now, /Lazy .*items=5 proof=off/);
  assert.match(now, /How deep it checks: quick/);
  assert.match(run("mode", "adhd", "reset").stdout, /> ADHD .*items=5 proof=off/);
});

test("a broken settings file falls back to the defaults", () => {
  assert.deepEqual(looksOf({ mode: "auto", looks: { lazy: { items: -4, colour: "pink" }, nerd: "x" } }), looksOf());
});
