import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Everything Window Seat keeps lives here, never inside a project. */
export const home = () => process.env.WINDOW_SEAT_HOME || path.join(os.homedir(), ".window-seat");
const runsDir = () => path.join(home(), "runs");

export const samePlace = (a, b) => {
  const norm = (p) => path.resolve(p).replace(/[\\/]+$/, "");
  return process.platform === "linux" ? norm(a) === norm(b) : norm(a).toLowerCase() === norm(b).toLowerCase();
};

/** Is `folder` this place, or somewhere in it? */
export const isInside = (folder, place) => {
  const norm = (p) => { const r = path.resolve(p).replace(/[\\/]+$/, ""); return process.platform === "linux" ? r : r.toLowerCase(); };
  return Boolean(folder && place) && `${norm(folder)}${path.sep}`.startsWith(`${norm(place)}${path.sep}`);
};

const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Windows refuses for a moment when another program has the file open. */
function patiently(work) {
  for (let i = 0; ; i++) {
    try { return work(); } catch (e) { if (i >= 20 || !/^(?:EPERM|EBUSY|EACCES)$/.test(e.code)) throw e; wait(10 + i * 3); }
  }
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

/** Written to the side first, so a crash never leaves half a file. */
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const side = `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}`;
  fs.writeFileSync(side, JSON.stringify(value, null, 2), { mode: 0o600 });
  try { patiently(() => fs.renameSync(side, file)); } catch (e) { fs.rmSync(side, { force: true }); throw e; }
}

/**
 * One folder per chat and state of that chat. The chat is copied in once, so a review
 * that is stopped and picked up later still judges the same work, even if the chat went on.
 */
export function openRun(session, { again = false } = {}) {
  const state = crypto.createHash("sha256").update(JSON.stringify([session.messages, session.actions.length, session.helpers.length])).digest("hex").slice(0, 8);
  const id = `${session.tool}-${session.id.replace(/[^\w-]/g, "").slice(0, 12)}-${state}${again ? `-${Date.now().toString(36)}` : ""}`;
  const dir = path.join(runsDir(), id);
  if (!fs.existsSync(path.join(dir, "session.json"))) writeJson(path.join(dir, "session.json"), session);
  return { id, dir };
}

export function loadRun(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  const dir = path.join(runsDir(), id);
  const session = readJson(path.join(dir, "session.json"), null);
  return session && { id, dir, session, page: readJson(path.join(dir, "page.json"), null) };
}

/** Finished reviews, newest first. */
export function pastRuns(project) {
  let ids = [];
  try { ids = fs.readdirSync(runsDir()); } catch { /* none yet */ }
  return ids.flatMap((id) => {
    const page = readJson(path.join(runsDir(), id, "page.json"), null);
    return page && (!project || isInside(project, page.project) || (page.from && isInside(project, page.from))) ? [{ id, ...page }] : [];
  }).sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt));
}

const stateFile = () => path.join(home(), "state.json");
const EMPTY = () => ({ offered: [], decided: {}, saved: [], mode: "lazy", looks: {}, check: "auto" });

function readState() {
  let text;
  try { text = patiently(() => fs.readFileSync(stateFile(), "utf8")); } catch (e) { if (e.code === "ENOENT") return EMPTY(); throw e; }
  const found = JSON.parse(text.replace(/^\uFEFF/, "")), state = EMPTY();
  if (!found || typeof found !== "object") throw new Error("not a settings file");
  for (const key of Object.keys(state)) if (found[key] && typeof found[key] === typeof state[key]) state[key] = found[key];
  return state;
}
export function getState() {
  try { return readState(); } catch { return EMPTY(); }
}

/** One change at a time, also between programs. A damaged file is put aside, never written over. */
export function setState(change) {
  const lock = `${stateFile()}.lock`;
  fs.mkdirSync(home(), { recursive: true, mode: 0o700 });
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (!/^(?:EEXIST|EPERM|EACCES)$/.test(e.code) || i > 400) throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) fs.rmdirSync(lock); } catch { /* it was just freed */ }
      wait(5 + (i % 7));
    }
  }
  try {
    let state;
    try { state = readState(); } catch { patiently(() => fs.renameSync(stateFile(), `${stateFile()}.broken-${Date.now()}`)); state = EMPTY(); }
    const result = change(state);
    writeJson(stateFile(), state);
    return result;
  } finally { patiently(() => fs.rmdirSync(lock)); }
}
