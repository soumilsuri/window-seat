#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { brief, isOurs, runFix } from "./actions/fix.js";
import { savedFor, undoOne } from "./actions/rules.js";
import { servePage } from "./actions/server.js";
import { findFacts } from "./facts.js";
import { INSTALLS, install, uninstall } from "./install.js";
import { reviewRun } from "./job.js";
import { ABOUT, MODES, NAMES, SETTINGS, looksOf } from "./looks.js";
import { openInBrowser, openPrivately } from "./open.js";
import { itemsOf } from "./page/picture.js";
import { READERS, listSessions, readSession } from "./readers/index.js";
import { CHECKS, NeedsHelper, depthFor } from "./reviewer/engine.js";
import { RUNNERS, installed } from "./reviewer/runners.js";
import * as study from "./study.js";
import { getState, home, loadRun, openRun, pastRuns, setState } from "./store.js";
import { COMMAND, KIND, ago, factLines, many, pageLines, whyLines } from "./words.js";

const HELP = `Window Seat shows what your AI agents built, and what they chose without you.

Run it as: ${COMMAND} <command>

  catchup [chat]     Review a chat and open its page
  choices            What was chosen for you in the last review
  why <number>       Why something was done, with proof
  fix <numbers|all>  Send items to a new chat to fix, then check them once
  rules [undo <id>]  What you saved: rules, reminders and blocks
  mode [name]        How a review looks: adhd = drawings, lazy = short plain text,
                     nerd = everything, technical. "mode lazy items=3" changes one
  open               Open the last page again
  list               Recent chats on this computer
  facts [chat]       What plain code can see, without any AI
  study              Measure Window Seat on your own past chats, and get a file with the numbers

  install <tool>     Add the skills, blocks and reminders to: ${INSTALLS.join(", ")}
  uninstall <tool>   Take them out again
                                 (Claude Code and Codex use their own plug-in system. See the README)

  [chat] is the start of a chat's id. Without it, the newest chat in this folder is used.

  --tool <name>    Only chats from: ${Object.keys(READERS).join(", ")}
  --with <name>    Let another tool's AI review. It will see the chat. Normally the chat's own tool does it
  --model <name>   Which AI model reviews
  --check <name>   quick, full or auto (full only for long jobs), for this time only
  --all            Look in every folder, not just this one
  --no-open        Don't open the browser
  --again          Review again, even if nothing changed
  --json           Answer as JSON
  --yes            Send a fix without showing it first`;

const { version: VERSION } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));

class Sorry extends Error {}

async function findChat(wanted, opt) {
  const all = await listSessions({ tool: opt.tool, limit: 2000 });
  const hits = all.filter((s) => s.id.startsWith(wanted));
  if (!hits.length) throw new Sorry(`No chat starts with "${wanted}". Try: ${COMMAND} list --all`);
  if (hits.length > 1) throw new Sorry(`"${wanted}" fits ${hits.length} chats. Give a few more letters.`);
  return hits[0];
}

/** Chats of this folder, or else of the project it is in. */
async function listHere(opt, limit) {
  if (opt.all) return listSessions({ tool: opt.tool, limit });
  for (let dir = process.cwd(), last = ""; dir !== last && dir !== os.homedir(); last = dir, dir = path.dirname(dir)) {
    const found = await listSessions({ tool: opt.tool, project: dir, limit });
    if (found.length) return found;
  }
  return [];
}

/** Newest chat with real work in it. The chat you ask from may be brand new and empty. */
async function pickChat(wanted, opt) {
  if (wanted) return readSession(await findChat(wanted, opt));
  const recent = await listHere(opt, 8);
  for (const ref of recent) {
    const session = await readSession(ref);
    if (!isOurs(session) && (session.actions.length || session.helpers.length || session.messages.length > 2)) return session;
  }
  throw new Sorry(`No chats with work in them were found in this folder. Try: ${COMMAND} list --all`);
}

function lastPage(opt) {
  const all = pastRuns(opt.all ? undefined : process.cwd());
  // A failed try never hides an earlier, finished review of the same chat.
  const last = all[0]?.reviewer.how === "none" ? all.find((p) => p.chat === all[0].chat && p.reviewer.how !== "none") ?? all[0] : all[0];
  if (!last) throw new Sorry(`Nothing has been reviewed in this folder yet. Start with: ${COMMAND} catchup`);
  return last;
}
/** "fix 1 3" means the last page here. A saved page names itself first: "fix <page> 1 3". */
function pageAndIds(ids, opt) {
  const run = ids[0]?.includes("-") && loadRun(ids[0]);
  return run?.page ? [run.page, ids.slice(1)] : [lastPage(opt), ids];
}
function pickItems(page, ids) {
  if (!ids.length) throw new Sorry(`Say which number, for example: ${COMMAND} fix 1 3`);
  if (ids.length === 1 && ids[0] === "all") {
    const all = itemsOf(page).filter((i) => i.fixable);
    if (!all.length) throw new Sorry("There is nothing on the last page that an agent can fix by itself.");
    return all;
  }
  return ids.map((id) => itemsOf(page).find((i) => i.id === id) ?? (() => { throw new Sorry(`There is no item ${id} on the last page. It has ${itemsOf(page).length}.`); })());
}

const open = (session, opt) => ({ ...openRun(session, opt), session, from: process.cwd() });

/** Starts the small local server on its own, so this command can end. */
function openPage(id) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [import.meta.filename, "serve", id], { detached: true, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let out = "";
    const end = (url) => { child.stdout.destroy(); child.unref(); done(url); };
    child.stdout.on("data", (d) => { out += d; if (out.includes("\n")) end(out.trim()); });
    child.on("error", () => end(null));
    child.on("exit", () => end(null));
  });
}

/** The page with working buttons, or the saved page when our server can't start. */
async function show(id, dir) {
  const url = await openPage(id);
  if (url) openPrivately(url, path.join(home(), "open"));
  else openInBrowser(path.join(dir, "page.html"));
}

async function finish(page, dir, opt) {
  if (opt.json) return console.log(JSON.stringify(page, null, 2));
  const looks = looksOf(getState());
  for (const l of pageLines(page, looks.all[looks.mode])) console.log(l);
  console.log(`\nPage: ${path.join(dir, "page.html")}`);
  if (opt["no-open"]) return;
  await show(page.id, dir);
}

async function runReview(run, opt) {
  if (opt.with && !Object.hasOwn(RUNNERS, opt.with)) throw new Sorry(`I can't review with "${opt.with}". Choose: ${Object.keys(RUNNERS).join(", ")}.`);
  const reviewer = opt["no-ai"] ? null : opt.with ?? run.session.tool;
  if (opt.check && !CHECKS.includes(opt.check)) throw new Sorry(`I don't know the check "${opt.check}". Choose: ${CHECKS.join(", ")}.`);
  const saved = getState().check, depth = depthFor(run.session, opt.check ?? (CHECKS.includes(saved) ? saved : "auto"));
  const old = loadRun(run.id)?.page;
  // A quick check is no answer when the full review is wanted. The other way round it is.
  if (old && old.reviewer.how !== "none" && !old.reviewer.partial && !((old.depth === "quick" || old.mode === "lazy") && depth === "full" && (opt.check || saved === "full"))) return finish(old, run.dir, opt);
  if (!opt.helper && reviewer && installed(reviewer)) console.error(`A separate ${RUNNERS[reviewer].name} run is reviewing this. It uses your own plan and takes ${depth === "quick" ? "about a minute" : "a few minutes"}.`);
  try {
    const page = await reviewRun(run, { reviewer, depth, model: opt.model, helper: opt.helper, onStep: (s) => console.error(s === "1-lazy" ? "  Taking one quick look" : s === "2-judge-choices" ? "  Looking for choices nobody made" : s === "2-judge-open" ? "  Looking for what is still open" : `  ${STEP[s[0]]}${s.match(/judge-(\d+)/) ? ` (part ${s.match(/judge-(\d+)/)[1]})` : ""}`) });
    await finish(page, run.dir, opt);
  } catch (e) {
    if (!(e instanceof NeedsHelper)) throw e;
    // For tools that can't start a second run from inside a chat.
    console.log(`WAITING FOR ${e.steps.length === 1 ? "ONE HELPER" : `${e.steps.length} HELPERS`}`);
    for (const s of e.steps) console.log(`- Give a new, clean helper only this instruction: "Read ${s.promptFile} and follow it. Write only the JSON answer to ${s.answerFile}. Change nothing else."`);
    console.log(`Then run: node "${import.meta.filename}" continue ${run.id} --check ${depth}`);
  }
}
const STEP = { 4: "Putting it in plain words", 1: "Making a checklist from your words", 2: "Checking the work", 3: "Comparing it with the final report" };

const COMMANDS = {
  async list(_, opt) {
    const found = await listHere(opt, 30);
    if (opt.json) return console.log(JSON.stringify(found, null, 2));
    if (!found.length) return console.log(opt.all ? "No chats found." : `No chats found in this folder. Try: ${COMMAND} list --all`);
    for (const s of found) console.log(`${s.id.slice(0, 13)}  ${READERS[s.tool].name.padEnd(12)} ${ago(s.at).padEnd(12)} ${opt.all ? `${path.basename(s.project).slice(0, 18).padEnd(19)}` : ""}${s.title.slice(0, 70)}`);
  },
  async catchup([wanted], opt) {
    await runReview(open(await pickChat(wanted, opt), opt), opt);
  },
  async continue([id], opt) {
    const run = loadRun(id ?? "");
    if (!run) throw new Sorry("That review wasn't found.");
    await runReview(run, { ...opt, helper: true });
  },
  choices(_, opt) {
    const page = lastPage(opt);
    const items = page.needsYou.filter((i) => i.type === "choice" || i.type === "missed");
    if (opt.json) return console.log(JSON.stringify(items, null, 2));
    if (page.reviewer.how === "none") throw new Sorry(`No reviewer has looked at this yet, so it isn't known. Try again with: ${COMMAND} catchup`);
    console.log(items.length ? items.flatMap((i) => whyLines(i, { proof: false })).join("\n") : "The reviewer found nothing big that was chosen without you.");
  },
  why(args, opt) {
    const [page, ids] = pageAndIds(args, opt);
    for (const i of pickItems(page, ids)) console.log(whyLines(i).join("\n"));
  },
  async fix(ids, opt) {
    const [page, wanted] = pageAndIds(ids, opt), items = pickItems(page, wanted), text = opt.text ? fs.readFileSync(opt.text, "utf8") : brief(items);
    if (!opt.yes) return console.log(`${text}\nNothing was sent. To send exactly this to a new ${RUNNERS[page.tool].name} chat, run it again with --yes. To change it first, save it in a file and add --text <file>.`);
    const r = await runFix({ page, items, text, doer: page.tool, reviewer: page.reviewer.tool ?? page.tool, dir: loadRun(page.id).dir, onStep: (s) => console.error(s) });
    for (const l of r.lines) console.log(`- ${l}`);
  },
  rules([what, id], opt) {
    if (what === "undo") {
      const { entry, note } = undoOne(id ?? "");
      return console.log(note || `Removed: ${entry.text}`);
    }
    const saved = opt.all ? getState().saved : savedFor(process.cwd());
    if (opt.json) return console.log(JSON.stringify(saved, null, 2));
    if (!saved.length) return console.log("Nothing saved for this folder.");
    for (const s of saved) console.log(`${s.id}  ${{ rule: "Rule", reminder: "Reminder", block: "Block" }[s.kind].padEnd(9)} ${s.text}${s.paths ? ` (${s.paths.join(", ")})` : ""}`);
    console.log(`\nTo remove one: ${COMMAND} rules undo <id>`);
  },
  /** "mode lazy", "mode lazy items=3 proof=on", "mode lazy reset", "mode check=full" */
  mode(words) {
    const [name, ...rest] = MODES.includes(words[0]) ? words : [null, ...words], change = {};
    for (const w of rest) {
      const [key, value = ""] = w.toLowerCase().split("=");
      if (w === "reset" && name) change.reset = true;
      else if (key === "check" && CHECKS.includes(value)) change.check = value;
      else if (name && Object.hasOwn(SETTINGS, key) && SETTINGS[key].read(value) != null) (change.look ??= {})[key] = SETTINGS[key].read(value);
      else throw new Sorry(`I don't understand "${w}". Modes: ${MODES.join(", ")}. Settings: ${Object.entries(SETTINGS).map(([k, x]) => `${k}= (${x.about})`).join(", ")}, or check=${CHECKS.join("|")}.`);
    }
    if (words.length) setState((s) => {
      if (name) s.mode = name;
      if (change.check) s.check = change.check;
      if (change.reset) delete s.looks[name];
      if (change.look) s.looks[name] = { ...s.looks[name], ...change.look };
    });
    const state = getState(), looks = looksOf(state);
    for (const m of MODES) console.log(`${m === looks.mode ? ">" : " "} ${NAMES[m].padEnd(5)} ${ABOUT[m]}  (${Object.entries(looks.all[m]).map(([k, v]) => `${k}=${v}`).join(" ")})`);
    console.log(`\nHow deep it checks: ${state.check}${state.check === "auto" ? " (the full review only for long jobs)" : ""}.`);
  },
  install([tool]) {
    if (!INSTALLS.includes(tool)) throw new Sorry(`Say which tool: ${INSTALLS.join(", ")}. For Claude Code and Codex, see the README.`);
    const files = install(tool);
    console.log(`Added for ${READERS[tool].name}:\n${files.map((f) => `  ${f}`).join("\n")}\nStart a new chat to use it. To remove it: ${COMMAND} uninstall ${tool}`);
  },
  uninstall([tool]) {
    if (!INSTALLS.includes(tool)) throw new Sorry(`Say which tool: ${INSTALLS.join(", ")}.`);
    const files = uninstall(tool);
    console.log(files.length ? `Removed ${files.length} files of ours.` : "There was nothing of ours to remove.");
    const rules = getState().saved.filter((s) => s.kind === "rule").length;
    if (rules) console.log(`${rules} saved ${rules === 1 ? "rule stays" : "rules stay"} in your projects' rule files. To take one out: ${COMMAND} rules undo <id>`);
  },
  /** What the panel beside the chat shows. */
  panel(_, opt) {
    const p = lastPage(opt), looks = looksOf(getState()), { words } = looks.all[looks.mode];
    const short = (i) => ({ id: i.id, kind: KIND[i.type], title: words === "plain" ? i.short : i.title ?? i.question ?? i.text });
    const none = p.reviewer.how === "none", all = itemsOf(p);
    console.log(JSON.stringify({
      summary: none ? p.reviewer.stopped?.why ?? "No reviewer has looked at this yet." : p.summary,
      needsYou: all.slice(0, p.needsYou.length).map(short), notFinished: all.slice(p.needsYou.length).map(short), nobodyChecked: p.nobodyChecked, hidden: p.hidden.length,
      note: none ? "Not known without a review." : "",
    }));
  },
  async open(_, opt) {
    const page = lastPage(opt);
    await show(page.id, loadRun(page.id).dir);
  },
  async serve([id]) {
    const run = loadRun(id ?? "");
    if (!run?.page) throw new Sorry("That page wasn't found.");
    const s = await servePage(run);
    // The small files that opened earlier pages have done their work.
    setTimeout(() => fs.rmSync(path.join(home(), "open"), { recursive: true, force: true }), 15_000).unref();
    console.log(s.url);
    process.stdout.on("error", () => {});
    await s.closed;
  },
  /** start [count] | run | show | answer <chat> 1,2,4 missed=0 | drop <chat> | end easy=4 again=yes saved=yes note="..." | total <files> */
  async study([what = "status", ...rest], opt) {
    const set = Object.fromEntries(rest.filter((w) => w.includes("=")).map((w) => [w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)])), plain = rest.filter((w) => !w.includes("="));
    const list = (s) => { for (const [i, c] of s.chats.entries()) console.log(`${String(i + 1).padStart(2)}. [${c.kinds.join(", ")}] ${study.nameOf(c)}`); };
    if (what === "start") {
      if (study.exists() && !opt.again) throw new Sorry("A test is already going. Go on with: study run. Or start over with: study start --again");
      const count = Number(plain[0] ?? 10);
      if (!(count >= 1 && count <= 30)) throw new Sorry("Say how many chats, from 1 to 30.");
      const s = await study.start({ tool: opt.tool, count, version: VERSION, onStep: (t) => console.error(`  ${t}`) });
      if (!s.chats.length) throw new Sorry("No finished chats with real work were found in the last 180 days.");
      list(s);
      return console.log(`\nNothing was sent yet. Leave one out with: study drop <number>. Then: study run`);
    }
    if (what === "drop") return list(study.drop(Number(plain[0])));
    if (what === "run") {
      const r = await study.run({ model: opt.model, onStep: (t) => console.error(`  ${t}`) });
      return console.log(r.stop ? `Stopped early: ${r.say}\nNothing is lost. Later, go on with: study run\nChats that are ready can be judged now with: study show` : "All chats are reviewed. Now: study show");
    }
    if (what === "answer") study.answer(Number(plain[0]), plain.slice(1).join(","), set.missed);
    if (what === "show" || what === "answer") {
      const { chats } = study.need(), n = chats.findIndex((c) => c.ours && !study.isDone(c));
      if (n < 0) return console.log(chats.every(study.isDone) ? "Every chat is judged. Now: study end" : "Nothing to judge yet. Go on with: study run");
      const c = chats[n], asked = study.questionsFor(c);
      console.log(`CHAT ${n + 1} of ${chats.length}. ${study.nameOf(c)}\n`);
      asked.forEach((q, i) => console.log(`${i + 1}) ${q.title}\n   ${q.detail}`));
      if (!asked.length) console.log("It found nothing wrong in this chat.");
      return console.log(`\nFor each one: ${Object.entries(study.ANSWERS).map(([k, v]) => `${k} = ${v}`).join("; ")}.\nAnd: how many real problems do you know of that are not listed?\nThen: study answer ${n + 1} ${asked.map(() => "_").join(",") || ""} missed=_`.replace(/ +/g, " "));
    }
    if (what === "end") {
      const { easy, again, saved, note = "" } = set;
      if (!/^[1-5]$/.test(easy ?? "") || !/^(yes|maybe|no)$/.test(again ?? "") || !/^(yes|same|no)$/.test(saved ?? "")) throw new Sorry('Say: study end easy=<1 to 5> again=<yes|maybe|no> saved=<yes|same|no> note="<in your own words>"');
      const open = study.need().chats.filter((c) => !study.isDone(c)).length;
      console.log(`The results are in: ${study.finish({ easy: Number(easy), again, saved, note: note.slice(0, 600) })}${open ? `\n${many(open, "chat")} not judged yet. You can go on and run this again.` : ""}`);
      return console.log("It has numbers, kinds of chats and your own note. No text, names or folders from your chats.");
    }
    if (what === "total") {
      if (!plain.length) throw new Sorry("Say which result files.");
      return console.log(JSON.stringify(study.totals(plain.map((f) => JSON.parse(fs.readFileSync(f, "utf8")))), null, 2));
    }
    if (what !== "status") throw new Sorry("Say: study start, run, show, answer, drop, end or total.");
    const s = study.need();
    console.log(`${s.chats.filter((c) => c.ours).length} of ${s.chats.length} reviewed, ${s.chats.filter(study.isDone).length} judged.`);
  },
  async facts([wanted], opt) {
    const session = await pickChat(wanted, opt);
    const facts = findFacts(session);
    if (opt.json) return console.log(JSON.stringify({ project: session.project, facts, gaps: session.gaps }, null, 2));
    for (const l of factLines(facts)) console.log(`${l.level === "look" ? "!" : "-"} ${l.text}`);
    for (const g of session.gaps) console.log(`? ${g}`);
  },
};

export async function main(argv) {
  const { values: opt, positionals: [name = "help", ...rest] } = parseArgs({
    args: argv, allowPositionals: true,
    options: { tool: { type: "string" }, all: { type: "boolean" }, json: { type: "boolean" }, again: { type: "boolean" }, yes: { type: "boolean" }, helper: { type: "boolean" },
      with: { type: "string" }, check: { type: "string" }, model: { type: "string" }, text: { type: "string" }, "no-open": { type: "boolean" }, "no-ai": { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  if (opt.help || name === "help") return console.log(HELP);
  if (!Object.hasOwn(COMMANDS, name)) throw new Sorry(`I don't know "${name}".\n\n${HELP}`);
  if (opt.tool && !Object.hasOwn(READERS, opt.tool)) throw new Sorry(`I don't know the tool "${opt.tool}". I can read: ${Object.keys(READERS).join(", ")}.`);
  await COMMANDS[name](rest, opt);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e instanceof Sorry || e.sorry || e.code?.startsWith("ERR_PARSE_ARGS") ? e.message : `Something went wrong in Window Seat: ${e.message}`);
  process.exitCode = 1;
});
