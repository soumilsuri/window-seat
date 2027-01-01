import os from "node:os";
import path from "node:path";
import { MARK } from "../reviewer/prompts.js";
import { SessionBuilder } from "../session.js";
import { samePlace } from "../store.js";
import { readPatch, sides } from "./patch.js";
import { brokenNote, newest, records, withoutTags } from "./files.js";

const home = () => path.join(process.env.WINDOW_SEAT_CHATS || process.env.CODEX_HOME || path.join(os.homedir(), ".codex"));
const rollouts = () => ["sessions", "archived_sessions"].flatMap((d) => newest(path.join(home(), d), (n) => /^rollout-.+\.jsonl(?:\.zst)?$/.test(n)));
const idOf = (file) => path.basename(file).match(/([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl/)?.[1] ?? path.basename(file);
const QUIET = new Set(["update_plan", "wait", "sleep", "list_agents", "js_reset", "write_stdin"]);

const contentText = (content) => (Array.isArray(content) ? content.map((c) => c.text ?? "").join("\n") : String(content ?? ""));

/** What the person typed. Codex adds its own notes to messages with the same role. */
export function personText(payload) {
  const kinds = payload.internal_chat_message_metadata_passthrough?.content_item_kinds;
  const parts = payload.content ?? [];
  const mine = kinds?.length === parts.length ? parts.filter((_, i) => kinds[i] === "user.text") : parts;
  let text = contentText(mine).trim();
  const reply = text.match(/^<send_user_message_question_reply[^>]*>([\s\S]*?)<\/send_user_message_question_reply>/);
  if (reply) return reply[1].trim();
  // The desktop app and editor put open files first, then the request.
  const request = text.match(/## My request for Codex:\s*([\s\S]*)$/);
  if (request) text = request[1].trim();
  text = withoutTags(text, "environment_context", "in-app-browser-context", "user_instructions", "INSTRUCTIONS", "turn_aborted", "skill", "image");
  return /^(?:# AGENTS\.md instructions|<[a-z_ -]+>|<external_)/i.test(text) ? "" : text;
}

const shellText = (command) => {
  if (!Array.isArray(command)) return String(command ?? "");
  // ["pwsh.exe", "-Command", "real command"]
  return command.length > 2 && /^-(?:l?c|command)$/i.test(command[1]) ? command.slice(2).join(" ") : command.join(" ");
};

/** Newer versions run commands from a bit of JavaScript. The commands and patches are text inside it. */
function insideCode(code) {
  const text = (literal) => {
    try { return literal[0] === '"' ? JSON.parse(literal) : literal.slice(1, -1).replace(/\\n/g, "\n").replace(/\\(["'`\\$])/g, "$1"); } catch { return ""; }
  };
  const STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\[\s\S])*`/g;
  const patches = [...code.matchAll(STRING)].map((m) => text(m[0])).filter((t) => t.startsWith("*** Begin Patch"));
  const commands = [...code.matchAll(new RegExp(`\\b(?:command|cmd)["']?\\s*:\\s*(${STRING.source})`, "g"))].map((m) => text(m[1])).filter(Boolean);
  return { patches, commands: commands.length || patches.length ? commands : [code] };
}

async function readFile(file, { top, byId }) {
  const b = new SessionBuilder("codex", idOf(file));
  const calls = new Map(), helperIds = new Map();
  let broken = 0, lost = 0;
  // Newer versions also save tidy records of commands and edits. A chat can start in an old version and go on in a new one.
  const tidy = { CommandExecution: [], FileChange: [] }, outputs = new Map();
  let asked = [];
  const all = [];
  for await (const o of records(file, () => broken++)) {
    if (o.payload?.type === "item_completed") tidy[o.payload.item?.type]?.push(all.length);
    if (/_call_output$/.test(o.payload?.type)) outputs.set(o.payload.call_id, all.length);
    all.push(o);
  }
  let at = -1;
  /** Is this raw call already told by a tidy record? Yes once those have started, or if one came with it. */
  const told = (kind, call) => tidy[kind].length > 0 && (tidy[kind][0] < at || tidy[kind].some((i) => i > at && i <= (outputs.get(call) ?? at)));

  for (const { type, payload: p = {}, timestamp } of all) {
    at++;
    if (timestamp) b.time(timestamp);
    if (type === "session_meta") b.session.project ||= p.cwd ?? "";
    else if (type === "compacted") b.shortened();
    else if (type === "event_msg" && p.type === "item_completed") item(p.item);
    else if (type === "response_item") response(p);
  }

  function item(i) {
    if (i.type === "CommandExecution")
      b.action("command", shellText(i.command), { ok: i.exit_code == null ? i.status !== "failed" : i.exit_code === 0, output: (i.aggregated_output ?? "").slice(0, 20_000) });
    else if (i.type === "FileChange") {
      for (const [target, c] of Object.entries(i.changes ?? {}))
        b.action("edit", target, { ok: i.status === "completed", ...(c.type === "add" ? { before: "", after: c.content } : c.type === "delete" ? { before: c.content, after: "", deleted: true } : sides(c.unified_diff)) });
    } else if (i.type === "McpToolCall") b.action("other", `${i.server ?? ""} ${i.tool ?? ""} ${JSON.stringify(i.arguments ?? {}).slice(0, 400)}`.trim(), { ok: i.status !== "failed" });
    else if (i.type === "WebSearch") b.action("other", `web search ${i.query ?? ""}`, { ok: true });
    else if (i.type === "SubAgentActivity" && i.kind === "started" && !helperIds.has(i.agent_thread_id)) helperIds.set(i.agent_thread_id, b.helper(null));
  }

  function response(p) {
    if (p.type === "message") {
      if (p.role === "user") { if (!lateAnswer(p)) b.message("user", personText(p)); }
      else if (p.role === "assistant") b.message("agent", contentText(p.content));
      return;
    }
    if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
      const call = calls.get(p.call_id);
      const text = typeof p.output === "string" ? p.output : contentText(p.output);
      if (call?.asked) for (const q of call.asked) b.question(q.question ?? q.title ?? "", answerIn(text, q));
      if (call?.asked && call.later) asked.push(...b.session.questions.slice(-call.asked.length));
      if (call?.action) {
        call.action.output = text.slice(0, 20_000);
        call.action.ok = !/^(?:Exit code: [1-9]|Process exited with code [1-9]|.*failed to )/m.test(text.slice(0, 400));
      }
      return;
    }
    if (p.type !== "function_call" && p.type !== "custom_tool_call") return;
    const raw = p.arguments ?? p.input ?? "";
    let args = {};
    try { args = JSON.parse(raw); } catch { /* a patch or code, not JSON */ }
    if (/^request_user_input/.test(p.name)) calls.set(p.call_id, { asked: args.questions ?? [], later: /_async$/.test(p.name) });
    else if (QUIET.has(p.name)) return;
    else {
      const { commands, patches } = p.name === "exec" ? insideCode(raw)
        : /^\*\*\* Begin Patch/.test(args.input ?? raw) ? { commands: [], patches: [args.input ?? raw] }
        : { commands: [args.command ?? args.cmd].filter(Boolean).map(shellText), patches: [] };
      if (!told("CommandExecution", p.call_id))
        for (const command of commands) calls.set(p.call_id, { action: b.action("command", command) });
      if (!told("FileChange", p.call_id))
        for (const patch of [...patches, ...commands.flatMap((c) => c.match(/\*\*\* Begin Patch[\s\S]*?\*\*\* End Patch/) ?? [])])
          for (const e of readPatch(patch)) b.action("edit", absolute(e.target), { ...e, target: absolute(e.target), ok: true });
    }
  }

  /** Questions asked on the side are answered in a later message. */
  function lateAnswer(p) {
    const reply = contentText(p.content).match(/<send_user_message_question_reply[^>]*>([\s\S]*?)<\/send_user_message_question_reply>/)?.[1];
    if (!reply) return false;
    let answers;
    try { answers = [JSON.parse(reply)].flat(); } catch { return false; }
    for (const a of answers) {
      const q = asked.find((x) => x.text === a.question && x.answeredBy === "nobody");
      if (q && a.answer) Object.assign(q, { answeredBy: "user", answer: String(a.answer) });
      else if (a.answer) b.message("user", String(a.answer));
    }
    return true;
  }

  function absolute(f) {
    return path.isAbsolute(f) || /^[a-z]:/i.test(f) ? f : path.join(b.session.project, f);
  }

  if (broken) b.gap(brokenNote(broken));
  if (top)
    for (const [id, helper] of helperIds) {
      const file = byId().get(id);
      if (file) helper.session = await readFile(file, { top: false });
      else lost++;
    }
  b.session.helpers = b.session.helpers.filter((h) => h.session);
  if (helperIds.size && top) b.gap("Codex hides what helpers were told, so we can't compare it with your words.");
  if (lost) b.gap(`${lost} ${lost === 1 ? "helper's chat" : "helpers' chats"} couldn't be found.`);
  return b.finish();
}

function answerIn(text, q) {
  try {
    const all = JSON.parse(text).answers ?? {};
    const a = all[q.id] ?? all[q.question] ?? Object.values(all)[0];
    return [a?.answers ?? a].flat().filter((x) => typeof x === "string").join(", ");
  } catch {
    return "";
  }
}

export default {
  id: "codex",
  name: "Codex",
  async list({ limit = 20, project, since = 0 } = {}) {
    const found = [];
    for (const { file, at, size } of rollouts().sort((a, b) => b.at - a.at)) {
      if (found.length >= limit || at < since) break;
      const info = await peek(file);
      if (!info || (project && !(info.project && samePlace(info.project, project)))) continue;
      found.push({ tool: "codex", id: idOf(file), file, at, size, ...info });
    }
    return found;
  },
  read(ref) {
    let map;
    const byId = () => (map ??= new Map(rollouts().map((f) => [idOf(f.file), f.file])));
    return readFile(ref.file, { top: true, byId });
  },
};

/** Helpers and Codex's own safety reviews are saved as separate chats; they aren't jobs. */
async function peek(file) {
  let project = "", lines = 0;
  for await (const { type, payload: p = {} } of records(file)) {
    if (type === "session_meta") {
      if (typeof p.source === "object" || /subagent|guardian/.test(p.thread_source ?? "")) return null;
      project = p.cwd ?? "";
    }
    if (++lines > 200) break;
    if (type !== "response_item" || p.type !== "message" || p.role !== "user") continue;
    const title = personText(p);
    if (title.startsWith(MARK)) return null;
    if (title) return { project, title: title.replace(/\s+/g, " ").slice(0, 120) };
  }
  return null;
}
