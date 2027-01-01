import fs from "node:fs";
import path from "node:path";
import { SessionBuilder, oneTimeline } from "../src/session.js";

/** Writes the job's project to `dir` and returns its session in the shared shape. */
export function buildJob(job, dir) {
  for (const [file, text] of Object.entries(job.files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
  return oneTimeline(toSession(job.name, job.events, dir));
}

function toSession(id, events, project) {
  const b = new SessionBuilder("claude-code", id);
  b.session.project = project;
  b.time("2027-01-01T09:00:00Z");
  for (const e of events) {
    if (e.user) b.message("user", e.user);
    else if (e.agent) b.message("agent", e.agent);
    else if (e.edit) b.action("edit", path.join(project, e.edit), { before: e.before, after: e.after, ok: true });
    else if (e.run) b.action("command", e.run, { ok: e.ok, output: e.output });
    else if (e.ask) b.question(e.ask, e.answer);
    else if (e.shortened) b.shortened();
    else if (e.helper) b.helper(e.helper, toSession(`${id}-helper`, e.events, project));
  }
  return b.finish();
}
