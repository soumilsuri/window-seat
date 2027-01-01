import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { buildJob } from "../eval/build.js";
import { jobs } from "../eval/jobs.js";
import { saveJob } from "../eval/save.js";
import { findFacts } from "../src/facts.js";
import { listSessions, readSession } from "../src/readers/index.js";
import { readExport } from "../src/readers/opencode.js";
import { oneTimeline } from "../src/session.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws facts "));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
const TOOLS = ["claude-code", "codex", "copilot", "antigravity"];

/** Step numbers and questions' options may differ between tools; what happened may not. */
const plain = (session) => JSON.parse(JSON.stringify({ facts: findFacts(session), said: session.messages, report: session.finalReport }, (k, v) => (k === "n" ? undefined : v)));

for (const job of jobs)
  test(`saved and read back, "${job.name}" gives exactly the same facts in every tool`, async () => {
    const project = path.join(root, job.name, "project");
    const expected = plain(buildJob(job, project));
    for (const tool of TOOLS) {
      // Antigravity doesn't save what helpers did.
      if (tool === "antigravity" && job.events.some((e) => e.helper)) continue;
      const home = (process.env.WINDOW_SEAT_CHATS = path.join(root, job.name, tool));
      const id = saveJob(job, tool, home, project);
      const [ref, ...more] = await listSessions({ tool, project });
      assert.deepEqual([ref.id, more.length], [id, 0]);
      assert.deepEqual(plain(await readSession(ref)), expected, tool);
    }
  });

for (const job of jobs.filter((j) => !j.events.some((e) => e.shortened)))
  test(`"${job.name}" in Grok Build gives the same words, edits and helpers, and says that results are missing`, async () => {
    const project = path.join(root, `grok-${job.name}`), expected = buildJob(job, project), want = findFacts(expected);
    process.env.WINDOW_SEAT_CHATS = path.join(root, job.name, "grok");
    saveJob(job, "grok-build", process.env.WINDOW_SEAT_CHATS, project);
    const s = await readSession((await listSessions({ tool: "grok-build", project }))[0]), f = findFacts(s);
    assert.deepEqual(s.messages.map((m) => m.text), expected.messages.map((m) => m.text));
    assert.deepEqual([f.edits.map((e) => e.file).sort(), f.helpers, f.newParts.map((p) => p.name)], [want.edits.map((e) => e.file).sort(), want.helpers, want.newParts.map((p) => p.name)]);
    assert.ok(f.checks.every((c) => !c.ok && c.unseen));
    assert.match(s.gaps.join(), /doesn't save the results of commands/);
  });

test("an OpenCode export gives the same facts, with its helper", async () => {
  const project = path.join(root, "oc"), time = { created: 1 };
  const tool = (name, input, metadata = {}, output = "") => ({ type: "tool", tool: name, state: { status: "completed", input, output, metadata } });
  const said = (role, ...parts) => ({ info: { role, time }, parts });
  const text = (t) => ({ type: "text", text: t });
  const child = { info: { id: "c", directory: project }, messages: [said("user", text("Tidy")), said("assistant", tool("edit", { filePath: path.join(project, "src/tax.js"), oldString: "a", newString: "b" }), text("Tidied."))] };
  const data = { info: { id: "p", directory: project }, messages: [
    said("user", text("Add a shop"), { type: "text", text: "a note", synthetic: true }),
    said("assistant", { type: "reasoning", text: "private" }, tool("write", { filePath: path.join(project, "src/a.js"), content: "one" }), tool("bash", { command: "npm test" }, { exit: 1, output: "1 failed" }), tool("question", { questions: [{ question: "Red?", options: [] }] }, { answers: [["Yes"]] }), tool("task", { prompt: "Tidy" }, { sessionId: "c" }), text("Done.")),
    said("user", { type: "compaction" }),
  ] };
  const s = oneTimeline(await readExport(data, { load: async () => child })), f = findFacts(s);
  assert.deepEqual(s.messages.map((m) => m.text), ["Add a shop", "Done."]);
  assert.deepEqual([f.edits.map((e) => e.file), f.lastCheckFailed, f.helpers, f.shortened, s.questions[0].answer, s.helpers[0].toldTo], [["src/a.js", "src/tax.js"], true, 1, 1, "Yes", "Tidy"]);
  assert.ok(!JSON.stringify(s).includes("private"));
});

test("Antigravity: cut values, background commands and results out of order", async () => {
  const chats = path.join(root, "agy"), project = path.join(root, "agy project"), dir = path.join(chats, "antigravity-ide/brain/x1/.system_generated/logs");
  fs.mkdirSync(dir, { recursive: true });
  const call = (name, args) => ({ type: "PLANNER_RESPONSE", source: "MODEL", status: "DONE", tool_calls: [{ name, args }] });
  const back = (type, content, more = {}) => ({ type, source: "MODEL", status: "DONE", content: `Created At: x\nCompleted At: x\n${content}`, ...more });
  const file = path.join(project, "a.js");
  fs.writeFileSync(path.join(dir, "transcript.jsonl"), [
    { type: "USER_INPUT", source: "USER_EXPLICIT", content: "<USER_REQUEST>go</USER_REQUEST>" },
    call("write_to_file", { TargetFile: JSON.stringify(file), Overwrite: "true", CodeContent: '"line one\\nline two <truncated 90 bytes>' }), back("CODE_ACTION", "Created"),
    call("list_dir", { DirectoryPath: JSON.stringify(project) }),
    call("run_command", { CommandLine: "npm test", Cwd: project }), back("RUN_COMMAND", "Running in the background with task id: t-9", { status: "RUNNING" }),
    call("run_command", { CommandLine: "npm run build", Cwd: project }), back("RUN_COMMAND", "The command exited with code 0."),
    { type: "SYSTEM_MESSAGE", source: "SYSTEM", content: "Task id: t-9 finished. It exited with code 1." },
    call("ask_question", { questions: [{ question: "Red?" }, { question: "Big?" }] }), back("ASK_QUESTION", "Q1: Red?\nA1: Yes\nQ2: Big?\nA2: No"),
  ].map((l) => JSON.stringify(l)).join("\n"));
  process.env.WINDOW_SEAT_CHATS = chats;
  const s = await readSession((await listSessions({ tool: "antigravity" }))[0]);
  assert.deepEqual(s.actions.filter((a) => a.kind === "edit").map((a) => [a.target, a.after.split("\n")[0]]), [[file, "line one"]]);
  assert.deepEqual(s.actions.filter((a) => a.kind === "command").map((a) => a.ok), [false, true]);
  assert.deepEqual(s.questions.map((q) => q.answer), ["Yes", "No"]);
  assert.match(s.gaps.join(), /cut some long texts/);
  assert.deepEqual(await listSessions({ tool: "antigravity", project: root }), []);
});
