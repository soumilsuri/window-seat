import { readPatch } from "../readers/patch.js";

const READS = /read|view|grep|glob|search|list|fetch|^ls$/i;

/**
 * The files and commands one tool call touches, whatever the tool calls them.
 * Used for reading saved chats and for stopping an action before it happens.
 */
export function asActions({ name = "", input = {} }) {
  if (typeof input === "string") { try { input = JSON.parse(input); } catch { input = { command: input }; } }
  if (!input || typeof input !== "object") return [];
  const command = input.command ?? input.cmd ?? input.CommandLine ?? input.script;
  const patch = [command, input.input, input.patch, input.patchText].find((t) => typeof t === "string" && t.includes("*** Begin Patch"));
  if (patch) return [...readPatch(patch).map((e) => ({ kind: "edit", ...e })), ...[...patch.matchAll(/^\*\*\* Move to: (.+)$/gm)].map((m) => ({ kind: "edit", target: m[1].trim() }))];
  if (Array.isArray(command)) return [{ kind: "command", target: command.join(" ") }];
  if (typeof command === "string" && !/^(?:view|str_replace|create|insert)$/.test(command)) return [{ kind: "command", target: command }];
  if (READS.test(name) || command === "view") return [];
  const file = input.file_path ?? input.notebook_path ?? input.filePath ?? input.path ?? input.Path ?? input.TargetFile ?? input.target_file ?? input.AbsolutePath;
  if (typeof file !== "string") return [];
  const edits = Array.isArray(input.edits) ? input.edits : [input];
  const pick = (keys) => edits.map((e) => keys.map((k) => e[k]).find((v) => typeof v === "string") ?? "").join("\n");
  const deleted = /delete/i.test(name);
  return [{
    kind: "edit", target: file.replace(/^file:\/\/(?=\/)/, ""), before: pick(["old_string", "old_str", "oldString", "Target", "TargetContent"]),
    after: deleted ? "" : pick(["new_string", "new_str", "newString", "content", "contents", "Content", "file_text", "Replacement", "ReplacementContent", "CodeContent", "new_source"]), ...(deleted ? { deleted: true } : {}),
  }];
}
