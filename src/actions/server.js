import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { looksOf } from "../looks.js";
import { itemsOf } from "../page/picture.js";
import { renderPage } from "../page/render.js";
import { listSessions, readSession } from "../readers/index.js";
import { RUNNERS } from "../reviewer/runners.js";
import { getState, setState, writeJson } from "../store.js";
import { brief, runFix } from "./fix.js";
import { offersFor } from "./offers.js";
import { trial } from "./blocks.js";
import { ruleFile, saveOne } from "./rules.js";

const WHERE = {
  rule: (p) => `This line will be added to the end of ${path.basename(ruleFile(p.tool, p.project))} in your project. Agents read it, but may still ignore it.`,
  reminder: () => "The agent will be reminded of this at the start of a chat and each time a long chat is shortened. This needs the Window Seat plug-in.",
  block: (_, o) => `Stops the agent from editing ${o.paths.join(", ")}, and from the usual commands that change it. Reading stays possible. An unusual command could still get around it. This needs the Window Seat plug-in.`,
};
const TITLE = { rule: "Save as a project rule", reminder: "Save as a reminder", block: "Block this" };

/**
 * Serves one page to this computer only. Every request needs the page's random key, and
 * only the page itself may press the buttons. It closes soon after the page does.
 */
export async function servePage({ dir, page }, { patience = 120_000, linger = 5_000 } = {}) {
  // One key opens the page, another presses its buttons, so the address alone can't change anything.
  const token = crypto.randomBytes(24).toString("hex"), key = crypto.randomBytes(24).toString("hex");
  const items = new Map(itemsOf(page).map((i) => [i.id, i]));
  const same = (given, wanted = token) => { const a = Buffer.from(String(given ?? "")), b = Buffer.from(wanted); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  let fix = { state: "none" }, viewers = 0, timer = null;

  const pick = (id) => { const i = items.get(String(id)); if (!i) throw new Error("That item isn't on this page."); return i; };
  const DO = {
    brief: ({ items: ids }) => ({ text: brief(ids.map(pick)), tool: RUNNERS[page.tool]?.name ?? page.tool, list: ids.map((id) => pick(id).short) }),
    fix({ items: ids, text }) {
      if (fix.state === "running") throw new Error("A fix is already running.");
      if (typeof text !== "string" || !text.trim() || text.length > 50_000) throw new Error("The text is empty or too long.");
      if (text.includes("(write it here)")) throw new Error('Fill in the part that says "(write it here)" first.');
      const chosen = ids.map(pick);
      fix = { state: "running", step: "Starting." };
      runFix({ page, items: chosen, text, doer: page.tool, reviewer: page.reviewer.tool ?? page.tool, dir, onStep: (step) => { fix.step = step; } })
        .then((r) => { fix = { state: "done", lines: r.lines, checked: r.checked }; }, (e) => { fix = { state: "failed", why: e.message }; })
        .finally(() => { writeJson(path.join(dir, "last-fix.json"), { at: new Date().toISOString(), items: ids, ...fix }); closeSoon(); });
      return {};
    },
    "fix-status": () => fix,
    async "again-preview"({ item }) {
      const o = offersFor(pick(item)).again;
      if (!o) throw new Error("There is nothing to save for this item.");
      let tried = "";
      if (o.kind === "block") {
        const past = await listSessions({ tool: page.tool, project: page.project, limit: 10 });
        const t = trial({ project: page.project, paths: o.paths }, (await Promise.all(past.map((r) => readSession(r).catch(() => null)))).filter(Boolean));
        tried = !t.tried ? "There is no earlier work here to try it on." : `Tried on ${t.tried} past actions in this project: it would have stopped ${t.stopped}${t.examples.length ? `, such as ${t.examples.join(", ")}` : ""}.`;
      }
      return { title: TITLE[o.kind], where: WHERE[o.kind](page, o), text: o.text, trial: tried };
    },
    "again-save"({ item, text }) {
      const o = offersFor(pick(item)).again;
      if (!o || typeof text !== "string") throw new Error("There is nothing to save for this item.");
      const saved = saveOne({ kind: o.kind, tool: page.tool, project: page.project, text, paths: o.paths });
      return { say: saved.kind === "rule" ? `Added to ${path.basename(saved.file)}: ${saved.added.trim()}` : saved.text };
    },
    decide({ item, what }) {
      const i = pick(item);
      if (what !== "fine" && what !== "not_useful") throw new Error("Unknown answer.");
      setState((s) => { s.decided[page.id] = { ...s.decided[page.id], [i.id]: what }; });
      return {};
    },
  };

  const server = http.createServer((req, res) => {
    answer(req, res).catch(() => { if (!res.headersSent) res.writeHead(400); res.end(); });
  });
  async function answer(req, res) {
    const own = `127.0.0.1:${server.address().port}`;
    const send = (code, body, type = "application/json", more = {}) => {
      res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-frame-options": "DENY", "cross-origin-resource-policy": "same-origin", ...more });
      res.end(type === "application/json" ? JSON.stringify(body) : body);
    };
    // A strange Host means another website is pointing its own name at us.
    if (req.headers.host !== own) return send(403, { error: "No." });
    const url = new URL(req.url, `http://${own}`);

    if (req.method === "GET" && url.pathname === "/page") {
      if (!same(url.searchParams.get("key"), key)) return send(403, "No.", "text/plain");
      return send(200, renderPage(page, { live: { token, nonce: crypto.randomBytes(12).toString("hex") }, decided: getState().decided[page.id], looks: looksOf(getState()) }), "text/html");
    }
    if (req.method === "GET" && url.pathname === "/alive") {
      if (!same(url.searchParams.get("key"))) return send(403, { error: "No." });
      viewers++;
      clearTimeout(timer);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      res.write(":\n\n");
      res.on("close", () => { viewers--; closeSoon(); });
      return;
    }
    if (req.method === "POST" && url.pathname.startsWith("/do/")) {
      const name = url.pathname.slice(4);
      if (req.headers.origin !== `http://${own}` || !same(req.headers["x-window-seat"]) || !Object.hasOwn(DO, name)) return send(403, { error: "No." });
      const parts = [];
      let size = 0;
      try {
        for await (const c of req) { size += c.length; if (size > 200_000) return send(413, { error: "Too much text." }); parts.push(c); }
        return send(200, await DO[name](JSON.parse(Buffer.concat(parts).toString("utf8") || "{}")));
      } catch (e) {
        return send(400, { error: e.message });
      }
    }
    send(404, "Not here.", "text/plain");
  }

  const stop = () => { clearTimeout(timer); server.close(); server.closeAllConnections(); };
  function closeSoon(wait = linger) {
    clearTimeout(timer);
    if (!viewers && fix.state !== "running") timer = setTimeout(stop, typeof wait === "number" ? wait : linger);
  }
  await new Promise((done, fail) => server.once("error", fail).listen(0, "127.0.0.1", done));
  closeSoon(patience);
  return { url: `http://127.0.0.1:${server.address().port}/page?key=${key}`, token, stop, closed: new Promise((done) => server.on("close", done)) };
}
