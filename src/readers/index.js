import { hideAll } from "../secrets.js";
import claudeCode from "./claude-code.js";
import antigravity from "./antigravity.js";
import codex from "./codex.js";
import copilot from "./copilot.js";
import grokBuild from "./grok-build.js";
import opencode from "./opencode.js";
import { oneTimeline } from "../session.js";
import { withoutOwnTurns } from "./own-turns.js";
import { addShellWrites } from "./shell-writes.js";

export const READERS = Object.fromEntries([claudeCode, codex, opencode, antigravity, copilot, grokBuild].map((r) => [r.id, r]));

/** Recent chats from every tool on this computer, newest first. A tool that can't be read never hides the others. */
export async function listSessions({ tool, project, limit = 20, since = 0, quick = false } = {}) {
  const readers = tool ? [READERS[tool]].filter(Boolean) : Object.values(READERS);
  const lists = await Promise.all(readers.map((r) => r.list({ project, limit, since, quick }).catch(() => [])));
  return lists.flat().sort((a, b) => b.at - a.at).slice(0, limit);
}

/** Reads one chat into the shared shape, with keys and passwords already hidden. */
export async function readSession(ref) {
  return hideAll(withoutOwnTurns(oneTimeline(addShellWrites(await READERS[ref.tool].read(ref)))));
}
