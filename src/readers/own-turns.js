import { setReport } from "../session.js";

const CALLS_US = /\bwindow-seat(?:@[\w.-]+)?["']?\s+(?:catchup|choices|why|fix|rules|review|facts|list|open|continue|offer)\b|window-seat[^\n"']*[\\/]src[\\/]cli\.js|\bWINDOW_SEAT\w*\/src\/cli\.js|PLUGIN_ROOT[}"']*\/src\/cli\.js/;
const ASKS_US = /^(?:[/$@]window-seat(?:[:\s]|$)|window-seat\s+(?:catchup|choices|why|fix|rules|list|open|facts)\b)/i;
/** Loading our skill, or reading its file. */
const PART_OF_IT = /window-seat/i;

/** Asking for a review isn't part of the work, so those turns are left out. */
export function withoutOwnTurns(session) {
  const turns = session.messages.filter((m) => m.who === "user").map((m) => m.n);
  for (const [i, from] of turns.entries()) {
    const to = turns[i + 1] ?? Infinity;
    const inTurn = (e) => e.n >= from && e.n < to;
    const actions = session.actions.filter(inTurn);
    const asked = ASKS_US.test(session.messages.find((m) => m.n === from).text);
    const calls = actions.some((a) => a.kind === "command" && CALLS_US.test(a.target));
    if (!asked && !calls) continue;
    const edited = [...actions, ...session.helpers.filter(inTurn).flatMap((h) => h.session.actions)].some((a) => a.kind === "edit");
    const onlyUs = actions.every((a) => PART_OF_IT.test(a.target)) && !session.helpers.some(inTurn);
    if (edited || !(asked || onlyUs)) {
      // Real work happened too, so only our own commands go.
      session.actions = session.actions.filter((a) => !(inTurn(a) && a.kind === "command" && CALLS_US.test(a.target)));
      continue;
    }
    for (const key of ["messages", "actions", "questions", "helpers"]) session[key] = session[key].filter((e) => !inTurn(e));
  }
  return setReport(session);
}
