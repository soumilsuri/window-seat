import { findFacts } from "./facts.js";
import { listSessions, readSession } from "./readers/index.js";
import { isOurs } from "./actions/fix.js";
import { getState, pastRuns, setState } from "./store.js";
import { COMMAND, ago, many } from "./words.js";

const WEEK = 7 * 86_400_000;
const QUIET = 60_000;
const ASK = { "claude-code": "/window-seat:catchup", codex: "$window-seat:catchup", opencode: "/window-seat-catchup", antigravity: "/window-seat-catchup", copilot: "/window-seat-catchup", "grok-build": "/window-seat-catchup" };

/** Big enough that a person can't remember it all. */
export const isBig = (facts, session) =>
  new Set(facts.edits.map((e) => e.file)).size >= 8 || facts.edits.length >= 20 || session.helpers.length >= 3;

/** One line about the last finished big job here, or nothing. Said once per chat, ever. */
export async function offerFor({ tool, project, not }) {
  const refs = await listSessions({ tool, project, limit: 3, since: Date.now() - WEEK, quick: true });
  const ref = refs.find((r) => r.id !== not);
  // Only the last job counts. A chat that changed just now is probably still going.
  if (!ref || ref.size > 80_000_000 || Date.now() - ref.at < QUIET) return "";
  if (getState().offered.includes(ref.id) || pastRuns(project).some((p) => p.chat === ref.id)) return "";
  if (ref.helpersAt && Date.now() - ref.helpersAt < QUIET) return "";
  const session = await readSession(ref), facts = findFacts(session);
  // Without a last word from the agent, it isn't finished yet, so we ask again another time.
  if (!session.finalReport || isOurs(session) || !isBig(facts, session)) return "";
  const already = setState((s) => { if (s.offered.includes(ref.id)) return true; s.offered = [...s.offered, ref.id].slice(-500); return false; });
  if (already) return "";
  const files = new Set(facts.edits.map((e) => e.file)).size;
  return `Window Seat: a big job finished here ${ago(ref.at)} (${many(files, "file")}${facts.helpers ? `, ${many(facts.helpers, "helper")}` : ""}). To see if it did what you meant: ${ASK[tool] ?? `${COMMAND} catchup`} ${ref.id.slice(0, 13)}`;
}
