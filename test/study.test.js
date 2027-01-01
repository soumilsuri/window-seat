import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-study-"));
process.env.WINDOW_SEAT_HOME = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));
const study = await import("../src/study.js");
const { writeJson } = await import("../src/store.js");

const chat = (n, more = {}) => ({ run: `codex-secretrun${n}`, title: "SECRET title", folder: "SECRET-folder", kinds: ["small"], tool: "codex", size: { edits: 2 }, ours: { seconds: 60, tokens: 1000, found: 2, types: { open: 2 } }, simple: null, answers: null, missed: null, ...more });
const page = { tool: "codex", needsYou: [{ id: "1", type: "you", text: "SECRET one", why: "x", proof: [] }], notFinished: [{ id: "2", type: "not_working", text: "SECRET two", why: "y", proof: [] }] };
const save = (chats) => {
  for (const c of chats) { writeJson(path.join(root, "runs", c.run, "session.json"), {}); writeJson(path.join(root, "runs", c.run, "page.json"), page); }
  writeJson(path.join(root, "study", "study.json"), { version: "0", id: "a", chats, end: null });
};

test("the mix has every kind before it repeats one", () => {
  const c = (kind, project, ...more) => ({ kinds: [kind, ...more], project });
  const all = [...Array.from({ length: 9 }, () => c("big", "a")), c("small", "a"), c("medium", "b"), c("small", "b", "never tested")];
  const sizes = study.pickMix(all, 3).map((x) => x.kinds[0]).sort();
  assert.deepEqual(sizes, ["big", "medium", "small"]);
  assert.equal(study.pickMix(all, 50).length, 12);
});

test("both ways are judged in one list, and nothing tells them apart", () => {
  save([chat(1, { simple: { seconds: 30, tokens: 500, found: 1, words: [{ title: "SECRET simple", detail: "z" }] } })]);
  const asked = study.questionsFor(study.need().chats[0]);
  assert.equal(asked.length, 3);
  assert.throws(() => study.answer(1, "1,2", "0"), /needs 3 answers/);
  assert.throws(() => study.answer(1, "1,2,9", "0"), /from 1 to 5/);
  assert.throws(() => study.answer(1, "1,2,3"), /missed/);
  study.answer(1, asked.map((q) => (q.way === "ours" ? 1 : 4)).join(","), "2");
  const out = JSON.parse(fs.readFileSync(study.finish({ easy: 5, again: "yes", saved: "yes", note: "" }), "utf8"));
  assert.equal(out.totals.sameChats.ours.truePercent, 100);
  assert.equal(out.totals.sameChats.simple.wrongPercent, 100);
  assert.equal(out.totals.missed, 2);
});

test("the file to share has no words, names or folders from any chat", () => {
  save([chat(1, { spent: 3, simple: { found: 1, words: [{ title: "SECRET simple", detail: "SECRET" }] } })]);
  const text = fs.readFileSync(study.finish({ easy: 3, again: "no", saved: "no", note: "mine" }), "utf8");
  assert.doesNotMatch(text, /SECRET|secretrun/);
  assert.match(text, /mine/);
});

test("a chat that failed or found nothing is counted, not left out", () => {
  const t = study.totals([{ chats: [chat(1, { ours: { failed: "timeout" } }), chat(2, { ours: { found: 0, seconds: 10, tokens: 5 }, answers: [], missed: 1 })] }]);
  assert.deepEqual([t.chats, t.reviewed, t.failed, t.nothingFound, t.missed], [2, 1, 1, 1, 1]);
  assert.equal(t.all.truePercent, null);
});
