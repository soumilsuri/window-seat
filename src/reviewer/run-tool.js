import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Finds a command the way a terminal would, including Windows .cmd files. */
export function findCommand(name) {
  if (path.isAbsolute(name)) return fs.existsSync(name) ? name : null;
  const ends = process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter).filter(Boolean))
    for (const end of ends) {
      const file = path.join(dir, name + end);
      if (fs.existsSync(file)) return file;
    }
  return null;
}

/**
 * Runs a command with text on stdin. Never throws for a failed command.
 * .cmd files need cmd.exe, so only fixed, quote-free arguments may be passed to them.
 */
export function runTool(name, args, { input = "", cwd, timeoutMs = 60_000, env = {} } = {}) {
  const file = findCommand(name);
  if (!file) return Promise.resolve({ code: -1, out: "", err: `${name} is not installed`, missing: true });
  const viaCmd = /\.(?:cmd|bat)$/i.test(file);
  if (viaCmd && args.some((a) => /["%^&|<>!\r\n]/.test(a))) return Promise.resolve({ code: -1, out: "", err: `A folder name has a character that ${name} can't be given safely.` });
  const quoted = (a) => (/[^\w.:\\/=,-]/.test(a) ? `"${a}"` : a);
  const [cmd, argv, opts] = viaCmd
    ? ["cmd.exe", ["/d", "/s", "/c", `"${[file, ...args].map(quoted).join(" ")}"`], { windowsVerbatimArguments: true }]
    : [file, args, {}];

  return new Promise((resolve) => {
    const child = spawn(cmd, argv, { cwd, env: { ...process.env, WINDOW_SEAT_REVIEW: "review", ...env }, windowsHide: true, ...opts });
    const out = [], err = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { windowsHide: true });
      else child.kill("SIGKILL");
    }, timeoutMs);
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.stdin.on("error", () => {});
    child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, out: "", err: e.message }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: Buffer.concat(out).toString("utf8"), err: Buffer.concat(err).toString("utf8"), timedOut });
    });
    child.stdin.end(input);
  });
}
