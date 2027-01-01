import path from "node:path";
import { MARK } from "../reviewer/prompts.js";
import { findCommand, runTool } from "../reviewer/run-tool.js";
import { SessionBuilder } from "../session.js";
import { samePlace } from "../store.js";
import { readPatch } from "./patch.js";

const QUIET = new Set(["todowrite", "todoread", "invalid"]);
const json = (text) => { try { return JSON.parse(text.slice(Math.max(0, text.search(/[[{]/)))); } catch { return null; } };

/** OpenCode keeps chats in a database, so we ask its own export command. Version 2 renamed that command. */
async function ask(...ways) {
  for (const args of ways) {
    const r = await runTool("opencode", args, { timeoutMs: 60_000 });
    const found = r.code === 0 && json(r.out);
    if (found) return found;
  }
  return null;
}
const exported = (id) => ask(["export", id], ["session", "export", id]);

/** What was typed, without the notes OpenCode adds. */
const typed = (m) => m.parts.filter((p) => p.type === "text" && !p.synthetic && !p.ignored).map((p) => p.text).join("\n").trim();

export async function readExport(data, { load = exported, top = true, seen = new Set() } = {}) {
  const { info, messages } = data;
  const b = new SessionBuilder("opencode", info.id);
  b.session.project = info.directory ?? "";
  let lost = 0;
  for (const m of messages) {
    b.time(m.info.time?.created);
    if (m.info.role === "user") {
      if (m.parts.some((p) => p.type === "compaction")) b.shortened();
      else if (top) b.message("user", typed(m));
      continue;
    }
    if (m.info.summary) continue; // The text a long chat was shortened to.
    for (const p of m.parts) {
      if (p.type === "text" && !p.synthetic) b.message("agent", p.text);
      if (p.type !== "tool" || QUIET.has(p.tool)) continue;
      const { status, input = {}, output = "", metadata = {} } = p.state ?? {};
      b.time(p.state?.time?.start);
      const ok = status === "completed" ? true : status === "error" ? false : undefined;
      if (p.tool === "bash") b.action("command", input.command ?? "", { ok: metadata.exit == null ? ok : metadata.exit === 0, output: String(metadata.output ?? output).slice(0, 20_000) });
      else if (p.tool === "edit" || p.tool === "multiedit") {
        const edits = input.edits ?? [input];
        b.action("edit", input.filePath ?? "", { ok, before: edits.map((e) => e.oldString ?? "").join("\n"), after: edits.map((e) => e.newString ?? "").join("\n") });
      } else if (p.tool === "write") b.action("edit", input.filePath ?? "", { ok, before: metadata.filediff?.before ?? "", after: input.content ?? "" });
      else if (p.tool === "patch" || p.tool === "apply_patch") for (const e of readPatch(input.patchText ?? "")) b.action("edit", path.isAbsolute(e.target) ? e.target : path.join(b.session.project, e.target), { ...e, target: path.isAbsolute(e.target) ? e.target : path.join(b.session.project, e.target), ok });
      else if (p.tool === "question") (input.questions ?? []).forEach((q, i) => b.question(q.options?.length ? `${q.question} (${q.options.map((o) => o.label).join(" / ")})` : q.question, [metadata.answers?.[i] ?? []].flat().join(", ")));
      else if (p.tool === "task") {
        // A helper that was asked again still has one chat.
        if (metadata.sessionId && seen.has(metadata.sessionId)) continue;
        seen.add(metadata.sessionId);
        const helper = b.helper(input.prompt ?? null);
        const child = metadata.sessionId && (await load(metadata.sessionId));
        if (child) helper.session = await readExport(child, { load, top: false, seen });
        else lost++;
      } else b.action("other", `${p.tool} ${JSON.stringify(input).slice(0, 400)}`, { ok, output: String(output).slice(0, 4000) });
    }
  }
  b.session.helpers = b.session.helpers.filter((h) => h.session);
  if (lost) b.gap("A helper was started, but its saved chat wasn't found.");
  return b.finish();
}

export default {
  id: "opencode",
  name: "OpenCode",
  async list({ limit = 20, project, since = 0 } = {}) {
    if (process.env.WINDOW_SEAT_CHATS || !findCommand("opencode")) return [];
    // Its own list only knows the current project, so for all of them we ask its database, reading only.
    const all = (!project && (await ask(["db", "select id, title, directory, time_updated as updated from session where parent_id is null order by time_updated desc limit 500", "--format", "json"]))) || (await ask(["session", "list", "--format", "json"])) || [];
    return all
      .map((s) => ({ tool: "opencode", id: s.id, at: s.updated ?? s.time?.updated ?? 0, size: 0, project: s.directory ?? "", title: s.title ?? "" }))
      .filter((s) => s.at >= since && !s.title.startsWith(MARK) && (!project || (s.project && samePlace(s.project, project))))
      .sort((a, b) => b.at - a.at).slice(0, limit);
  },
  async read(ref) {
    const data = await exported(ref.id);
    if (!data) throw new Error("OpenCode couldn't export this chat.");
    return readExport(data);
  },
};
