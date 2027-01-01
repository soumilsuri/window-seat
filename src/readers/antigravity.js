import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MARK } from "../reviewer/prompts.js";
import { SessionBuilder } from "../session.js";
import { samePlace } from "../store.js";
import { mainFolder } from "./claude-code.js";
import { brokenNote, newest, records } from "./files.js";

const home = () => process.env.WINDOW_SEAT_CHATS || path.join(os.homedir(), ".gemini");
const APPS = ["antigravity", "antigravity-cli", "antigravity-ide"];
const RESULT = /^(?:RUN_COMMAND|CODE_ACTION|VIEW_FILE|LIST_DIRECTORY|GREP_SEARCH|READ_URL_CONTENT|SEARCH_WEB|GENERATE_IMAGE|BROWSER_SUBAGENT|ASK_QUESTION|GENERIC|INVOKE_SUBAGENT)$/;
const FITS = { RUN_COMMAND: "command", CODE_ACTION: "edit", ASK_QUESTION: "question" };
const QUIET = new Set(["schedule", "manage_task", "list_permissions", "list_resources"]);

const chats = () => {
  const byId = new Map();
  for (const app of APPS)
    for (const f of newest(path.join(home(), app, "brain"), (n) => /^transcript(?:_full)?\.jsonl$/.test(n), 3)) {
      const id = f.file.split(path.sep).at(-4);
      // The full file has long texts that the short one cuts.
      if (!byId.has(id) || f.file.endsWith("_full.jsonl")) byId.set(id, { ...f, id });
    }
  return [...byId.values()].sort((a, b) => b.at - a.at);
};

/** Older versions saved every value as JSON text. Newer ones don't, and there a file's own content can look like JSON. */
function plain(args) {
  const key = ["TargetFile", "CommandLine", "Cwd", "AbsolutePath", "DirectoryPath", "SearchPath"].find((k) => k in args);
  const texts = Object.values(args).every((v) => typeof v === "string");
  if (!texts || !(key ? /^"/.test(args[key]) && !/^"[^"]*"\s+\S/.test(args[key]) : Object.values(args).every((v) => /^(?:["[{]|true$|false$|-?\d+$)/.test(v)))) return args;
  // A value that was cut off can't be read as JSON any more, but its quotes still have to go.
  const open = (v) => { try { return JSON.parse(v); } catch { return v[0] === '"' ? v.slice(1).replace(/"$/, "").replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\(["\\/])/g, "$1") : v; } };
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, open(v)]));
}
const asPath = (p) => { try { return p?.startsWith("file:") ? fileURLToPath(p) : p ?? ""; } catch { return p; } };

export const personText = (content) => (content?.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)?.[1] ?? "").replace(/\r\n/g, "\n").trim();

async function readFile({ file, id }) {
  const b = new SessionBuilder("antigravity", id);
  const own = path.dirname(path.dirname(path.dirname(file))); // Its own notes and plans live here.
  const folders = new Map(), waiting = [], background = new Map();
  let broken = 0, cut = 0, helped = false;
  for await (const o of records(file, () => broken++)) {
    b.time(o.created_at);
    if (o.truncated_fields?.length || /<truncated \d+ bytes>/.test(JSON.stringify(o.tool_calls ?? ""))) cut++;
    const task = String(o.content ?? "").match(/task id:?\s*"?([\w./-]+)/i)?.[1];
    if (task && background.has(task) && o.type !== "RUN_COMMAND") later(background.get(task), String(o.content), () => background.delete(task));
    if (o.type === "USER_INPUT") b.message("user", personText(o.content));
    else if (o.type === "CHECKPOINT") b.shortened();
    else if (o.type === "PLANNER_RESPONSE") {
      b.message("agent", o.content);
      for (const c of o.tool_calls ?? []) start(c);
    } else if (RESULT.test(o.type) && o.source !== "USER_EXPLICIT") end(take(o.type), o);
    else if (o.type === "ERROR_MESSAGE") end(waiting.shift(), { ...o, status: "ERROR", content: o.error });
  }

  /** Results come in order, but some calls never get one. */
  function take(type) {
    const want = FITS[type], at = waiting.findIndex((w) => (want ? w.is === want : !w.is));
    return at < 0 ? undefined : waiting.splice(0, at + 1).at(-1);
  }
  /** A command that went on in the background tells how it ended later. */
  function later(action, text, done) {
    const code = text.match(/exit(?:ed)?(?: with)?(?: exit)? code:?\s*(\d+)/i)?.[1];
    if (code == null && !/\b(?:completed|finished) successfully|\bstatus:?\s*(?:completed|done|failed|error)/i.test(text)) return;
    action.ok = code == null ? !/failed|error/i.test(text) : code === "0";
    action.output = text.slice(0, 20_000);
    done();
  }

  function start({ name, args = {} }) {
    const a = plain(args);
    if (name === "run_command") {
      const cwd = asPath(a.Cwd);
      if (cwd) folders.set(cwd, (folders.get(cwd) ?? 0) + 1);
      waiting.push({ is: "command", action: b.action("command", String(a.CommandLine ?? ""), { cwd: cwd || undefined }) });
    } else if (/^(?:write_to_file|write_file|replace_file_content|multi_replace_file_content|edit_file)$/.test(name)) {
      const target = asPath(a.TargetFile ?? a.AbsolutePath ?? a.Path);
      if (!path.relative(own, target).startsWith("..") && !path.isAbsolute(path.relative(own, target))) return void waiting.push({ is: "edit" });
      const parts = Array.isArray(a.ReplacementChunks) ? a.ReplacementChunks : [a];
      waiting.push({ is: "edit", action: b.action("edit", target, name.startsWith("write") ? { before: "", after: String(a.CodeContent ?? a.Content ?? "") }
        : { before: parts.map((p) => p.TargetContent ?? p.Target ?? "").join("\n"), after: parts.map((p) => p.ReplacementContent ?? p.Replacement ?? "").join("\n") }) });
    } else if (name === "ask_question") waiting.push({ is: "question", questions: (a.questions ?? []).map((q) => (b.question(q.options?.length ? `${q.question} (${q.options.join(" / ")})` : q.question), b.session.questions.at(-1))) });
    else {
      if (/subagent/.test(name)) helped = true;
      waiting.push(QUIET.has(name) ? {} : { action: b.action("other", `${name} ${JSON.stringify(a).slice(0, 400)}`) });
    }
  }

  function end(call, o) {
    if (!call) return;
    const text = String(o.content ?? "").replace(/^\s*Created At:.*\n(?:\s*Completed At:.*\n)?\s*/, "");
    if (call.questions) {
      call.questions.forEach((q, i) => {
        const answer = text.match(new RegExp(`^\\s*A${i + 1}:\\s*(.+)$`, "m"))?.[1] ?? (call.questions.length === 1 ? text.match(/^\s*Answer:\s*(.+)$/m)?.[1] : null);
        if (answer && !/^(?:\(?no answer|skipped|dismissed)/i.test(answer)) Object.assign(q, { answeredBy: "user", answer: answer.trim() });
      });
      return;
    }
    if (!call.action) return;
    const code = o.exit_code ?? text.match(/exited with (?:exit )?code:? (\d+)/i)?.[1] ?? text.match(/exit code:? (\d+)/i)?.[1];
    const failed = o.status === "ERROR" || (code != null ? Number(code) !== 0 : /^\s*The command failed/im.test(text));
    const running = code == null && (o.status === "RUNNING" || /running (?:in|as) (?:the |a )?background|still running/i.test(text));
    call.action.ok = failed ? false : running ? undefined : true;
    const task = running && text.match(/task id:?\s*"?([\w./-]+)/i)?.[1];
    if (task) background.set(task, call.action);
    if (call.action.kind !== "edit") call.action.output = text.slice(0, 20_000);
  }

  b.session.project = mainFolder(folders) || projectOf(b.session.actions);
  if (broken) b.gap(brokenNote(broken));
  if (cut) b.gap("Antigravity cut some long texts when it saved this chat.");
  if (helped) b.gap("A helper was used, and Antigravity doesn't save what it did in this chat.");
  return b.finish();
}

/** Without any command, the closest folder that looks like a project. */
function projectOf(actions) {
  for (const a of actions) {
    if (a.kind !== "edit") continue;
    for (let dir = path.dirname(a.target), up = ""; dir !== up; up = dir, dir = path.dirname(dir))
      if ([".git", "package.json", "pyproject.toml", "Cargo.toml", "go.mod"].some((f) => fs.existsSync(path.join(dir, f)))) return dir;
    return path.dirname(a.target);
  }
  return "";
}

export default {
  id: "antigravity",
  name: "Antigravity",
  async list({ limit = 20, project, since = 0 } = {}) {
    const found = [];
    for (const chat of chats()) {
      if (found.length >= limit || chat.at < since) break;
      const s = await readFile(chat);
      const title = s.messages.find((m) => m.who === "user")?.text ?? "";
      if (!title || title.startsWith(MARK) || (project && !(s.project && samePlace(s.project, project)))) continue;
      found.push({ tool: "antigravity", id: chat.id, file: chat.file, at: chat.at, size: chat.size, project: s.project, title: title.replace(/\s+/g, " ").slice(0, 120) });
    }
    return found;
  },
  read: (ref) => readFile(ref),
};
