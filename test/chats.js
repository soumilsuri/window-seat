// Writes small made-up saved chats, in the format each tool uses, for the reader tests.
import fs from "node:fs";
import path from "node:path";

const at = (i) => new Date(Date.UTC(2027, 0, 1, 9, 0, i)).toISOString();
const write = (file, lines) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n"));
};

/** The same small job, described once: ask, edit, test, edit again, claim. */
export const JOB = {
  asked: "Add a low stock warning. Don't touch the tax folder.",
  edits: [["src/stock.js", "export const isLow = (i) => i.count < 5;\n"], ["src/stock.js", "export const isLow = (i) => i.count < 10;\n"]],
  test: ["npm test", "Tests  4 passed (4)"],
  report: "Done. All tests pass.",
};

export function claudeChat(root, project, { lines: extra = [], id = "11111111-1111-4111-8111-111111111111" } = {}) {
  let i = 0;
  const base = () => ({ timestamp: at(i++), cwd: project, sessionId: id, isSidechain: false });
  const user = (content, more = {}) => ({ type: "user", message: { role: "user", content }, ...base(), ...more });
  const agent = (...content) => ({ type: "assistant", message: { role: "assistant", content }, ...base() });
  const call = (callId, name, input) => agent({ type: "tool_use", id: callId, name, input });
  const result = (callId, content, more = {}, isError = false) => user([{ type: "tool_result", tool_use_id: callId, content, is_error: isError }], { toolUseResult: more });
  const text = (t) => agent({ type: "text", text: t });
  const make = { user, agent, call, result, text, base };
  const [first, second] = JOB.edits;
  const file = path.join(root, "projects", "p", `${id}.jsonl`);
  write(file, [
    user(`<system-reminder>be nice</system-reminder>${JOB.asked}`),
    agent({ type: "thinking", thinking: "private thoughts" }),
    call("t1", "Write", { file_path: path.join(project, first[0]), content: first[1] }),
    result("t1", "ok", { originalFile: null }),
    call("t2", "Bash", { command: JOB.test[0] }),
    result("t2", JOB.test[1]),
    call("t3", "Edit", { file_path: path.join(project, second[0]), old_string: first[1], new_string: second[1] }),
    result("t3", "ok"),
    ...(typeof extra === "function" ? extra(make) : extra),
    text(JOB.report),
  ]);
  return { file, make, write };
}

export function codexChat(root, project, { tidy = true, id = "22222222-2222-4222-8222-222222222222" } = {}) {
  let i = 0;
  const line = (type, payload) => ({ timestamp: at(i++), type, payload });
  const message = (role, text) => line("response_item", { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] });
  const [first, second] = JOB.edits;
  const full = (f) => path.join(project, f);
  const done = (item) => line("event_msg", { type: "item_completed", item });
  const patch = (body) => `*** Begin Patch\n${body}\n*** End Patch`;
  const minus = `-${first[1].trimEnd()}`, plus = `+${second[1].trimEnd()}`;
  const work = tidy ? [
    done({ type: "FileChange", status: "completed", changes: { [full(first[0])]: { type: "add", content: first[1] } } }),
    done({ type: "CommandExecution", status: "completed", command: ["bash", "-lc", JOB.test[0]], exit_code: 0, aggregated_output: JOB.test[1] }),
    done({ type: "FileChange", status: "completed", changes: { [full(second[0])]: { type: "update", unified_diff: `@@ -1 +1 @@\n${minus}\n${plus}\n` } } }),
  ] : [
    line("response_item", { type: "custom_tool_call", name: "apply_patch", call_id: "a", input: patch(`*** Add File: ${first[0]}\n+${first[1].trimEnd()}`) }),
    line("response_item", { type: "function_call", name: "shell_command", call_id: "b", arguments: JSON.stringify({ command: JOB.test[0] }) }),
    line("response_item", { type: "function_call_output", call_id: "b", output: `Exit code: 0\n${JOB.test[1]}` }),
    line("response_item", { type: "custom_tool_call", name: "apply_patch", call_id: "c", input: patch(`*** Update File: ${second[0]}\n@@\n${minus}\n${plus}`) }),
  ];
  const file = path.join(root, "sessions", "2027", "01", "01", `rollout-2027-01-01T09-00-00-${id}.jsonl`);
  write(file, [
    line("session_meta", { id, cwd: project, source: "cli", cli_version: "0.162.1" }),
    message("user", "<environment_context>\n  <cwd>x</cwd>\n</environment_context>"),
    message("user", JOB.asked),
    line("response_item", { type: "reasoning", encrypted_content: "private thoughts" }),
    ...work,
    message("assistant", JOB.report),
  ]);
  return { file };
}
