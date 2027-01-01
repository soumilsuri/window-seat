import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MARK } from "../reviewer/prompts.js";
import { SessionBuilder } from "../session.js";
import { samePlace } from "../store.js";
import { brokenNote, newest, records, withoutTags } from "./files.js";

const home = () => path.join(process.env.WINDOW_SEAT_CHATS || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
const NOTES = ["system-reminder", "ide_opened_file", "ide_selection", "ide_diagnostics", "local-command-stdout", "local-command-stderr", "local-command-caveat", "command-message", "task-notification", "bash-input", "bash-stdout", "bash-stderr"];
const NOT_SAID = /^(?:\[Request interrupted|Tool loaded\.$|This session is being continued from a previous|Base directory for this skill:|Caveat:|Stop hook feedback:|<side-sessions-event|<ci-monitor-event|<cross-session-message|<teammate-message)/;
const SHELLS = new Set(["Bash", "PowerShell"]);
const EDITS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);
const HELPERS = new Set(["Agent", "Task"]);
const QUIET = new Set(["TodoWrite", "ToolSearch", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);

const textOf = (content) =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";

/** What the person typed, without the notes Claude Code adds around it. Empty when they typed nothing. */
export function personText(raw) {
  const command = raw.match(/<command-name>([^<]*)<\/command-name>/)?.[1];
  if (command) {
    const args = raw.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]?.trim();
    return args || /^\/?window-seat:/.test(command.trim()) ? `${command.trim()} ${args ?? ""}`.trim() : "";
  }
  const text = withoutTags(raw, ...NOTES);
  return NOT_SAID.test(text) ? "" : text;
}

function editOf(name, input, result) {
  if (name === "Write") return { before: result?.originalFile ?? "", after: input.content ?? "" };
  if (name === "NotebookEdit") return { before: result?.old_source ?? "", after: input.new_source ?? "" };
  const edits = input.edits ?? [input];
  return { before: edits.map((e) => e.old_string ?? "").join("\n"), after: edits.map((e) => e.new_string ?? "").join("\n") };
}

function addQuestions(b, input, result, text) {
  const answers = result?.answers ?? {};
  for (const q of input.questions ?? []) {
    const options = (q.options ?? []).map((o) => o.label).join(" / ");
    const answer = answers[q.question] ?? (typeof result === "string" || !text ? undefined : text.match(/said: ?([\s\S]+)/)?.[1]);
    b.question(options ? `${q.question} (${options})` : q.question, [answer].flat().filter(Boolean).join(", "));
  }
}

async function readFile(file, { top }) {
  const id = path.basename(file, ".jsonl");
  const earlier = top ? earlierChats(file) : [];
  const b = new SessionBuilder("claude-code", id);
  const waiting = new Map(), helpers = [], ids = new Map(), queued = new Set(), seen = new Set(), folders = new Map();
  let broken = 0, first = true, cwd;

  // A chat can go on in a new file. Then the first request is in the older one.
  const began = earlier.length ? firstTime(file) : null;
  for (const source of [...earlier, file])
  for await (const o of records(source, () => broken++)) {
    if (source !== file && !(o.timestamp < began)) continue;
    // History is sometimes written into the file again.
    if (o.uuid) { if (seen.has(o.uuid)) continue; seen.add(o.uuid); }
    if (o.timestamp) b.time(o.timestamp);
    if (o.hostSaysNotTyped) continue;
    if (o.cwd) { cwd = o.cwd; folders.set(cwd, (folders.get(cwd) ?? 0) + 1); }
    if (o.isSidechain && top) continue;

    if (o.type === "system" && o.subtype === "compact_boundary") { b.shortened(); continue; }
    if (o.type === "attachment" && o.attachment?.type === "queued_command") {
      // Something typed while the agent was busy. It can show up again as a normal message.
      if (o.attachment.commandMode === "prompt") say(textOf(o.attachment.prompt), true);
      continue;
    }
    if (o.type === "assistant") {
      if (o.isApiErrorMessage) continue;
      for (const block of o.message?.content ?? []) {
        if (block.type === "text") b.message("agent", block.text);
        else if (block.type === "tool_use") start(block);
      }
      continue;
    }
    if (o.type !== "user") continue;

    const content = o.message?.content;
    const results = Array.isArray(content) ? content.filter((c) => c.type === "tool_result") : [];
    for (const r of results) end(r, o.toolUseResult);
    if (o.isMeta || o.isCompactSummary) continue;
    if (!top && first && !results.length) { first = false; continue; } // A helper's first message is its brief.
    say(textOf(content));
  }

  function say(raw, whileBusy = false) {
    const text = personText(raw);
    if (!text) return;
    if (queued.delete(text)) return;
    if (whileBusy) queued.add(text);
    b.message("user", text);
  }

  function start({ id: call, name, input = {} }) {
    if (QUIET.has(name)) return;
    if (name === "AskUserQuestion") return void waiting.set(call, { name, input });
    if (HELPERS.has(name)) {
      const helper = b.helper(input.prompt ?? null);
      helpers.push(helper);
      return void waiting.set(call, { name, input, helper });
    }
    const action = SHELLS.has(name) ? b.action("command", input.command ?? "")
      : EDITS.has(name) ? b.action("edit", input.file_path ?? input.notebook_path ?? "", editOf(name, input))
      : b.action("other", `${name} ${JSON.stringify(input).slice(0, 400)}`);
    if (action.kind === "command") action.cwd = cwd;
    waiting.set(call, { name, input, action });
  }

  function end(result, more) {
    const call = waiting.get(result.tool_use_id);
    if (!call) return;
    waiting.delete(result.tool_use_id);
    const text = textOf(result.content);
    if (call.name === "AskUserQuestion") return addQuestions(b, call.input, more, text);
    if (call.helper) return void ids.set(call.helper, more?.agentId ?? text.match(/agentId:\s*(\w+)/)?.[1]);
    // Refusing an action can come with words, and those are the person's.
    if (result.is_error) say(text.match(/the user said:\s*([\s\S]+)/i)?.[1]?.split(/\n\nNote: /)[0] ?? "");
    // A command left running in the background hasn't passed anything yet.
    if (!call.input.run_in_background) call.action.ok = !result.is_error;
    if (call.action.kind === "edit") {
      if (call.name === "Write" && more?.originalFile) call.action.before = more.originalFile;
    } else call.action.output = text.slice(0, 20_000);
  }

  b.session.project = mainFolder(folders);
  for (const call of waiting.values()) {
    if (call.name === "AskUserQuestion") addQuestions(b, call.input);
  }
  if ([...waiting.values()].some((c) => c.action)) b.gap("The chat stops in the middle of an action, so the last step may be missing.");
  if (broken) b.gap(brokenNote(broken));

  if (top) await addHelpers(b, helpers.map((h) => [h, ids.get(h)]), path.join(path.dirname(file), id));
  return b.finish();
}

const quickText = (file) => { try { return fs.statSync(file).size < 400_000_000 ? fs.readFileSync(file, "utf8") : ""; } catch { return ""; } };

/** Older files of the same chat, oldest first. */
function earlierChats(file) {
  const ids = new Set();
  for (const [line] of quickText(file).matchAll(/^\{"type":"derived-from".*$/gm)) {
    try { for (const s of JSON.parse(line).sessions ?? []) if (s.type === "claude_code_session" && s.via === "compact") ids.add(s.id); } catch { /* cut off */ }
  }
  ids.delete(path.basename(file, ".jsonl"));
  return newest(home(), (n) => n.endsWith(".jsonl") && ids.has(n.slice(0, -6)), 1).map((f) => f.file).reverse();
}
/** When work in this file itself began, not counting steps copied over from an older file. */
const firstTime = (file) => quickText(file).match(/"compact_boundary"[^\n]*?"timestamp":"([^"]+)"/)?.[1] ?? quickText(file).match(/"timestamp":"([^"]+)"/)?.[1] ?? "";

/** The first and last part are enough to guess the folder. */
function edges(file) {
  const fd = fs.openSync(file, "r");
  try {
    const { size } = fs.fstatSync(fd), part = 131_072, a = Buffer.alloc(Math.min(part, size)), b = Buffer.alloc(Math.min(part, Math.max(0, size - part)));
    fs.readSync(fd, a, 0, a.length, 0);
    fs.readSync(fd, b, 0, b.length, size - b.length);
    return `${a}\n${b}`;
  } finally { fs.closeSync(fd); }
}

function foldersIn(file, quick = false) {
  const folders = new Map();
  for (const [, raw] of (quick ? edges(file) : quickText(file)).matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)) {
    try { const f = JSON.parse(raw); folders.set(f, (folders.get(f) ?? 0) + 1); } catch { /* cut off */ }
  }
  return folders;
}

/** A chat can move between folders. Take the one used most, or its parent if that was used a lot too. */
export function mainFolder(folders) {
  const [most, count] = [...folders].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  const under = (child, parent) => child.toLowerCase().startsWith(`${parent.toLowerCase().replace(/[\\/]$/, "")}${child.includes("\\") ? "\\" : "/"}`);
  return [...folders].filter(([f, n]) => under(most, f) && n > count / 10).sort((a, b) => a[0].length - b[0].length)[0]?.[0] ?? most;
}

async function addHelpers(b, started, folder) {
  const files = new Map(newest(folder, (n) => /^agent-.+\.jsonl$/.test(n)).map((f) => [path.basename(f.file, ".jsonl").slice(6), f.file]));
  for (const [h, id] of started) {
    const file = id && files.get(id);
    if (file) {
      files.delete(id);
      h.session = await readFile(file, { top: false });
    } else b.gap("A helper was started, but its saved chat wasn't found.");
  }
  // Started by a workflow or by another helper.
  for (const file of files.values()) {
    if (path.basename(file).startsWith("agent-acompact")) continue;
    b.helper(await firstWords(file), await readFile(file, { top: false }));
  }
  b.session.helpers = b.session.helpers.filter((h) => h.session);
}

async function firstWords(file) {
  for await (const o of records(file)) if (o.type === "user") return textOf(o.message?.content) || null;
  return null;
}

export default {
  id: "claude-code",
  name: "Claude Code",
  /** Newest chats first, with the first thing the person said. Our own reviews are left out. */
  async list({ limit = 20, project, since = 0, quick = false } = {}) {
    const found = [];
    const files = newest(home(), (name, full) => name.endsWith(".jsonl") && !name.startsWith("agent-") && path.dirname(path.dirname(full)) === home(), 1);
    for (const { file, at, size } of files) {
      if (found.length >= limit || at < since) break;
      const folders = foldersIn(file, quick);
      const all = [...folders.values()].reduce((a, b) => a + b, 0), main = mainFolder(folders);
      // Also listed under a folder it spent a good part of its time in.
      if (project && !(main && samePlace(main, project)) && ![...folders].some(([f, n]) => n > all / 10 && samePlace(f, project))) continue;
      const info = await peek(file);
      if (!info) continue;
      info.project = main;
      found.push({ tool: "claude-code", id: path.basename(file, ".jsonl"), file, at, size, ...info, helpersAt: newest(file.slice(0, -6), (n) => n.endsWith(".jsonl"))[0]?.at ?? 0 });
    }
    return found;
  },
  read: (ref) => readFile(ref.file, { top: true }),
};

async function peek(file) {
  let lines = 0;
  for await (const o of records(file)) {
    if (++lines > 400) break;
    if (o.type !== "user" || o.hostSaysNotTyped || o.isMeta || o.isCompactSummary || o.isSidechain) continue;
    const raw = textOf(o.message?.content);
    if (raw.startsWith(MARK)) return null;
    const title = personText(raw);
    if (title) return { title: title.replace(/\s+/g, " ").slice(0, 120) };
  }
  return null;
}
