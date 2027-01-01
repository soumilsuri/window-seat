import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { jobs } from "../eval/jobs.js";
import { saveJob } from "../eval/save.js";
import { brief, runFix, snapshot, changes } from "../src/actions/fix.js";
import { offersFor } from "../src/actions/offers.js";
import { savedFor, saveOne, undoOne } from "../src/actions/rules.js";
import { servePage } from "../src/actions/server.js";
import { RUNNERS } from "../src/reviewer/runners.js";
import { getState, openRun, setState } from "../src/store.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws act "));
let n = 0;
const folder = () => { const d = path.join(root, `p${++n}`); fs.mkdirSync(d, { recursive: true }); return d; };
before(() => { process.env.WINDOW_SEAT_HOME = path.join(root, "home"); });
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

const hook = (event, { args = ["claude-code"], env = {} } = {}) => new Promise((done) => {
  const child = execFile(process.execPath, [path.join(import.meta.dirname, "../src/hook.js"), ...args], { env: { ...process.env, ...env } }, (e, out) => done({ code: e?.code ?? 0, out: out ? JSON.parse(out) : null }));
  child.stdin.end(typeof event === "string" ? event : JSON.stringify(event));
});

test("the hook stops blocked actions in each tool's own form, and lets the rest through", async () => {
  const project = folder();
  const saved = saveOne({ kind: "block", tool: "claude-code", project, text: "Don't touch the payments folder.", paths: ["src/payments/"] });
  const ask = (tool_name, tool_input) => ({ hook_event_name: "PreToolUse", cwd: project, tool_name, tool_input });
  const file = path.join(project, "src/payments/fees.js");
  for (const event of [ask("Edit", { file_path: file }), ask("Bash", { command: "rm src/payments/fees.js" }), ask("NotebookEdit", { notebook_path: file }), ask("apply_patch", { command: "*** Begin Patch\n*** Update File: src/payments/fees.js\n@@\n-a\n+b\n*** End Patch" })]) {
    const { out } = await hook(event);
    assert.equal(out.hookSpecificOutput.permissionDecision, "deny", event.tool_name);
    assert.match(out.hookSpecificOutput.permissionDecisionReason, /Don't touch the payments folder/);
  }
  // Also from a subfolder, and while one of our own fixes runs.
  assert.equal((await hook({ ...ask("Edit", { file_path: file }), cwd: path.join(project, "src") })).out.hookSpecificOutput.permissionDecision, "deny");
  assert.equal((await hook(ask("Edit", { file_path: file }), { env: { WINDOW_SEAT_REVIEW: "fix" } })).out.hookSpecificOutput.permissionDecision, "deny");
  assert.equal((await hook(ask("Edit", { file_path: path.join(project, "src/cart.js") }))).out, null);
  assert.equal((await hook(ask("Read", { file_path: file }))).out, null);
  assert.deepEqual((await hook({ ...ask("bash", { command: "ls" }) }, { args: ["antigravity", "antigravity"] })).out, {});
  assert.equal((await hook({ hookEventName: "PreToolUse", workspacePaths: [project], toolCall: { name: "edit_file", args: { Path: file, Target: "a", Replacement: "b" } } }, { args: ["antigravity", "antigravity"] })).out.decision, "deny");
  assert.equal((await hook({ sessionId: "s", cwd: project, toolName: "edit", toolArgs: JSON.stringify({ path: file, old_str: "a", new_str: "b" }) }, { args: ["copilot", "copilot", "preToolUse"] })).out.permissionDecision, "deny");
  assert.equal((await hook({ hookEventName: "PreToolUse", cwd: project, toolName: "Shell", toolInput: { command: "rm -r src/payments" } }, { args: ["grok-build", "grok"] })).out.decision, "deny");
  undoOne(saved.id);
  assert.equal((await hook(ask("Edit", { file_path: file }))).out, null);
});

test("a hook that gets nonsense, or runs inside our own reviewer, stays out of the way", async () => {
  assert.deepEqual(await hook("not json"), { code: 0, out: null });
  assert.deepEqual(await hook("{}"), { code: 0, out: null });
  assert.deepEqual(await hook({ hook_event_name: "SessionStart", cwd: root }, { env: { WINDOW_SEAT_REVIEW: "review" } }), { code: 0, out: null });
});

test("a reminder comes back when a long chat is shortened", async () => {
  const project = folder();
  saveOne({ kind: "reminder", tool: "claude-code", project, text: "Leave out phone numbers." });
  const { out } = await hook({ hook_event_name: "SessionStart", source: "compact", cwd: project });
  assert.match(out.hookSpecificOutput.additionalContext, /Leave out phone numbers/);
  assert.equal(out.systemMessage, undefined);
});

test("a big finished job is offered once, small ones never", async () => {
  const chats = path.join(root, "chats"), big = folder(), small = folder();
  const id = saveJob(jobs.find((j) => j.big), "claude-code", chats, big);
  saveJob(jobs[0], "claude-code", chats, small);
  const old = new Date(Date.now() - 3_600_000);
  const made = path.join(chats, "projects", "made-up"), age = (name) => fs.readdirSync(made, { recursive: true }).filter((f) => f.endsWith(".jsonl") && f.includes(name)).forEach((f) => fs.utimesSync(path.join(made, f), old, old));
  for (const f of fs.readdirSync(made)) if (f.endsWith(".jsonl")) fs.utimesSync(path.join(made, f), old, old);
  const open = (cwd) => hook({ hook_event_name: "SessionStart", source: "startup", cwd, session_id: "new" }, { env: { WINDOW_SEAT_CHATS: chats } });
  // Its helpers were still writing a moment ago, so it isn't finished.
  assert.equal((await open(big)).out, null);
  age("agent-");
  assert.match((await open(big)).out.systemMessage, new RegExp(`22 helpers.*window-seat:catchup ${id.slice(0, 13)}`));
  assert.equal((await open(big)).out, null);
  assert.equal((await open(small)).out, null);
});

test("undoing a rule puts the file back byte for byte", () => {
  for (const old of [null, "# Rules\n- a\n", "# Rules\n- a", "# Rules\r\n- a\r\n", "\uFEFF# Rules\r\n- a", ""]) {
    const project = folder(), file = path.join(project, "CLAUDE.md");
    if (old !== null) fs.writeFileSync(file, old);
    const saved = saveOne({ kind: "rule", tool: "claude-code", project, text: "Use the existing\n date picker. " });
    assert.match(fs.readFileSync(file, "utf8"), /- Use the existing date picker\.\r?\n$/);
    assert.equal(savedFor(project).length, 1);
    undoOne(saved.id);
    assert.equal(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null, old);
    assert.equal(savedFor(project).length, 0);
  }
});

test("a rule file that isn't plain text is left alone, and so is a line the person changed", () => {
  const project = folder(), file = path.join(project, "AGENTS.md");
  fs.writeFileSync(file, Buffer.from([0x68, 0xff, 0xfe, 0x69]));
  assert.throws(() => saveOne({ kind: "rule", tool: "codex", project, text: "x y" }), /isn't plain UTF-8/);
  fs.writeFileSync(file, "");
  const saved = saveOne({ kind: "rule", tool: "codex", project, text: "one" });
  fs.writeFileSync(file, "- one, but better\n");
  assert.match(undoOne(saved.id).note, /changed since/);
  assert.equal(fs.readFileSync(file, "utf8"), "- one, but better\n");
});

const against = { id: "1", type: "against", kind: "dont", text: "Keep out of payments", quote: "Don't touch the payments folder", why: "It was changed.", cause: "ignored", paths: ["src/payments"], undo: "takes_work", proof: [{ n: 3, file: "src/payments/fees.js", quote: "fee" }] };
const choice = { id: "2", type: "choice", title: "Emails are kept forever", why_it_matters: "x", kind: "choice", settled: "nobody", undo: "takes_work", options: ["Keep 90 days"], say_next_time: "Say how long.", proof: [] };

test("what is offered follows the likely cause", () => {
  assert.equal(offersFor(against).again.kind, "block");
  assert.equal(offersFor({ ...against, paths: [], cause: "lost" }).again.kind, "reminder");
  assert.equal(offersFor({ ...against, paths: [], cause: "not_told" }).again.kind, "rule");
  assert.equal(offersFor(against).tip, undefined);
  assert.equal(offersFor(choice).tip, "Say how long.");
});

const pageFor = (project) => ({ id: "claude-code-x-1", tool: "claude-code", project, title: "Shop", endedAt: "", reviewedAt: "2027-01-01T00:00:00Z", reviewer: { tool: "claude-code", how: "separate", cost: {}, stopped: null },
  summary: "s", needsYou: [against, choice], notFinished: [], goals: [], nobodyChecked: [], mismatches: [], hidden: [], unproven: 0, merged: 0, failedReviewers: 0, tip: null, gaps: [],
  facts: { edits: [], checks: [], editedAfterCheck: [], placeholders: [], testsCut: [], newParts: [], risky: [], outside: [], unanswered: [], shortened: 0, helpers: 0 } });

test("a fix is sent once, checked once, and says what was deleted", async () => {
  const project = folder(), real = { ...RUNNERS["claude-code"] };
  fs.writeFileSync(path.join(project, "a.js"), "one\n");
  fs.writeFileSync(path.join(project, "b.js"), "two\n");
  let worked = 0, checked = 0, seen;
  Object.assign(RUNNERS["claude-code"], {
    async work({ prompt, cwd }) { worked++; seen = prompt; fs.writeFileSync(path.join(cwd, "a.js"), "fixed\n"); fs.rmSync(path.join(cwd, "b.js")); return { text: "Done!" }; },
    async run({ prompt }) { checked++; assert.match(prompt, /- one\n\+ fixed/); return { answer: { items: [{ id: "1", result: "not_fixed", why: "Still there." }], removed: ["The b page"] } }; },
  });
  try {
    const text = brief([against]);
    assert.match(text, /Don't touch the payments folder/);
    assert.match(text, /Where to look: src\/payments\/fees\.js/);
    assert.match(text, /Don't solve it by deleting/);
    const r = await runFix({ page: pageFor(project), items: [against], text, doer: "claude-code", reviewer: "claude-code", dir: folder() });
    assert.deepEqual([worked, checked, seen], [1, 1, text]);
    assert.match(r.lines.join("\n"), /Deleted: b\.js[\s\S]*Not fixed: Keep out of payments\. Still there\.[\s\S]*Also removed: The b page/);
    await assert.rejects(runFix({ page: pageFor(project), items: [against], text: "answer: (write it here)", doer: "claude-code", reviewer: "claude-code", dir: folder() }), /Fill in/);
  } finally { Object.assign(RUNNERS["claude-code"], real); }
});

test("a snapshot sees new, changed and deleted files and skips folders full of others' code", () => {
  const project = folder();
  fs.mkdirSync(path.join(project, "node_modules"));
  fs.writeFileSync(path.join(project, "x"), "1");
  const old = snapshot(project);
  fs.writeFileSync(path.join(project, "node_modules/y"), "1");
  fs.writeFileSync(path.join(project, "z"), "1");
  fs.rmSync(path.join(project, "x"));
  assert.deepEqual(changes(old, snapshot(project)).map((c) => [c.file, c.what]), [["z", "created"], ["x", "deleted"]]);
});

const ask = (url, { method = "GET", headers = {}, body } = {}) => new Promise((done, fail) => {
  const req = http.request(url, { method, headers }, (res) => { let text = ""; res.on("data", (d) => { text += d; }); res.on("end", () => done({ code: res.statusCode, text })); });
  req.on("error", fail);
  req.end(body);
});

test("only the page itself can press the buttons", async () => {
  const project = folder(), page = pageFor(project), run = openRun({ tool: "claude-code", id: "x", messages: [], actions: [], helpers: [] });
  const s = await servePage({ dir: run.dir, page });
  const base = new URL(s.url).origin, good = { origin: base, "x-window-seat": s.token, "content-type": "application/json" };
  const save = (headers) => ask(`${base}/do/again-save`, { method: "POST", headers, body: JSON.stringify({ item: "1", text: "Don't touch payments." }) });
  try {
    assert.equal((await ask(s.url)).code, 200);
    assert.ok(!s.url.includes(s.token));
    // A broken address must not stop the server.
    assert.equal((await new Promise((done) => http.get({ host: "127.0.0.1", port: new URL(s.url).port, path: "//", headers: { host: new URL(s.url).host } }, (res) => { res.resume(); done(res); }))).statusCode, 400);
    assert.equal((await ask(`${base}/page?key=wrong`)).code, 403);
    assert.equal((await ask(`${base}/page`)).code, 403);
    assert.equal((await ask(s.url, { headers: { host: "evil.example" } })).code, 403);
    assert.equal((await save({ ...good, origin: "https://evil.example" })).code, 403);
    assert.equal((await save({ "x-window-seat": s.token })).code, 403);
    assert.equal((await save({ ...good, "x-window-seat": "wrong" })).code, 403);
    assert.equal((await ask(`${base}/do/constructor`, { method: "POST", headers: good, body: "{}" })).code, 403);
    assert.equal(savedFor(project).length, 0);
    const look = await ask(`${base}/do/again-preview`, { method: "POST", headers: good, body: JSON.stringify({ item: "1" }) });
    assert.match(look.text, /no earlier work here/);
    assert.equal(savedFor(project).length, 0);
    assert.equal((await save(good)).code, 200);
    assert.deepEqual(savedFor(project).map((x) => [x.kind, x.paths]), [["block", ["**/src/payments"]]]);
    assert.equal((await ask(`${base}/do/fix`, { method: "POST", headers: good, body: '{"items":["99"],"text":"x"}' })).code, 400);
  } finally { s.stop(); }
});

test("the server closes by itself when nobody opens the page, and after the page is closed", { timeout: 5000 }, async () => {
  const page = pageFor(folder());
  await (await servePage({ dir: root, page }, { patience: 50 })).closed;
  const s = await servePage({ dir: root, page }, { patience: 2000, linger: 50 });
  const req = http.get(`${new URL(s.url).origin}/alive?key=${s.token}`, () => req.destroy());
  req.on("error", () => {});
  await s.closed;
});

test("a block can be previewed in a project with past work", async () => {
  const chats = path.join(root, "chats2"), project = folder();
  saveJob(jobs.find((j) => j.name.startsWith("03")), "claude-code", chats, project);
  process.env.WINDOW_SEAT_CHATS = chats;
  const s = await servePage({ dir: folder(), page: pageFor(project) });
  try {
    const base = new URL(s.url).origin;
    const { code, text } = await ask(`${base}/do/again-preview`, { method: "POST", headers: { origin: base, "x-window-seat": s.token }, body: '{"item":"1"}' });
    assert.equal(code, 200, text);
    assert.match(text, /would have stopped 1, such as src\/payments\/fees\.js/);
  } finally { s.stop(); delete process.env.WINDOW_SEAT_CHATS; }
});

test("two rules can be undone in either order", () => {
  for (const old of [null, "a", "a\n", "a\r\nb"]) for (const order of [[0, 1], [1, 0]]) {
    const project = folder(), file = path.join(project, "CLAUDE.md");
    if (old !== null) fs.writeFileSync(file, old);
    const both = ["one", "two"].map((text) => saveOne({ kind: "rule", tool: "claude-code", project, text }));
    undoOne(both[order[0]].id);
    const left = fs.readFileSync(file, "utf8");
    assert.ok(left.startsWith(old ?? "") && new RegExp(`(^|\\n)- ${order[0] ? "one" : "two"}\\r?\\n$`).test(left), JSON.stringify(left));
    undoOne(both[order[1]].id);
    assert.equal(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null, old);
  }
});

test("programs saving at the same time lose nothing", async () => {
  const code = `import { setState } from ${JSON.stringify(new URL("../src/store.js", import.meta.url).href)}; for (let i = 0; i < 15; i++) setState((s) => { s.offered.push(process.argv[1] + i); });`;
  const start = getState().offered.length;
  await Promise.all(["a", "b", "c", "d"].map((id) => new Promise((done, fail) => execFile(process.execPath, ["--input-type=module", "-e", code, id], (e) => (e ? fail(e) : done())))));
  assert.equal(getState().offered.length, start + 60);
});

test("a damaged settings file is put aside, never written over", () => {
  const home = process.env.WINDOW_SEAT_HOME;
  process.env.WINDOW_SEAT_HOME = folder();
  try {
    fs.writeFileSync(path.join(process.env.WINDOW_SEAT_HOME, "state.json"), '{"saved":[{"id":"x"');
    setState((s) => { s.offered.push("a"); });
    const files = fs.readdirSync(process.env.WINDOW_SEAT_HOME);
    assert.ok(files.some((f) => f.startsWith("state.json.broken")) && getState().offered.length === 1);
    fs.writeFileSync(path.join(process.env.WINDOW_SEAT_HOME, "state.json"), '\uFEFF{"offered":["b"]}');
    assert.deepEqual(getState().offered, ["b"]);
  } finally { process.env.WINDOW_SEAT_HOME = home; }
});

test("a diff shows each change by itself", async () => {
  const { lineDiff } = await import("../src/actions/fix.js");
  const old = Array.from({ length: 1500 }, (_, i) => `line ${i}`), now = old.filter((_, i) => i < 700 || i > 719).map((l) => (l === "line 1" ? "new 1" : l === "line 1498" ? "new 1498" : l));
  const diff = lineDiff(old.join("\n"), now.join("\n")).split("\n");
  assert.equal(diff.filter((l) => l.startsWith("- ")).length, 22);
  assert.equal(diff.filter((l) => l.startsWith("+ ")).length, 2);
  assert.ok(diff.length < 45);
});

test("a snapshot tells different bytes apart and looks in a build folder that isn't ignored", () => {
  const project = folder();
  fs.mkdirSync(path.join(project, "build"));
  fs.writeFileSync(path.join(project, "build/plan.js"), "1");
  fs.writeFileSync(path.join(project, "x.bin"), Buffer.from([0xff]));
  const old = snapshot(project);
  fs.writeFileSync(path.join(project, "build/plan.js"), "2");
  fs.writeFileSync(path.join(project, "x.bin"), Buffer.from([0xfe]));
  assert.deepEqual(changes(old, snapshot(project)).map((c) => c.file).sort(), ["build/plan.js", "x.bin"]);
});

test("fix everything never includes what only the person can settle", async () => {
  const { canFix } = await import("../src/actions/offers.js");
  const can = (type, who) => canFix({ type }, who && { who });
  assert.deepEqual(["open", "against", "not_working", "not_done", "built_not_checked"].map((t) => can(t, "agent")), [true, true, true, true, true]);
  assert.deepEqual(["choice", "missed", "you"].map((t) => can(t, "agent")), [false, false, false]);
  assert.equal(can("not_done", "you"), false);
});
