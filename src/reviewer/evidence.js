import fs from "node:fs";
import path from "node:path";
import { hideSecrets } from "../secrets.js";
import { allHelpers, shortPath } from "../session.js";

const RULE_FILES = ["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".cursorrules", ".github/copilot-instructions.md"];
const WITHHELD = "(More was said here. It isn't part of what you are given, so don't mention it.)";

/** Shortens long text but keeps both ends, and says so. */
export function clip(text, max) {
  text ??= "";
  if (text.length <= max) return text;
  const tail = Math.floor(max / 3);
  return `${text.slice(0, max - tail)}\n[... ${text.length - max} characters left out ...]\n${text.slice(-tail)}`;
}

const askedText = (q) => `#${q.n} AGENT ASKED: ${q.text}\n${q.answeredBy === "user" ? `USER ANSWERED: ${q.answer}` : "NOBODY ANSWERED."}`;

export function chatText(session, { withReport = false } = {}) {
  const report = !withReport && session.finalReport ? session.messages.at(-1) : null;
  const events = [
    ...session.messages.map((m) => [m.n, `#${m.n} ${m.who === "user" ? "USER" : "AGENT"}:\n${m === report ? WITHHELD : clip(m.text, m.who === "user" ? 20000 : 4000)}`]),
    ...session.questions.map((q) => [q.n, askedText(q)]),
    ...session.shortenedAt.map((n) => [n, `#${n} --- the chat was shortened here; the agent may have lost earlier details ---`]),
  ];
  return events.sort((a, b) => a[0] - b[0]).map((e) => e[1]).join("\n\n");
}

export function actionText(a, project) {
  const status = a.ok === false ? "FAILED" : a.ok === true ? "ok" : "result unknown";
  if (a.kind === "edit") {
    const what = a.after == null ? "changed by a command" : a.deleted ? "deleted" : a.before ? "changed" : "created";
    return `#${a.n} EDIT (${status}, ${what}) ${shortPath(a.target, project)}`;
  }
  const out = a.output?.trim() ? `\n${clip(a.output.trim(), 1200).split("\n").map((l) => `    ${l}`).join("\n")}` : "";
  return `#${a.n} ${a.kind === "command" ? "COMMAND" : "TOOL"} (${status}) ${clip(a.target, 3000)}${out}`;
}

const marked = (text, sign) => (text ? clip(text, 12000).split(/\r?\n/).map((l) => `${sign} ${l}`).join("\n") : "");

function changesText(session) {
  const byFile = Map.groupBy(session.actions.filter((a) => a.kind === "edit" && a.ok !== false && a.after != null), (a) => shortPath(a.target, session.project));
  return [...byFile].map(([file, edits]) =>
    `## ${file}\n\n${edits.map((a) => [`#${a.n}`, marked(a.before, "-"), marked(a.after, "+")].filter(Boolean).join("\n")).join("\n\n")}`).join("\n\n");
}

export function rulesText(project) {
  if (!project) return "";
  return RULE_FILES.flatMap((name) => {
    try {
      return [`## ${name}\n\n${clip(hideSecrets(fs.readFileSync(path.join(project, name), "utf8")), 20000)}`];
    } catch {
      return [];
    }
  }).join("\n\n");
}

/** Writes everything the reviewer may read, and returns the files. The agent's final report is never written here. */
export function writeEvidence(session, facts, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  const put = (name, text) => {
    if (!text) return;
    // Another helper may be reading these right now, so nothing is written twice.
    const file = path.join(dir, name);
    if (!fs.existsSync(file) || fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text);
    files.push({ name, text });
  };
  put("chat.md", chatText(session));
  put("actions.md", session.actions.map((a) => actionText(a, session.project)).join("\n"));
  put("changes.md", changesText(session));
  put("rules.md", rulesText(session.project));
  put("facts.json", JSON.stringify(facts, null, 2));
  allHelpers(session).forEach((h, i) => {
    const s = h.session;
    put(`helper-${i + 1}.md`, [
      `# Helper ${i + 1}, started at #${h.n}`,
      `## What the helper was told\n\n#${h.n} ${h.toldTo ?? "(We couldn't read this.)"}`,
      `## What it said back\n\n#${s.messages.at(-1)?.n ?? h.n} ${clip(s.finalReport ?? "(nothing)", 6000)}`,
      `## What it did\n\n${s.actions.map((a) => actionText(a, session.project)).join("\n")}`,
      changesText(s),
    ].join("\n\n"));
  });
  return files;
}

/** The numbers of everything the person said. Each has to end up on the checklist or be named as left out. */
export const said = (session) => [...session.messages.filter((m) => m.who === "user"), ...session.questions.filter((q) => q.answeredBy === "user")].map((m) => m.n);

/** The person's own words only, for the checklist step. Long messages are cut only when all of them together are too long. */
export function userWords(session, max = 200_000) {
  const all = [
    ...session.messages.filter((m) => m.who === "user").map((m) => ({ n: m.n, text: m.text })),
    ...session.questions.filter((q) => q.answeredBy === "user").map((q) => ({ n: q.n, text: `(answering "${q.text}") ${q.answer}` })),
  ].sort((a, b) => a.n - b.n);
  const show = (limit) => all.map((m) => `#${m.n}\n${clip(m.text, limit)}`).join("\n\n");
  let limit = Infinity, text = show(limit);
  for (limit = 40_000; text.length > max && limit > 100; limit = Math.floor(limit / 2)) text = show(limit);
  if (limit < 40_000) session.gaps = [...new Set([...session.gaps, "Your messages were too long to read in full, so parts of the longest ones were left out."])];
  return text;
}
