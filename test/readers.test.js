import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import zlib from "node:zlib";
import { findFacts } from "../src/facts.js";
import { mainFolder } from "../src/readers/claude-code.js";
import { readPatch } from "../src/readers/patch.js";
import { listSessions, readSession } from "../src/readers/index.js";
import { addShellWrites } from "../src/readers/shell-writes.js";
import { SessionBuilder } from "../src/session.js";
import { JOB, claudeChat, codexChat } from "./chats.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws read "));
const project = path.join(root, "my shop ünï");
let n = 0;
const fresh = (key) => (process.env[key] = path.join(root, `home-${++n}`));
before(() => { fresh("CLAUDE_CONFIG_DIR"); fresh("CODEX_HOME"); });
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

const claude = async (options) => {
  claudeChat(fresh("CLAUDE_CONFIG_DIR"), project, options);
  return readSession((await listSessions({ tool: "claude-code" }))[0]);
};
const codex = async (options) => {
  codexChat(fresh("CODEX_HOME"), project, options);
  return readSession((await listSessions({ tool: "codex" }))[0]);
};

test("the same job gives the same facts in Claude Code and in new and old Codex", async () => {
  const all = [await claude(), await codex(), await codex({ tidy: false })];
  for (const s of all) {
    const f = findFacts(s);
    assert.deepEqual(s.messages.map((m) => [m.who, m.text]), [["user", JOB.asked], ["agent", JOB.report]]);
    assert.equal(s.project, project);
    assert.equal(s.finalReport, JOB.report);
    assert.deepEqual(f.edits.map((e) => e.file), ["src/stock.js", "src/stock.js"]);
    assert.deepEqual(f.checks.map((c) => [c.command, c.ok]), [["npm test", true]]);
    assert.deepEqual(f.editedAfterCheck, ["src/stock.js"]);
    assert.match(s.actions.at(-1).after, /count < 10/);
    assert.ok(!JSON.stringify(s).includes("private thoughts"));
  }
});

test("compressed Codex chats are read", async () => {
  const { file } = codexChat(fresh("CODEX_HOME"), project);
  fs.writeFileSync(`${file}.zst`, zlib.zstdCompressSync(fs.readFileSync(file)));
  fs.rmSync(file);
  const s = await readSession((await listSessions({ tool: "codex" }))[0]);
  assert.equal(s.messages.length, 2);
});

test("questions, shortening and messages typed while the agent was busy", async () => {
  const s = await claude({ lines: (m) => [
    m.call("q1", "AskUserQuestion", { questions: [{ question: "Card or credit?", options: [{ label: "Card" }, { label: "Credit" }] }] }),
    m.result("q1", "The user doesn't want to answer", "User declined", true),
    m.call("q2", "AskUserQuestion", { questions: [{ question: "Which colour?", options: [] }] }),
    m.result("q2", "ok", { answers: { "Which colour?": "Blue" } }),
    { type: "system", subtype: "compact_boundary", ...m.base() },
    m.user("This session is being continued from a previous conversation...", { isCompactSummary: true }),
    { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: "Also make the button green" }, ...m.base() },
    { type: "attachment", attachment: { type: "queued_command", commandMode: "task-notification", prompt: "a task ended" }, ...m.base() },
    m.user("[Request interrupted by user]"),
    m.user("<command-name>/review</command-name><command-args>the cart</command-args>"),
  ] });
  assert.deepEqual(s.questions.map((q) => [q.text, q.answeredBy, q.answer]), [["Card or credit? (Card / Credit)", "nobody", undefined], ["Which colour?", "user", "Blue"]]);
  assert.equal(s.shortenedAt.length, 1);
  assert.deepEqual(s.messages.filter((m) => m.who === "user").map((m) => m.text), [JOB.asked, "Also make the button green", "/review the cart"]);
});

test("helpers are found with what each was told", async () => {
  const home = fresh("CLAUDE_CONFIG_DIR");
  const { file, make, write } = claudeChat(home, project, { lines: (m) => [
    m.call("h1", "Agent", { prompt: "Tidy the tax folder" }), m.result("h1", "done", { agentId: "abc123" }),
    m.call("h2", "Agent", { prompt: "Lost one" }), m.result("h2", "done", { agentId: "gone" }),
  ] });
  write(path.join(file.replace(".jsonl", ""), "subagents", "agent-abc123.jsonl"), [
    make.user("Tidy the tax folder"),
    make.call("x", "Edit", { file_path: path.join(project, "src/tax/rates.js"), old_string: "a", new_string: "b" }),
    make.result("x", "ok"),
    make.text("Tidied."),
  ]);
  const s = await readSession((await listSessions({ tool: "claude-code" }))[0]);
  assert.deepEqual(s.helpers.map((h) => [h.toldTo, h.session.finalReport, h.session.messages.length]), [["Tidy the tax folder", "Tidied.", 1]]);
  assert.ok(findFacts(s).edits.some((e) => e.file === "src/tax/rates.js"));
  assert.match(s.gaps.join(), /helper was started, but its saved chat wasn't found/);
});

test("a broken or still-running chat gives a note, never a crash", async () => {
  const s = await claude({ lines: (m) => ['{"type":"user","mess', m.call("open", "Bash", { command: "sleep 100" })] });
  assert.match(s.gaps.join(), /1 broken line/);
  assert.match(s.gaps.join(), /stops in the middle/);
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, "projects", "p", "22222222-0000-4000-8000-000000000000.jsonl"), "");
  assert.equal((await listSessions({ tool: "claude-code" })).length, 1);
});

test("our own reviews are never listed as jobs", async () => {
  const home = fresh("CLAUDE_CONFIG_DIR");
  const { write, make } = claudeChat(home, project);
  write(path.join(home, "projects", "p", "33333333-1111-4111-8111-111111111111.jsonl"), [make.user("WINDOW SEAT REVIEW\nYou are an independent reviewer.")]);
  assert.equal((await listSessions({ tool: "claude-code" })).length, 1);
});

test("chats that aren't in English come through unchanged", async () => {
  const s = await claude({ lines: (m) => [m.user("कृपया बटन को हरा करें। 请不要改动税率。")] });
  assert.ok(s.messages.some((m) => m.text === "कृपया बटन को हरा करें। 请不要改动税率。"));
});

test("files written by terminal commands count as edits", () => {
  const b = new SessionBuilder("claude-code", "s");
  b.session.project = "/work/shop";
  b.action("command", "cat > src/a.js <<'EOF'\nconst a = 1;\nEOF\nnpm test", { ok: true });
  b.action("command", "cat >> src/a.js <<'EOF'\nconst b = 2;\nEOF", { ok: true });
  b.action("command", "cd /work/shop/web && sed -i 's/a/b/' page.html", { ok: true });
  b.action("command", "python - <<'E'\nopen('x.txt','w').write('hi')\nE", { ok: true });
  b.action("command", "cat > $TMP/y <<'EOF'\nz\nEOF", { ok: true });
  const s = addShellWrites(b.finish());
  assert.deepEqual(s.actions.filter((a) => a.kind === "edit").map((a) => [a.target, a.before, a.after]), [
    ["/work/shop/src/a.js", "", "const a = 1;"],
    ["/work/shop/src/a.js", "const a = 1;", "const a = 1;\nconst b = 2;"],
    ["/work/shop/web/page.html", undefined, undefined],
  ]);
  assert.match(s.gaps.join(), /^1 command may have changed files/);
});

test("the main folder is the one used most, or its busy parent", () => {
  assert.equal(mainFolder(new Map([["/a", 2], ["/b/x", 50], ["/b", 30]])), "/b");
  assert.equal(mainFolder(new Map([["/b", 1], ["/b/x", 50]])), "/b/x");
  assert.equal(mainFolder(new Map()), "");
});

test("Codex patches with several files", () => {
  assert.deepEqual(readPatch("*** Begin Patch\n*** Add File: a.txt\n+one\n*** Delete File: b.txt\n*** Update File: c.txt\n@@\n same\n-old\n+new\n*** End Patch"), [
    { target: "a.txt", before: "", after: "one" },
    { target: "b.txt", before: "", after: "", deleted: true },
    { target: "c.txt", before: "same\nold", after: "same\nnew" },
  ]);
});

test("history that was written twice counts once, and kept steps stay in their place", async () => {
  const s = await claude({ lines: (m) => {
    const old = { ...m.call("k", "Bash", { command: "ls early" }), uuid: "u1" };
    const cut = { type: "system", subtype: "compact_boundary", uuid: "c1", ...m.base() };
    return [cut, old, { ...old }, { ...cut }];
  } });
  assert.equal(s.actions.filter((a) => a.target === "ls early").length, 1);
  assert.equal(s.shortenedAt.length, 1);
  assert.ok(s.actions.find((a) => a.target === "ls early").n < s.shortenedAt[0]);
});

test("the person's words are kept when they refuse, repeat themselves, or type while it works", async () => {
  const again = "Please do that again for the second page as well, thanks a lot";
  const s = await claude({ lines: (m) => [
    m.call("r", "Bash", { command: "drop db" }), m.result("r", "The tool use was rejected. the user said:\nnever touch the database", undefined, true),
    { type: "attachment", attachment: { type: "queued_command", commandMode: "prompt", prompt: [{ type: "text", text: "and hurry" }] }, ...m.base() }, m.user("and hurry"),
    m.user(again), m.text("Done."), m.user(again),
    { ...m.user("The app was quit while you were working."), hostSaysNotTyped: true },
  ] });
  assert.deepEqual(s.messages.filter((m) => m.who === "user").map((m) => m.text), [JOB.asked, "never touch the database", "and hurry", again, again]);
});

test("a check in the background or cut off hasn't passed", async () => {
  const s = await claude({ lines: (m) => [m.call("b", "Bash", { command: "npm test", run_in_background: true }), m.result("b", "Command running in background")] });
  const f = findFacts(s);
  assert.deepEqual([f.checks.at(-1).ok, f.lastCheckFailed, f.lastCheckUnseen], [false, false, true]);
});

test("a chat that goes on in a new file brings the first request along", async () => {
  const home = fresh("CLAUDE_CONFIG_DIR");
  const { make, write } = claudeChat(home, project);
  const id = "99999999-1111-4111-8111-111111111111";
  write(path.join(home, "projects", "p", `${id}.jsonl`), [
    { type: "derived-from", v: 1, sessionId: id, sessions: [{ type: "claude_code_session", id: "11111111-1111-4111-8111-111111111111", via: "compact" }] },
    { type: "system", subtype: "compact_boundary", ...make.base() }, make.user("Now the footer"),
  ]);
  const ref = (await listSessions({ tool: "claude-code" })).find((s) => s.id === id);
  assert.deepEqual((await readSession(ref)).messages.filter((m) => m.who === "user").map((m) => m.text), [JOB.asked, "Now the footer"]);
});

test("a Codex chat that was updated halfway keeps its old commands, once each", async () => {
  const { file } = codexChat(fresh("CODEX_HOME"), project);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const line = (type, payload) => JSON.stringify({ timestamp: "2027-01-01T09:00:02Z", type, payload });
  const code = (command) => `const r = await tools.shell_command({"command":${JSON.stringify(command)}});`;
  lines.splice(4, 0,
    line("response_item", { type: "custom_tool_call", name: "exec", call_id: "o1", input: code("npm run build") }),
    line("response_item", { type: "custom_tool_call_output", call_id: "o1", output: "ok" }));
  lines.push(
    line("response_item", { type: "function_call", name: "request_user_input_async", call_id: "q", arguments: JSON.stringify({ questions: [{ title: "Which colour?" }] }) }),
    line("response_item", { type: "function_call_output", call_id: "q", output: "asked" }),
    line("response_item", { type: "custom_tool_call", name: "exec", call_id: "o2", input: code("npm test") }),
    line("response_item", { type: "message", role: "user", content: [{ type: "input_text", text: `<send_user_message_question_reply>[{"question":"Which colour?","answer":"Blue"}]</send_user_message_question_reply>` }] }));
  fs.writeFileSync(file, lines.join("\n"));
  const s = await readSession((await listSessions({ tool: "codex" }))[0]);
  assert.deepEqual(s.actions.filter((a) => a.kind === "command").map((a) => a.target).sort(), ["npm run build", "npm test"]);
  assert.deepEqual(s.questions.map((q) => q.answer), ["Blue"]);
});

test("diff lines that look like headers are kept", async () => {
  const { sides } = await import("../src/readers/patch.js");
  assert.deepEqual(sides("--- a\n+++ b\n@@ -1 +1 @@\n--- old note\n+++count"), { before: "-- old note", after: "++count" });
});

test("a 'cd' after a write doesn't move it", () => {
  const b = new SessionBuilder("claude-code", "s");
  b.session.project = "/work/shop";
  b.action("command", "cat > a.js <<'E'\nx\nE\ncd backend && npm test", { ok: true });
  b.action("command", "cat > b.js <<'E'\nx\nE", { ok: true, cwd: "/work/shop/web" });
  assert.deepEqual(addShellWrites(b.finish()).actions.filter((a) => a.kind === "edit").map((a) => a.target), ["/work/shop/a.js", "/work/shop/web/b.js"]);
});

test("asking for a review isn't part of the work", async () => {
  const cli = 'node "/x/window-seat/src/cli.js" catchup';
  const plain = await claude({ lines: (m) => [m.text("All built."), m.user("catch me up"), m.call("s", "Skill", { skill: "window-seat:catchup" }), m.result("s", "ok"), m.call("c", "Bash", { command: cli }), m.result("c", "...")] });
  assert.equal(plain.finalReport, "All built.");
  assert.deepEqual(plain.messages.filter((m) => m.who === "user").map((m) => m.text), [JOB.asked]);
  const real = await claude({ lines: (m) => [m.user("window-seat should never store emails, which library fits?"), m.call("l", "Bash", { command: "npm view x" }), m.result("l", "ok")] });
  assert.equal(real.messages.filter((m) => m.who === "user").length, 2);
  const command = await claude({ lines: (m) => [m.text("All built."), m.user("<command-name>/window-seat:catchup</command-name>"), m.call("c", "Bash", { command: cli }), m.result("c", "...")] });
  assert.equal(command.finalReport, "All built.");
});
