import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Opens our local page without putting its key in a command line, where other people on this
 * computer could read it. A small private file sends the browser on, and is removed again.
 */
export function openPrivately(url, folder) {
  const file = path.join(folder, `open-${crypto.randomBytes(6).toString("hex")}.html`);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="dark"><title>Window Seat</title><script>location.replace(${JSON.stringify(url)})</script>`, { mode: 0o600 });
  openInBrowser(file);
  return file;
}

/** Opens an address or file in the person's browser. Only ever called with our own addresses and paths. */
export function openInBrowser(target) {
  const [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", target]]
    : process.platform === "darwin" ? ["open", [target]] : ["xdg-open", [target]];
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}
