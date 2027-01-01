import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { asActions } from "../actions/tool-calls.js";
import { MARK } from "../reviewer/prompts.js";
import { SessionBuilder } from "../session.js";
import { isInside } from "../store.js";
import { brokenNote, records } from "./files.js";

// Made from GitHub's documented events. The saved file itself isn't documented, so unknown events are skipped.
const home = () => process.env.WINDOW_SEAT_CHATS || process.env.COPILOT_HOME || path.join(os.homedir(), ".copilot");
const QUIET = /^(?:report_intent|update_todo|todo|think|task_complete|store_memory)/;

const sessions = () => {
  const dir = path.join(home(), "session-state");
  let ids = [];
  try { ids = fs.readdirSync(dir); } catch { /* not used here */ }
  return ids.flatMap((id) => {
    const file = path.join(dir, id, "events.jsonl");
    try { const s = fs.statSync(file); return [{ id, file, at: s.mtimeMs, size: s.size }]; } catch { return []; }
  }).sort((a, b) => b.at - a.at);
};

async function readFile({ file, id }) {
  const main = new SessionBuilder("copilot", id), helpers = new Map(), calls = new Map(), started = new Map();
  let broken = 0;
  // A helper's events are in the same file, marked with its id.
  const at = (agentId) => {
    if (!agentId) return main;
    if (!helpers.has(agentId)) {
      const b = new SessionBuilder("copilot", `${id}-${agentId}`);
      b.session.project = main.session.project;
      helpers.set(agentId, { b, helper: main.helper(started.get(agentId) ?? [...started.values()].at(helpers.size) ?? null) });
    }
    return helpers.get(agentId).b;
  };
  for await (const { type, data = {}, timestamp, agentId } of records(file, () => broken++)) {
    main.time(timestamp);
    const b = at(agentId);
    b.time(timestamp);
    if (/^session\.(?:start|resume|context_changed)$/.test(type)) main.session.project ||= data.cwd ?? data.context?.cwd ?? "";
    else if (type === "session.compaction_complete" && data.success !== false) b.shortened();
    else if (type === "user.message" && !agentId && !/^(?:system|skill|hook)/.test(data.source ?? "")) b.message("user", data.content);
    else if (type === "assistant.message") b.message("agent", data.content);
    else if (type === "tool.execution_start") start(b, data);
    else if (type === "tool.execution_complete") end(data);
  }

  function start(b, { toolCallId, toolName = "", arguments: input = {} }) {
    if (QUIET.test(toolName)) return;
    if (toolName === "task") return void started.set(toolCallId, input.prompt ?? null);
    if (/^ask_user/.test(toolName)) { b.question(input.question ?? ""); return void calls.set(toolCallId, { question: b.session.questions.at(-1) }); }
    const found = asActions({ name: toolName, input });
    const full = (f) => (path.isAbsolute(f) || /^[a-z]:/i.test(f) ? f : path.join(main.session.project, f));
    const actions = found.length ? found.map((a) => b.action(a.kind, a.kind === "edit" ? full(a.target) : a.target, a.kind === "edit" ? { before: a.before, after: a.after, ...(a.deleted ? { deleted: true } : {}) } : {}))
      : [b.action("other", `${toolName} ${JSON.stringify(input).slice(0, 400)}`)];
    calls.set(toolCallId, { actions });
  }
  function end({ toolCallId, success, result, error }) {
    const call = calls.get(toolCallId), text = result?.content ?? error?.message ?? "";
    if (call?.question && success && text) Object.assign(call.question, { answeredBy: "user", answer: text.replace(/^User (?:responded|selected|answered):\s*/i, "") });
    for (const a of call?.actions ?? []) {
      // The shell tool succeeds even when the command it ran failed, and says so in its text.
      a.ok = success && !/(?:exited? (?:with )?(?:exit )?code|exit code:?)\s*[1-9]/i.test(text.slice(-300));
      if (a.kind !== "edit") a.output = text.slice(0, 20_000);
    }
  }

  for (const { b, helper } of helpers.values()) helper.session = b.finish();
  if (broken) main.gap(brokenNote(broken));
  return main.finish();
}

export default {
  id: "copilot",
  name: "GitHub Copilot",
  async list({ limit = 20, project, since = 0 } = {}) {
    const found = [];
    for (const s of sessions()) {
      if (found.length >= limit || s.at < since) break;
      const chat = await readFile(s), title = chat.messages.find((m) => m.who === "user")?.text ?? "";
      if (!title || title.startsWith(MARK) || (project && !isInside(project, chat.project))) continue;
      found.push({ tool: "copilot", ...s, project: chat.project, title: title.replace(/\s+/g, " ").slice(0, 120) });
    }
    return found;
  },
  read: readFile,
};
