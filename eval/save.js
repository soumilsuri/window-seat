import fs from "node:fs";
import path from "node:path";

let made = 0;
const uuid = () => `00000000-0000-4000-8000-${String(Date.now()).slice(-6)}${String(++made).padStart(6, "0")}`;

/** Saves a made-up job as a real chat file, the way that tool writes it. Returns the chat's id. */
export function saveJob(job, tool, home, project) {
  for (const [file, text] of Object.entries(job.files)) {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), text);
  }
  const clock = { t: Date.UTC(2027, 0, 1, 9) };
  return { "claude-code": claude, codex, antigravity, copilot, "grok-build": grokBuild }[tool](job.events, home, project, clock);
}

const put = (file, lines) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
};

function claude(events, home, project, clock) {
  const id = uuid(), folder = path.join(home, "projects", "made-up"), lines = [];
  const base = () => ({ uuid: uuid(), timestamp: new Date((clock.t += 1000)).toISOString(), cwd: project, isSidechain: false });
  const user = (content, more) => ({ type: "user", message: { role: "user", content }, ...base(), ...more });
  const tool = (out, name, input, content, more, bad = false) => {
    const call = uuid();
    out.push({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: call, name, input }] }, ...base() });
    return () => out.push(user([{ type: "tool_result", tool_use_id: call, content, is_error: bad }], { toolUseResult: more }));
  };
  const write = (list, out) => {
    for (const e of list) {
      if (e.user) out.push(user(e.user));
      else if (e.agent) out.push({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: e.agent }] }, ...base() });
      else if (e.edit) tool(out, e.before ? "Edit" : "Write", { file_path: path.join(project, e.edit), ...(e.before ? { old_string: e.before, new_string: e.after } : { content: e.after }) }, "ok")();
      else if (e.run) tool(out, "Bash", { command: e.run }, e.output, {}, !e.ok)();
      else if (e.ask) tool(out, "AskUserQuestion", { questions: [{ question: e.ask, options: [] }] }, "The user did not answer.", e.answer ? { answers: { [e.ask]: e.answer } } : {})();
      else if (e.shortened) out.push({ type: "system", subtype: "compact_boundary", ...base() });
      else if (e.helper) {
        const agentId = uuid().replace(/\D/g, ""), done = tool(out, "Agent", { prompt: e.helper }, "done", { agentId });
        const inner = [user(e.helper)];
        write(e.events, inner);
        put(path.join(folder, id, "subagents", `agent-${agentId}.jsonl`), inner);
        done();
      }
    }
  };
  write(events, lines);
  put(path.join(folder, `${id}.jsonl`), lines);
  return id;
}

function codex(events, home, project, clock, meta = {}) {
  const id = uuid();
  const line = (type, payload) => ({ timestamp: new Date((clock.t += 1000)).toISOString(), type, payload });
  const item = (i) => line("event_msg", { type: "item_completed", item: i });
  const said = (role, text) => line("response_item", { type: "message", role, content: [{ type: "input_text", text }] });
  const lines = [line("session_meta", { id, cwd: project, source: "cli", ...meta })];
  for (const e of events) {
    if (e.user) lines.push(said("user", e.user));
    else if (e.agent) lines.push(said("assistant", e.agent));
    else if (e.edit) {
      const signs = (t, s) => t.replace(/\n$/, "").split("\n").map((l) => s + l).join("\n");
      lines.push(item({ type: "FileChange", status: "completed", changes: { [path.join(project, e.edit)]: e.before ? { type: "update", unified_diff: `@@ -1 +1 @@\n${signs(e.before, "-")}\n${signs(e.after, "+")}\n` } : { type: "add", content: e.after } } }));
    } else if (e.run) lines.push(item({ type: "CommandExecution", status: e.ok ? "completed" : "failed", command: ["bash", "-lc", e.run], exit_code: e.ok ? 0 : 1, aggregated_output: e.output }));
    else if (e.ask) {
      const call = uuid();
      lines.push(line("response_item", { type: "function_call", name: "request_user_input", call_id: call, arguments: JSON.stringify({ questions: [{ id: "q", question: e.ask }] }) }));
      lines.push(line("response_item", { type: "function_call_output", call_id: call, output: JSON.stringify({ answers: e.answer ? { q: { answers: [e.answer] } } : {} }) }));
    } else if (e.shortened) lines.push(line("compacted", { message: "" }));
    else if (e.helper) {
      const inner = codex([{ user: "(hidden)" }, ...e.events], home, project, clock, { source: { subagent: {} } });
      lines.push(item({ type: "SubAgentActivity", kind: "started", agent_thread_id: inner }));
    }
  }
  put(path.join(home, "sessions", "2027", "01", "01", `rollout-2027-01-01T09-00-00-${id}.jsonl`), lines);
  return id;
}

function antigravity(events, home, project, clock) {
  const id = uuid(), lines = [];
  const step = (type, source, more) => lines.push({ step_index: lines.length, source, type, status: "DONE", created_at: new Date((clock.t += 1000)).toISOString(), ...more });
  const call = (name, args, type, content) => { step("PLANNER_RESPONSE", "MODEL", { tool_calls: [{ name, args }] }); step(type, "MODEL", { content: `Created At: x\nCompleted At: x\n\n${content}` }); };
  for (const e of events) {
    if (e.user) step("USER_INPUT", "USER_EXPLICIT", { content: `<USER_REQUEST>\n${e.user}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>` });
    else if (e.agent) step("PLANNER_RESPONSE", "MODEL", { content: e.agent });
    else if (e.edit) call(e.before ? "replace_file_content" : "write_to_file", { TargetFile: path.join(project, e.edit), ...(e.before ? { TargetContent: e.before, ReplacementContent: e.after } : { CodeContent: e.after }) }, "CODE_ACTION", "Edited.");
    else if (e.run) call("run_command", { CommandLine: e.run, Cwd: project }, "RUN_COMMAND", `The command exited with code ${e.ok ? 0 : 1}.\nOutput:\n${e.output}`);
    else if (e.ask) call("ask_question", { questions: [{ question: e.ask, options: [] }] }, "ASK_QUESTION", e.answer ? `A1: ${e.answer}` : "The user did not answer.");
    else if (e.shortened) step("CHECKPOINT", "SYSTEM", { content: "{{ CHECKPOINT 0 }}" });
  }
  put(path.join(home, "antigravity", "brain", id, ".system_generated", "logs", "transcript_full.jsonl"), lines);
  return id;
}

function copilot(events, home, project, clock) {
  const id = uuid(), lines = [];
  const add = (type, data, agentId) => lines.push({ id: uuid(), timestamp: new Date((clock.t += 1000)).toISOString(), parentId: null, ...(agentId ? { agentId } : {}), type, data });
  add("session.context_changed", { cwd: project });
  const write = (list, agentId) => {
    for (const e of list) {
      const toolCallId = uuid();
      const call = (toolName, args, content, success = true) => { add("tool.execution_start", { toolCallId, toolName, arguments: args }, agentId); add("tool.execution_complete", { toolCallId, success, result: { content } }, agentId); };
      if (e.user) add("user.message", { content: e.user }, agentId);
      else if (e.agent) add("assistant.message", { messageId: uuid(), content: e.agent }, agentId);
      else if (e.edit) call(e.before ? "edit" : "create", { path: path.join(project, e.edit), ...(e.before ? { old_str: e.before, new_str: e.after } : { file_text: e.after }) }, "ok");
      else if (e.run) call("bash", { command: e.run }, `${e.output}\n<exited with exit code ${e.ok ? 0 : 1}>`);
      else if (e.ask) call("ask_user", { question: e.ask }, e.answer ? `User responded: ${e.answer}` : "", Boolean(e.answer));
      else if (e.shortened) add("session.compaction_complete", { success: true });
      else if (e.helper) { add("tool.execution_start", { toolCallId, toolName: "task", arguments: { prompt: e.helper } }); write(e.events, `agent-${toolCallId}`); }
    }
  };
  write(events);
  put(path.join(home, "session-state", id, "events.jsonl"), lines);
  return id;
}

/** This tool saves no results, so what ran is known but not whether it passed. */
function grokBuild(events, home, project) {
  const id = uuid(), folder = path.join(home, "projects", project.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, ""), "agent-transcripts", id);
  const lines = (list, brief) => [...(brief ? [{ role: "user", message: { content: [{ type: "text", text: brief }] } }] : []), ...list.flatMap((e) => {
    const use = (name, input) => [{ role: "assistant", message: { content: [{ type: "tool_use", name, input }] } }];
    if (e.user) return [{ role: "user", message: { content: [{ type: "text", text: `<user_query>\n${e.user}\n</user_query>` }] } }];
    if (e.agent) return [{ role: "assistant", message: { content: [{ type: "text", text: e.agent }] } }];
    if (e.edit) return use(e.before ? "StrReplace" : "Write", { path: path.join(project, e.edit), ...(e.before ? { old_string: e.before, new_string: e.after } : { contents: e.after }) });
    if (e.run) return use("Shell", { command: e.run, working_directory: project });
    if (e.ask) return use("AskQuestion", { questions: [{ prompt: e.ask, options: [] }] });
    if (e.helper) { put(path.join(folder, "subagents", `${uuid()}.jsonl`), lines(e.events, e.helper)); return use("Task", { prompt: e.helper }); }
    return [];
  })];
  put(path.join(folder, `${id}.jsonl`), lines(events));
  return id;
}
