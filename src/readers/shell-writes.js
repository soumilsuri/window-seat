import path from "node:path";
import { allHelpers } from "../session.js";

const HEREDOC = /(?:\bcat|\btee)\s*(?:-a\s+)?(>>?)?\s*("[^"\n]+"|'[^'\n]+'|[^\s<>|&;]+)?\s*<<-?\s*(['"]?)(\w+)\3[ \t]*(?:(>>?)[ \t]*("[^"\n]+"|'[^'\n]+'|[^\s<>|&;]+))?[^\n]*\n([\s\S]*?)\n?^\t*\4$/gm;
const SED = /\bsed\s+(?:-[a-zA-Z]+\s+)*-i\S*\s+([^\n|;&]+)/g;
const SCRIPT_WRITES = /\b(?:python3?|node|ruby|perl)\b[\s\S]*(?:write_text\(|writeFile(?:Sync)?\(|\bopen\([^)]*['"][wa]b?['"]|\.write\()|\b(?:Set-Content|Out-File|Add-Content)\b/;

const bare = (t) => t.replace(/^["']|["']$/g, "");

const CD = /(?:^|[;&(\n]\s*)(?:cd|Set-Location|pushd)\s+("[^"\n]+"|'[^'\n]+'|[^\s;&|)]+)/g;
const drive = (p) => p.replace(/^\/([a-z])\//i, "$1:/");
const isFull = (p) => /^(?:[a-z]:[\\/]|\/)/i.test(p);

/**
 * Turns a path written in a terminal into a full path. `earlier` is the part of the command before it,
 * because a "cd" there moves the folder. Null when it holds a variable we can't know.
 */
function fullPath(file, earlier, folder) {
  file = drive(bare(file));
  if (!file || /[$`*?]|^\/dev\//.test(file)) return null;
  if (isFull(file)) return file;
  for (const [, to] of earlier.matchAll(CD)) {
    const next = drive(bare(to));
    if (/[$`~]/.test(next)) return null;
    folder = isFull(next) ? next : `${folder}/${next}`;
  }
  return folder ? path.posix.join(folder.replaceAll("\\", "/"), file) : null;
}

/**
 * Agents often write files with terminal commands instead of their edit tool.
 * The ones we can read become edits; the rest are noted as a gap.
 */
export function addShellWrites(session) {
  let unseen = 0;
  for (const s of [session, ...allHelpers(session).map((h) => h.session)]) {
    const actions = [], contents = new Map();
    for (const a of s.actions) {
      actions.push(a);
      if (a.kind === "edit" && a.after != null) contents.delete(a.target.replaceAll("\\", "/").toLowerCase());
      if (a.kind !== "command" || a.ok === false) continue;
      let read = false;
      for (const m of a.target.matchAll(HEREDOC)) {
        const target = fullPath(m[6] ?? (m[1] || m[0].startsWith("tee") ? m[2] : null) ?? "", a.target.slice(0, m.index), a.cwd ?? s.project);
        if (!target) continue;
        const key = target.toLowerCase(), old = contents.get(key) ?? "";
        const after = (m[1] ?? m[5]) === ">>" ? `${old}${old && "\n"}${m[7]}` : m[7];
        actions.push({ n: a.n, t: a.t, from: a, kind: "edit", target, before: old, after, ok: true });
        contents.set(key, after);
        read = true;
      }
      for (const m of a.target.matchAll(SED)) {
        const target = fullPath(m[1].trim().split(/\s+/).at(-1) ?? "", a.target.slice(0, m.index), a.cwd ?? s.project);
        if (target) { actions.push({ n: a.n, t: a.t, from: a, kind: "edit", target, ok: true }); read = true; }
      }
      if (!read && SCRIPT_WRITES.test(a.target)) unseen++;
    }
    s.actions = actions;
  }
  if (unseen) session.gaps.push(`${unseen} ${unseen === 1 ? "command" : "commands"} may have changed files in a way we can't show. Look at the commands themselves.`);
  return session;
}
