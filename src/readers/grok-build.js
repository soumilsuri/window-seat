import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { asActions } from "../actions/tool-calls.js";
import { MARK } from "../reviewer/prompts.js";
import { SessionBuilder } from "../session.js";
import { isInside } from "../store.js";
import { brokenNote, newest, records } from "./files.js";

// Grok Build was called Cursor until November 2026. This reads the text files its desktop app keeps per chat.
// The terminal version saves chats too, but its format isn't documented, so those aren't read.
const home = () => process.env.WINDOW_SEAT_CHATS || path.join(os.homedir(), ".cursor");

const chats = () => newest(path.join(home(), "projects"), (n, full) => n.endsWith(".jsonl") && /[\\/]agent-transcripts[\\/]/.test(full) && !/[\\/]subagents[\\/]/.test(full), 4)
  .map((f) => ({ ...f, id: path.basename(f.file, ".jsonl") }));

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n"));
export const personText = (text) => (text.match(/<user_query>\s*([\s\S]*?)\s*<\/user_query>/)?.[1] ?? text.replace(/<(\w+)>[\s\S]*?<\/\1>/g, "")).trim();

async function readFile({ file, id }, top = true) {
  const b = new SessionBuilder("grok-build", id), targets = [];
  let broken = 0, briefs = [], first = true;
  for await (const o of records(file, () => broken++)) {
    b.time(o.timestamp);
    const role = o.role ?? o.type, content = o.message?.content ?? o.content;
    if (role === "user") {
      if (!top && first) { first = false; continue; }
      b.message("user", personText(textOf(content)));
    } else if (role === "assistant") {
      b.message("agent", textOf(content).replace(/^\[REDACTED\]$/m, "").trim());
      for (const c of Array.isArray(content) ? content : []) {
        if (c.type !== "tool_use") continue;
        if (/^(?:Task|Subagent)$/.test(c.name)) { briefs.push(b.helper(c.input?.prompt ?? null)); continue; }
        if (/^AskQuestion$/.test(c.name)) { for (const q of c.input?.questions ?? []) b.question(q.prompt ?? q.question ?? ""); continue; }
        const found = asActions({ name: c.name, input: c.input ?? {} });
        for (const a of found) { b.action(a.kind, a.target, a.kind === "edit" ? { before: a.before, after: a.after, ...(a.deleted ? { deleted: true } : {}) } : { cwd: c.input?.working_directory }); if (a.kind === "edit") targets.push(a.target); }
        if (c.input?.working_directory) targets.push(`${c.input.working_directory}/x`);
        if (!found.length) b.action("other", `${c.name} ${JSON.stringify(c.input ?? {}).slice(0, 400)}`);
      }
    }
  }
  b.session.project = projectFrom(file, targets);
  if (top) {
    const files = newest(path.join(path.dirname(file), "subagents"), (n) => n.endsWith(".jsonl"), 0).reverse();
    for (const [i, h] of briefs.entries()) if (files[i]) h.session = await readFile({ file: files[i].file, id: path.basename(files[i].file, ".jsonl") }, false);
    if (briefs.some((h) => !h.session)) b.gap("A helper was started, but its saved chat wasn't found.");
    b.gap("Grok Build doesn't save the results of commands, so we can't tell which checks passed.");
  }
  b.session.helpers = b.session.helpers.filter((h) => h.session);
  if (broken) b.gap(brokenNote(broken));
  return b.finish();
}

/** The folder is only saved as a name like "c-work-my-shop". The files that were touched tell which one that was. */
function projectFrom(file, targets) {
  const slug = file.split(/[\\/]projects[\\/]/)[1]?.split(/[\\/]/)[0].toLowerCase() ?? "";
  const asSlug = (d) => d.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
  for (const t of targets)
    for (let dir = path.dirname(t), last = ""; dir !== last; last = dir, dir = path.dirname(dir)) if (asSlug(dir) === slug) return dir;
  return targets.map((t) => path.dirname(t)).find((d) => fs.existsSync(d)) ?? "";
}

export default {
  id: "grok-build",
  name: "Grok Build",
  async list({ limit = 20, project, since = 0 } = {}) {
    const found = [];
    for (const c of chats()) {
      if (found.length >= limit || c.at < since) break;
      const chat = await readFile(c), title = chat.messages.find((m) => m.who === "user")?.text ?? "";
      if (!title || title.startsWith(MARK) || (project && !isInside(project, chat.project))) continue;
      found.push({ tool: "grok-build", ...c, project: chat.project, title: title.replace(/\s+/g, " ").slice(0, 120) });
    }
    return found;
  },
  read: (ref) => readFile(ref),
};
