/**
 * The one shape every reader returns. Nothing after a reader knows which tool it came from.
 * After `oneTimeline`, every event of the main agent and all helpers has its own `n`, in the order things happened.
 *
 * @typedef {{ n: number, who: "user" | "agent", text: string }} Message
 * @typedef {{ n: number, kind: "edit" | "command" | "other", target: string, before?: string, after?: string, ok?: boolean, output?: string, deleted?: boolean }} Action
 * @typedef {{ n: number, text: string, answeredBy: "user" | "nobody", answer?: string }} Question
 * @typedef {{ n: number, toldTo: string | null, session: Session }} Helper
 * @typedef {{
 *   tool: string, id: string, project: string, startedAt: string, endedAt: string,
 *   messages: Message[], actions: Action[], questions: Question[],
 *   shortenedAt: number[], helpers: Helper[], finalReport?: string, gaps: string[]
 * }} Session
 */

/** Collects events in order and hands out the shared counter. */
export class SessionBuilder {
  #n = 0;
  #t = 0;

  constructor(tool, id) {
    this.session = {
      tool, id, project: "", startedAt: "", endedAt: "",
      messages: [], actions: [], questions: [], shortenedAt: [], helpers: [], gaps: [],
    };
  }

  time(at) {
    if (!at) return;
    const ms = new Date(at).getTime();
    if (!Number.isFinite(ms)) return;
    this.#t = ms;
    const iso = new Date(ms).toISOString();
    if (!this.session.startedAt || iso < this.session.startedAt) this.session.startedAt = iso;
    if (iso > this.session.endedAt) this.session.endedAt = iso;
  }

  #next() {
    return { n: ++this.#n, t: this.#t };
  }

  message(who, text) {
    text = (text ?? "").trim();
    if (!text) return;
    // Some tools save one message twice in a row. Said again after something else happened, it counts.
    const last = this.session.messages.at(-1);
    if (last?.n === this.#n && last.who === who && last.text === text) return;
    this.session.messages.push({ ...this.#next(), who, text });
  }

  action(kind, target, more = {}) {
    const action = { ...this.#next(), kind, target, ...more };
    this.session.actions.push(action);
    return action;
  }

  question(text, answer) {
    this.session.questions.push({
      ...this.#next(), text,
      ...(answer ? { answeredBy: "user", answer } : { answeredBy: "nobody" }),
    });
  }

  /** Call when the helper starts. `session` can be filled in later. */
  helper(toldTo, session = null) {
    const helper = { ...this.#next(), toldTo, session };
    this.session.helpers.push(helper);
    return helper;
  }

  shortened() {
    this.session.shortenedAt.push(this.#next());
  }

  gap(text) {
    if (!this.session.gaps.includes(text)) this.session.gaps.push(text);
  }

  finish() {
    return setReport(this.session);
  }
}

/** The report is the last thing the agent said, as long as the person hasn't spoken since. */
export function setReport(session) {
  const last = session.messages.at(-1);
  if (last?.who === "agent") session.finalReport = last.text;
  else delete session.finalReport;
  return session;
}

export const allHelpers = (session) =>
  session.helpers.flatMap((h) => [h, ...allHelpers(h.session)]);

/** Gives every event one shared number. Helpers' work is placed by time, or right after they were started. */
export function oneTimeline(session) {
  const eventsOf = (s) =>
    [...s.messages, ...s.actions, ...s.questions, ...s.shortenedAt, ...s.helpers]
      .sort((a, b) => a.n - b.n)
      .flatMap((e) => ("toldTo" in e ? [e, ...eventsOf(e.session)] : [e]));
  // A command and the edits read from it share a number, so they keep sharing one.
  const seen = new Map();
  let n = 0;
  for (const e of eventsOf(session).sort((a, b) => a.t - b.t)) {
    const key = e.from ?? e;
    if (!seen.has(key)) seen.set(key, ++n);
    e.n = seen.get(key);
    delete e.t;
    delete e.from;
    delete e.cwd;
  }
  // Tools don't always save things in the order they happened.
  for (const s of [session, ...allHelpers(session).map((h) => h.session)]) {
    for (const key of ["messages", "actions", "questions", "helpers"]) s[key].sort((a, b) => a.n - b.n);
    s.shortenedAt = s.shortenedAt.map((e) => e.n).sort((a, b) => a - b);
    setReport(s);
  }
  return session;
}

export const slash = (p) => p.replaceAll("\\", "/");

/** Path inside the project when possible, so pages and proof stay short. */
export function shortPath(file, project) {
  const f = slash(file), p = slash(project).replace(/\/$/, "");
  return p && f.toLowerCase().startsWith(p.toLowerCase() + "/") ? f.slice(p.length + 1) : f;
}
