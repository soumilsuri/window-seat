import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { saveOne } from "../src/actions/rules.js";
import { INSTALLS, install, uninstall } from "../src/install.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws install "));
process.env.WINDOW_SEAT_USER = path.join(root, "user");
process.env.WINDOW_SEAT_HOME = path.join(root, "ours");
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
const all = () => (fs.existsSync(process.env.WINDOW_SEAT_USER) ? fs.readdirSync(process.env.WINDOW_SEAT_USER, { recursive: true }).map((f) => path.join(process.env.WINDOW_SEAT_USER, f)).filter((f) => fs.statSync(f).isFile()).map((f) => [f, fs.readFileSync(f, "utf8")]) : []);

test("adding and removing every tool leaves the person's own files exactly as they were", () => {
  const mine = path.join(process.env.WINDOW_SEAT_USER, ".copilot/hooks/mine.json");
  fs.mkdirSync(path.dirname(mine), { recursive: true });
  fs.writeFileSync(mine, "{}");
  const before = all();
  for (const tool of INSTALLS) assert.ok(install(tool).every((f) => fs.existsSync(f)), tool);
  install("copilot"); // Twice is fine.
  assert.ok(all().length > before.length);
  uninstall("opencode");
  assert.ok(all().some(([f]) => /window-seat-catchup/.test(f)), "skills that another tool still uses stay");
  for (const tool of INSTALLS) uninstall(tool);
  assert.deepEqual(all(), before);
  assert.ok(!fs.existsSync(path.join(process.env.WINDOW_SEAT_HOME, "program")));
});

test("someone else's file with our name is never replaced", () => {
  const file = path.join(process.env.WINDOW_SEAT_USER, ".grok/hooks/window-seat.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "theirs");
  assert.throws(() => install("grok-build"), /isn't ours/);
  assert.equal(fs.readFileSync(file, "utf8"), "theirs");
});

const project = path.join(root, "shop");
const event = (more) => JSON.stringify({ cwd: project, ...more });
const shell = (command, input) => spawnSync(command, { shell: true, input, encoding: "utf8" });

test("each installed hook really runs and stops a blocked action", async () => {
  fs.mkdirSync(path.join(project, "src/payments"), { recursive: true });
  saveOne({ kind: "block", tool: "codex", project, text: "Leave payments alone.", paths: ["src/payments"] });
  const file = path.join(project, "src/payments/a.js"), read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

  const agy = install("antigravity").find((f) => f.endsWith("hooks.json"));
  const deny = shell(read(agy)["window-seat"].PreToolUse[0].hooks[0].command, event({ hookEventName: "PreToolUse", workspacePaths: [project], toolCall: { name: "edit_file", args: { Path: file } } }));
  assert.equal(JSON.parse(deny.stdout).decision, "deny");
  if (process.platform === "win32") {
    const plain = spawnSync("cmd.exe", ["/c", read(agy)["window-seat"].PreToolUse[0].hooks[0].command], { input: event({ hookEventName: "PreToolUse", workspacePaths: [project], toolCall: { name: "edit_file", args: { Path: file } } }), encoding: "utf8", windowsVerbatimArguments: true });
    assert.equal(JSON.parse(plain.stdout).decision, "deny");
  }
  uninstall("antigravity");

  const copilot = read(install("copilot")[0]).hooks.preToolUse[0], input = event({ sessionId: "s", toolName: "edit", toolArgs: { path: file } });
  const say = () => (process.platform === "win32" ? spawnSync("powershell", ["-NoProfile", "-Command", copilot.powershell], { input, encoding: "utf8" }) : shell(copilot.bash, input));
  assert.equal(JSON.parse(say().stdout).permissionDecision, "deny");
  // With our program gone, Copilot must still be able to work.
  fs.rmSync(path.join(process.env.WINDOW_SEAT_HOME, "program"), { recursive: true });
  assert.deepEqual([say().status, say().stdout.trim()], [0, ""]);
  uninstall("copilot");

  const { WindowSeat } = await import(pathToFileURL(install("opencode")[0]).href);
  const hooks = await WindowSeat({ directory: project });
  await assert.rejects(hooks["tool.execute.before"]({ tool: "edit" }, { args: { filePath: file, oldString: "a", newString: "b" } }), /Leave payments alone/);
  await hooks["tool.execute.before"]({ tool: "edit" }, { args: { filePath: path.join(project, "src/cart.js"), oldString: "a", newString: "b" } });
  await hooks["tool.execute.before"]({ tool: "read" }, { args: { filePath: file } });
  uninstall("opencode");
});
