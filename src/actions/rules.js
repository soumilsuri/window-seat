import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getState, isInside, setState } from "../store.js";
import { blockPaths } from "./blocks.js";

const RULE_FILE = { "claude-code": "CLAUDE.md", antigravity: "AGENTS.md", codex: "AGENTS.md", opencode: "AGENTS.md", copilot: "AGENTS.md", "grok-build": "AGENTS.md" };
export const ruleFile = (tool, project) => path.join(project, RULE_FILE[tool] ?? "AGENTS.md");

/** Also from a folder inside the project, because agents move around. */
export const savedFor = (folder) => getState().saved.filter((s) => isInside(folder, s.project));

function readText(file) {
  const bytes = fs.readFileSync(file);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error(`${path.basename(file)} isn't plain UTF-8 text, so we won't change it.`);
  return text;
}

/** Saves one rule, reminder or block. Only rules touch the project, by one line at the end of its rule file. */
export function saveOne({ kind, tool, project, text, paths = [] }) {
  text = text.replace(/\s+/g, " ").trim();
  if (!text) throw new Error("There is nothing to save yet. Say it in your own words.");
  if (text.length > 500) throw new Error("Keep it under 500 characters. Short rules are followed more often.");
  const entry = { id: crypto.randomBytes(3).toString("hex"), kind, tool, project, text, at: new Date().toISOString() };
  if (kind === "block") {
    entry.paths = blockPaths(paths, project);
    if (!entry.paths.length) throw new Error("We need a file or folder inside the project to block.");
  }
  let undo = () => {};
  if (kind === "rule") {
    entry.file = ruleFile(tool, project);
    const old = fs.existsSync(entry.file) ? readText(entry.file) : null;
    const eol = old?.includes("\r\n") ? "\r\n" : "\n";
    entry.created = old === null;
    entry.added = `${old && !old.endsWith("\n") ? eol : ""}- ${text}${eol}`;
    fs.writeFileSync(entry.file, (old ?? "") + entry.added);
    undo = () => (old === null ? fs.rmSync(entry.file) : fs.writeFileSync(entry.file, old));
  }
  try { setState((s) => { s.saved.push(entry); }); } catch (e) { undo(); throw e; }
  return entry;
}

/** Takes one back. The rule file ends up exactly as it was, unless the person changed that line since. */
export function undoOne(id) {
  const saved = getState().saved, entry = saved.find((s) => s.id === id);
  if (!entry) throw new Error(`Nothing saved has the id "${id}".`);
  let note = "", next = null;
  if (entry.kind === "rule" && fs.existsSync(entry.file)) {
    const text = readText(entry.file), at = text.lastIndexOf(entry.added);
    if (at < 0) note = `The line in ${path.basename(entry.file)} was changed since, so we left the file alone.`;
    else {
      const before = text.slice(0, at), after = text.slice(at + entry.added.length);
      const eol = entry.added.match(/^\r?\n/)?.[0] ?? "";
      // What this entry did to the file besides its own line goes over to the rule after it.
      next = saved.slice(saved.indexOf(entry) + 1).find((s) => s.kind === "rule" && s.file === entry.file && after.startsWith(s.added));
      if (!before && !after && entry.created) fs.rmSync(entry.file);
      else fs.writeFileSync(entry.file, before + (after ? eol : "") + after);
      if (next) next = { id: next.id, added: eol + next.added, created: entry.created || next.created };
    }
  }
  setState((s) => {
    s.saved = s.saved.filter((x) => x.id !== id);
    if (next) Object.assign(s.saved.find((x) => x.id === next.id) ?? {}, next);
  });
  return { entry, note };
}
