import assert from "node:assert/strict";
import { test } from "node:test";
import { renderPage } from "../src/page/render.js";
import { SCRIPT } from "../src/page/assets.js";
import { drawing } from "../src/page/board.js";
import { mainDrawing } from "../src/page/picture.js";
import { pageLines } from "../src/words.js";

const facts = { edits: [], checks: [], editedAfterCheck: [], placeholders: [], testsCut: [], newParts: [], risky: [], outside: [], unanswered: [], shortened: 0, helpers: 0 };
const make = (more = {}) => ({ id: "run-1", tool: "claude-code", project: "/x", title: "Shop", endedAt: "2027-01-01T00:00:00Z", reviewer: { tool: "claude-code", how: "separate", cost: {}, stopped: null },
  summary: "You can pay.", needsYou: [], notFinished: [], goals: [], nobodyChecked: [], mismatches: [], hidden: [], unproven: 0, merged: 0, failedReviewers: 0, compared: true, tip: null, gaps: [], facts, ...more });
const EVIL = `"'><script>alert(1)</script><img src=x onerror=alert(1)></title></style>\`\${1}`;
const words = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c)).replace(/\s+/g, " ");
const item = (i, more = {}) => ({ id: String(i), type: "choice", title: `Choice ${i}`, why_it_matters: "x", undo: "takes_work", options: ["a", "b"], proof: [{ n: 1, file: "a.js", quote: "abc def" }], ...more });

test("text from a chat can never become part of the page's code", () => {
  const evil = (more) => item(1, { title: EVIL, why_it_matters: EVIL, before: EVIL, after: EVIL, options: [EVIL], proof: [{ n: 1, file: EVIL, quote: EVIL }], ...more });
  const html = renderPage(make({
    title: EVIL, summary: EVIL, tool: EVIL, id: EVIL, nobodyChecked: [EVIL], gaps: [EVIL], tip: { say: EVIL, about: EVIL }, mismatches: [{ claim: EVIL, note: EVIL }],
    needsYou: [evil(), evil({ type: "against", text: EVIL, quote: EVIL, why: EVIL, cause: "ignored", title: undefined }), evil({ type: "missed", question: EVIL, went_with: EVIL, title: undefined }), evil({ type: "open", why: EVIL })], noRoom: [EVIL], picture: { headline: EVIL, boxes: [{ id: EVIL, label: EVIL, icon: EVIL, items: ["1"] }, { id: "b", label: EVIL, icon: "page", items: [] }], arrows: [{ from: EVIL, to: "b", label: EVIL }], cards: [{ item: "1", short: EVIL, scene: [{ label: EVIL, icon: EVIL }, { label: EVIL, icon: "page" }], hit: 0 }] },
    notFinished: [evil({ type: "not_done", text: EVIL, quote: EVIL, why: EVIL })], goals: [{ title: EVIL, lines: [{ text: EVIL, why: EVIL, result: "not_done", proof: [] }] }],
    hidden: [evil()], facts: { ...facts, checks: [{ n: 1, command: EVIL, ok: true }], risky: [{ n: 1, what: EVIL, command: EVIL }], editedAfterCheck: [EVIL] },
  }));
  assert.equal(html.match(/<script/g).length, 1);
  assert.equal(html.match(/<img/g), null);
  assert.equal(html.match(/<\/title>/g).length, html.match(/<title>/g).length);
});

test("'Nobody checked' and the hidden count always show, and one item is in front", () => {
  for (const n of [0, 3, 200]) {
    const html = renderPage(make({ needsYou: Array.from({ length: n }, (_, i) => item(i + 1)), hidden: Array.from({ length: n }, (_, i) => item(i)) }));
    assert.match(words(html), /Nobody checked/);
    assert.match(words(html), n ? new RegExp(`${n} small choices`) : /Nothing was hidden/);
    assert.equal((html.match(/class="item \w+ now"/g) ?? []).length, Math.min(n, 1));
  }
});

test("a page without a review, or with a failed part, never says all is well", () => {
  const none = words(renderPage(make({ reviewer: { tool: null, how: "none", cost: {}, stopped: { why: "Your plan's limit is used up." } } })));
  assert.match(none, /limit is used up/);
  assert.match(none, /No reviewer ran/);
  assert.doesNotMatch(none, /found nothing|Nothing was hidden|went further than the proof/);
  const failed = make({ failedReviewers: 1 });
  assert.doesNotMatch(words(renderPage(failed)), /found nothing/);
  assert.doesNotMatch(pageLines(failed).join(" "), /found nothing/);
});

test("'done, with proof' is only said when there is proof", () => {
  const line = (proof) => words(renderPage(make({ goals: [{ title: "g", lines: [{ text: "t", why: "", result: "proven", proof }] }] })));
  assert.match(line([]), /No sign this was broken/);
  assert.match(line([{ n: 1, file: null, quote: "4 passed" }]), /Done, with proof.*4 passed/);
});

test("answers given earlier are still there when the page is opened again", () => {
  const html = renderPage(make({ needsYou: [item(1), item(2)] }), { decided: { 1: "fine" } });
  assert.match(words(html), /You said it's fine/);
  assert.match(html, /<h1>1 thing to look at<\/h1>/);
  assert.equal((html.match(/class="item you done/g) ?? []).length, 1);
});

const draw = (boxes, arrows = [], more = {}) => mainDrawing(make({ needsYou: [item(1)], notFinished: [item(2, { type: "not_done", text: "x", quote: "x", why: "x" })], picture: { headline: "h", boxes, arrows, cards: [] }, ...more }));

test("only checked findings can colour a box, whatever the drawing says", () => {
  const boxes = draw([{ id: "a", label: "Broken! Works! Done", icon: "page", items: [], state: "broken" }, { id: "b", label: "Menu", icon: "page", items: ["1", "2"] }, { id: "c", label: "x", icon: "page", items: ["99"] }]).boxes;
  assert.deepEqual(boxes.map((b) => [b.state, b.go]), [[undefined, undefined], ["missing", "2"], [undefined, undefined]]);
});

test("loops, lost arrows and single boxes never break the drawing", () => {
  const b = (id) => ({ id, label: id, icon: "page", items: [] });
  for (const arrows of [[["a", "b"], ["b", "a"]], [["a", "b"], ["b", "c"], ["c", "a"], ["a", "a"]], [["a", "zzz"]], []]) {
    const svg = drawing(draw([b("a"), b("b"), b("c")], arrows.map(([from, to]) => ({ from, to, label: "" }))));
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  }
  assert.match(words(renderPage(make({ picture: null }))), /You asked.*0 files changed/);
});

test("the page's own script is valid, and no drawing needs an inline style", () => {
  assert.doesNotThrow(() => new Function(SCRIPT));
  assert.doesNotMatch(renderPage(make({ needsYou: [item(1)] })), / style=/);
});

test("an arrow that skips a step gets its own way around", () => {
  const b = (id) => ({ id, label: id, icon: "page", items: [] }), a = (from, to) => ({ from, to, label: "" });
  const height = (arrows) => Number(drawing({ boxes: [b("a"), b("b"), b("c")], arrows }).match(/viewBox="\S+ \S+ \S+ (\S+)"/)[1]);
  assert.ok(height([a("a", "b"), a("b", "c"), a("a", "c")]) > height([a("a", "b"), a("b", "c")]));
});

test("lazy shows five at most, but never leaves out what can't be undone", () => {
  const html = renderPage(make({ needsYou: Array.from({ length: 9 }, (_, i) => item(i + 1, i === 8 ? { undo: "cannot" } : {})) }));
  assert.equal((html.match(/class="item [^"]*not-lazy/g) ?? []).length, 3);
  assert.doesNotMatch(html, /class="item [^"]*not-nerd/);
  assert.match(html, /class="item you" data-id="9"/);
  assert.equal((html.match(/<details class="more" open/g) ?? []).length, 1);
});
