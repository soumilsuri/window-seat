import fs from "node:fs";
import path from "node:path";
import { allHelpers, shortPath, slash } from "../session.js";

const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n([\s\S]*?)\n[ \t]*\2(?=\n|$)/g;
const WRAPPER = /^(?:sudo|time|env|nohup|npx|bunx|command|exec|xargs|then|do|else|if|while|!|\{|\()$/;
const SHELL = /^(?:bash|sh|zsh|dash|cmd|powershell|pwsh)$/;
const CODE = /^(?:python|py|node|deno|bun|ruby|perl|php|tsx)$/;
const TAKES_AWAY = /^(?:rm|rmdir|rd|del|erase|unlink|shred|trash|remove-item|ri|mv|move|move-item|mi|ren|rename|rename-item|rni)$/;
const TO_LAST = /^(?:cp|copy|copy-item|cpi|install|rsync|ln|scp|xcopy|robocopy)$/;
const WRITES = /^(?:tee|touch|truncate|mkdir|md|chmod|chown|patch|set-content|sc|add-content|ac|out-file|tee-object|new-item|ni|clear-content|clc)$/;
const CODE_WRITES = /write|unlink|remove|rmtree|rename|replace\(|truncate|mkdir|copy|open\([^)]*,\s*(?:mode\s*=\s*)?['"][rwax+b]*[wax+]/i;

const clean = (p) => path.posix.normalize(slash(p)).replace(/^(?:\.\/)+|\/+$/g, "").toLowerCase();
const drive = (p) => slash(p).replace(/^\/([a-z])(?=\/|$)/i, "$1:");
const isFull = (p) => /^(?:[a-z]:\/|\/)/i.test(p);
const glob = (p) => p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0001").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0001/g, "(?:.*/)?");

/** Follows links, also for a file that isn't there yet. */
function real(file) {
  for (let at = file, rest = []; ; rest.unshift(path.basename(at)), at = path.dirname(at)) {
    try { return path.join(fs.realpathSync.native(at), ...rest); } catch { if (path.dirname(at) === at) return file; }
  }
}

/** Paths as they will be compared: inside the project, in small letters. A name that isn't at the top is looked for everywhere. */
export function blockPaths(paths, project) {
  return paths.map((given) => {
    const inside = clean(shortPath(drive(given.trim()), drive(project)));
    if (!inside || inside === "." || inside.startsWith("..") || isFull(inside)) return null;
    const first = inside.split("/")[0];
    return /[*?]/.test(first) || fs.existsSync(path.join(project, first)) || inside.startsWith("**/") ? inside : `**/${inside}`;
  }).filter(Boolean);
}

/** Splits a command line into the parts that run on their own, each a list of words. Quotes are respected. */
function split(line) {
  const parts = [[]];
  let word = null;
  const end = () => { if (word !== null) parts.at(-1).push(word); word = null; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || c === '"') {
      const to = line.indexOf(c, i + 1);
      const inner = line.slice(i + 1, to < 0 ? undefined : to);
      word = (word ?? "") + inner;
      i = to < 0 ? line.length : to;
    } else if (/\s/.test(c) && c !== "\n") end();
    else if (/[;&|\n()]/.test(c) && !(c === "&" && line[i - 1] === ">")) { end(); if (parts.at(-1).length) parts.push([]); }
    else if (c === ">" || c === "<") {
      const fd = /^\d$|^&$/.test(word ?? "") ? word : null;
      if (fd) word = null;
      end();
      let sign = c;
      while (line[i + 1] === c || line[i + 1] === "&") sign += line[++i];
      parts.at(-1).push({ sign });
    } else word = (word ?? "") + c;
  }
  end();
  return parts.filter((p) => p.length);
}

function commandStops(line, blocked, project, cwd, depth = 0) {
  if (depth > 3) return false;
  const bodies = [];
  line = line.replace(/\\\r?\n/g, " ").replace(HEREDOC, (_, q, tag, rest, body) => { bodies.push(body); return ` \u0002${bodies.length - 1} ${rest}`; });
  const vars = new Map();
  const fill = (w) => w.replace(/\$\{?(\w+)\}?/g, (m, name) => vars.get(name) ?? m);
  const where = (word) => {
    const w = drive(fill(word).replace(/^file:\/\//, ""));
    const full = isFull(w) ? w : path.posix.join(slash(cwd), w);
    const at = clean(shortPath(path.posix.normalize(full), slash(project)));
    // The project itself, or a folder above it.
    return `${clean(project)}/`.startsWith(`${at}/`) ? "." : at;
  };
  const spread = (w) => { const m = w.match(/^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/); return m ? m[2].split(",").flatMap((x) => spread(m[1] + x + m[3])) : [w]; };
  /** Does this word name the blocked place, something in it, or (when `above`) a folder that holds it? */
  const hits = (word, above = false) => typeof word === "string" && word.length > 0 && !word.startsWith("-") && spread(word).some((one) => {
    const at = where(one);
    if (blocked.some((b) => new RegExp(`^${glob(b)}(?:/|$)`).test(at))) return true;
    if (/[*?]/.test(at) && blocked.some((b) => new RegExp(`^${glob(at)}(?:/|$)`).test(b))) return true;
    return above && blocked.some((b) => at === "." || b.startsWith(`${at}/`));
  });
  const names = (code) => blocked.some((b) => new RegExp(`(?:^|[^\\w-])${glob(b.replace(/^\*\*\//, "")).replace(/\//g, "[\\\\/]+")}(?![\\w-])`, "i").test(code));

  for (const [, inner] of line.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) if (inner && commandStops(inner, blocked, project, cwd, depth + 1)) return true;
  if (/\[(?:System\.)?IO\.(?:File|Directory)\]::(?:Write|Append|Delete|Move|Copy|Create)/i.test(line) && names(line)) return true;

  for (const part of split(line)) {
    const words = [];
    for (let i = 0; i < part.length; i++) {
      if (typeof part[i] === "string") { words.push(part[i]); continue; }
      const to = part[++i];
      if (part[i - 1].sign.startsWith(">") && typeof to === "string" && !/^&?\d$/.test(to) && hits(to)) return true;
    }
    while (words.length && (WRAPPER.test(words[0]) || /^\w+=/.test(words[0]) || (words.length > 1 && /^(?:uv|poetry|pnpm|yarn|npm)$/.test(words[0]) && /^(?:run|exec)$/.test(words[1])))) {
      const set = words[0].match(/^(\w+)=(.*)$/);
      if (set) vars.set(set[1], set[2]);
      else if (/^(?:uv|poetry|pnpm|yarn|npm)$/.test(words[0])) words.shift();
      words.shift();
    }
    if (!words.length) continue;
    const program = path.posix.basename(slash(words[0])).toLowerCase().replace(/\.exe$/, "").replace(/^(python|pip)[\d.]+$/, "$1");
    const rest = words.slice(1), flag = (re) => rest.some((w) => re.test(w));
    const code = rest.filter((w) => w.startsWith("\u0002")).map((w) => bodies[Number(w.slice(1))]).join("\n");
    const args = rest.filter((w) => !w.startsWith("\u0002"));

    if (/^(?:cd|chdir|pushd|set-location|sl)$/.test(program)) { const to = args.find((a) => !/^[-/]\w?$/.test(a)); if (to) cwd = isFull(drive(fill(to))) ? drive(fill(to)) : path.posix.join(slash(cwd), fill(to)); continue; }
    if (SHELL.test(program)) { const inner = args[args.findIndex((a) => /^(?:-l?c|\/c|-command)$/i.test(a)) + 1]; if ((flag(/^(?:-l?c|\/c|-command)$/i) && inner && commandStops(inner, blocked, project, cwd, depth + 1)) || (code && commandStops(code, blocked, project, cwd, depth + 1))) return true; continue; }
    if (CODE.test(program)) {
      const at = args.findIndex((a) => /^(?:-c|-e|-pe|-p|--eval|--print|eval)$/.test(a) || /^-\w*i\w*e?$/.test(a));
      const text = `${code}\n${at >= 0 ? args.slice(at + 1).join(" ") : ""}`;
      if (program === "perl" && flag(/^-\w*i/) && args.some((a) => hits(a))) return true;
      if (text.trim() && names(text) && CODE_WRITES.test(text)) return true;
      continue;
    }
    if (TAKES_AWAY.test(program) && args.some((a) => hits(a, true))) return true;
    if (TO_LAST.test(program)) { const named = args[args.findIndex((a) => /^(?:-t|-destination|--target-directory)$/i.test(a)) + 1]; if (hits(flag(/^(?:-t|-destination|--target-directory)$/i) ? named : args.filter((a) => !a.startsWith("-")).at(-1))) return true; }
    if (WRITES.test(program) && args.some((a) => hits(a))) return true;
    if (program === "sed" && flag(/^-\w*i|^--in-place/) && args.some((a) => hits(a))) return true;
    if (program === "find" && flag(/^-delete$/) && args.some((a) => hits(a, true))) return true;
    if (program === "find" && flag(/^-exec/) && flag(/^(?:rm|mv|sed|truncate)$/) && args.some((a) => hits(a, true))) return true;
    if (program === "git") { const g = args.filter((a) => !a.startsWith("-")); if (/^(?:checkout|restore|rm|mv|clean|apply)$/.test(g[0] ?? "") && g.slice(1).some((a) => hits(a, true))) return true; }
    if (/^(?:curl|wget)$/.test(program) && args.some((a, i) => /^(?:-o|-O|--output|--output-document)$/.test(args[i - 1] ?? "") && hits(a))) return true;
    if (flag(/^--(?:write|fix|in-place)$/) && args.some((a) => hits(a, true))) return true;
  }
  return false;
}

/** Would this block stop this action? Reading is always fine. `project` is the folder the action runs in. */
export function stops(entry, { kind, target, project }) {
  if (entry.kind !== "block") return false;
  const cwd = project || entry.project;
  if (kind === "command") return commandStops(target, entry.paths, drive(entry.project), drive(cwd));
  if (kind !== "edit") return false;
  const given = drive(target), full = isFull(given) ? given : path.posix.join(slash(cwd), given);
  const spots = [clean(shortPath(path.posix.normalize(full), drive(entry.project)))];
  // The same file through a link.
  if (fs.existsSync(entry.project)) spots.push(clean(shortPath(real(path.resolve(full)), real(path.resolve(entry.project)))));
  return entry.paths.some((b) => spots.some((s) => new RegExp(`^${glob(b)}(?:/|$)`).test(s)));
}

/** Tries a block on past work, so the person sees what it would have stopped. */
export function trial({ project, paths }, sessions) {
  const entry = { kind: "block", project, paths: blockPaths(paths, project) };
  const all = sessions.flatMap((s) => [s, ...allHelpers(s).map((h) => h.session)]).flatMap((s) => s.actions.map((a) => ({ ...a, project: s.project })));
  const hits = all.filter((a) => a.ok !== false && stops(entry, a));
  return { tried: all.length, stopped: hits.length, examples: [...new Set(hits.map((h) => (h.kind === "edit" ? shortPath(h.target, project) : h.target.replace(/\s+/g, " ").slice(0, 80))))].slice(0, 3) };
}
