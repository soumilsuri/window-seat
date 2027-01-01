import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { home, readJson, writeJson } from "./store.js";
import { COMMAND } from "./words.js";

const ROOT = path.resolve(import.meta.dirname, "..");
/** Our own copy, because a folder made by npx can disappear. */
const program = () => path.join(home(), "program");
const quote = (p) => `"${p.replaceAll("\\", "/")}"`;
const hookCommand = (args) => `${quote(process.execPath)} ${quote(path.join(program(), "src/hook.js"))} ${args}`;

/** `cmd /c` drops the quotes of a command that starts with one, so there it starts with "call". */
const forCmd = (command) => (process.platform === "win32" ? `call ${command}` : command);

const user = (...p) => path.join(process.env.WINDOW_SEAT_USER || os.homedir(), ...p);
const text = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The same skills as in the plug-in, under names that can't clash with someone else's. */
function skills(dir) {
  return fs.readdirSync(path.join(ROOT, "skills")).map((name) => {
    const own = `window-seat-${name}`;
    const body = fs.readFileSync(path.join(ROOT, "skills", name, "SKILL.md"), "utf8")
      .replace(/^name: .*$/m, `name: ${own}`).replaceAll("${CLAUDE_PLUGIN_ROOT}", program().replaceAll("\\", "/")).replace("the catchup skill", "the window-seat-catchup skill");
    return [path.join(dir, own, "SKILL.md"), body];
  });
}

const OPENCODE = () => `// Made by Window Seat. Remove it with: ${COMMAND} uninstall opencode
import { spawnSync } from "node:child_process";
const ask = (event) => {
  try {
    const r = spawnSync(${JSON.stringify(process.execPath)}, [${JSON.stringify(path.join(program(), "src/hook.js"))}, "opencode"], { input: JSON.stringify(event), encoding: "utf8", timeout: 2000, windowsHide: true });
    return JSON.parse(r.stdout || "{}").hookSpecificOutput ?? {};
  } catch { return {}; }
};
export const WindowSeat = async ({ directory }) => ({
  "tool.execute.before": async (input, output) => {
    const said = ask({ hook_event_name: "PreToolUse", cwd: directory, tool_name: input.tool, tool_input: output.args });
    if (said.permissionDecision === "deny") throw new Error(said.permissionDecisionReason);
  },
  "experimental.session.compacting": async (input, output) => {
    const said = ask({ hook_event_name: "SessionStart", source: "compact", cwd: directory });
    if (said.additionalContext) output.context.push(said.additionalContext);
  },
});
`;

const group = (event, form, tool) => ({ matcher: "", hooks: [{ type: "command", command: hookCommand(`${tool} ${form}`), timeout: 5 }] });

/** What we add for each tool: only new files of our own, never a change in a file someone else made. */
const FILES = {
  opencode: () => [[user(".config/opencode/plugins/window-seat.js"), OPENCODE()], ...skills(user(".agents/skills"))],
  antigravity: () => {
    const dir = user(".gemini/config/plugins/window-seat");
    const handler = { type: "command", command: forCmd(hookCommand("antigravity antigravity")), timeout: 5 };
    return [
      [path.join(dir, "plugin.json"), text({ $schema: "https://antigravity.google/schemas/v1/plugin.json", name: "window-seat", version: "0.1.0", description: "See what your AI agents built, and what they chose without you." })],
      [path.join(dir, "hooks.json"), text({ "window-seat": { SessionStart: [handler], PreToolUse: [{ matcher: "run_command|write_file|edit_file|write_to_file|replace_file_content|multi_replace_file_content", hooks: [handler] }] } })],
      ...skills(path.join(dir, "skills")),
    ];
  },
  copilot: () => {
    // Copilot blocks every action when a hook crashes, so this one always ends well, even if our files are gone.
    const handler = (event) => { const c = hookCommand(`copilot copilot ${event}`); return [{ type: "command", bash: `${c} 2>/dev/null || exit 0`, powershell: `try { & ${c} 2>$null } catch {}; exit 0`, timeoutSec: 5 }]; };
    return [[process.env.COPILOT_HOME && !process.env.WINDOW_SEAT_USER ? path.join(process.env.COPILOT_HOME, "hooks/window-seat.json") : user(".copilot/hooks/window-seat.json"), text({ version: 1, hooks: { sessionStart: handler("sessionStart"), preToolUse: handler("preToolUse") } })], ...skills(user(".agents/skills"))];
  },
  "grok-build": () => [
    [process.env.GROK_HOME && !process.env.WINDOW_SEAT_USER ? path.join(process.env.GROK_HOME, "hooks/window-seat.json") : user(".grok/hooks/window-seat.json"), text({ hooks: { SessionStart: [group("SessionStart", "grok", "grok-build")], PreToolUse: [group("PreToolUse", "grok", "grok-build")] } })],
    ...skills(user(".agents/skills")),
  ],
};
export const INSTALLS = Object.keys(FILES);

const listFile = () => path.join(home(), "installed.json");

export function install(tool) {
  if (path.resolve(program()) !== ROOT) {
    fs.rmSync(program(), { recursive: true, force: true });
    for (const part of ["src", "skills", "package.json"]) fs.cpSync(path.join(ROOT, part), path.join(program(), part), { recursive: true });
  }
  const all = readJson(listFile(), {}), ours = new Set(Object.values(all).flat());
  const files = FILES[tool]();
  const taken = files.find(([f]) => fs.existsSync(f) && !ours.has(f));
  if (taken) throw new Error(`${taken[0]} already exists and isn't ours, so nothing was added.`);
  // Written down first, so a half-finished install can still be removed.
  writeJson(listFile(), { ...all, [tool]: files.map(([f]) => f) });
  for (const [file, body] of files) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
  return files.map(([f]) => f);
}

export function uninstall(tool) {
  const { [tool]: files = [], ...rest } = readJson(listFile(), {}), shared = new Set(Object.values(rest).flat());
  const gone = files.filter((f) => !shared.has(f));
  for (const file of gone) {
    fs.rmSync(file, { force: true });
    // Only folders that are empty now, and only up to the tool's own folder.
    for (let dir = path.dirname(file), i = 0; i < 3 && /window-seat/.test(dir); i++, dir = path.dirname(dir)) try { fs.rmdirSync(dir); } catch { break; }
  }
  writeJson(listFile(), rest);
  if (!Object.keys(rest).length) fs.rmSync(program(), { recursive: true, force: true });
  return gone;
}
