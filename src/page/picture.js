/** What the page draws. The boxes can come from a model, but what is broken comes only from checked findings. */
import { canFix } from "../actions/offers.js";
import { KIND } from "../words.js";

const STATE = { open: "broken", not_working: "broken", against: "broken", built_not_checked: "unsure", not_done: "missing", you: "you", missed: "you", choice: "you" };
const WORST = ["broken", "missing", "you", "unsure"];
const stateOf = (item) => STATE[item.type];
const clip = (t, max) => { t = String(t ?? "").replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t; };
const headline = (i) => i.title ?? i.question ?? i.text;
const chain = (boxes) => ({ boxes: boxes.map((b, i) => ({ id: `s${i}`, ...b })), arrows: boxes.slice(1).map((_, i) => ({ from: `s${i}`, to: `s${i + 1}` })) });

/** All findings, each with its plain and its technical words. */
export function itemsOf(p) {
  return [...p.needsYou, ...p.notFinished].map((i) => {
    const c = p.picture?.cards.find((x) => x.item === i.id);
    return { ...i, short: clip(c?.short || headline(i), 90), what: clip(c?.what || i.why_it_matters || i.why || (i.went_with ? `It went on with: ${i.went_with}` : ""), 220), fix: clip(c?.fix, 160), tech: clip(c?.tech || i.why_it_matters || i.why || i.went_with, 320), onlyYou: c?.who === "you", fixable: canFix(i, c) };
  });
}

/** The big drawing: how the thing works, with its weak spots. */
export function mainDrawing(p) {
  const items = [...p.needsYou, ...p.notFinished], m = p.picture;
  if (m?.boxes.length > 1) {
    const ids = new Set(m.boxes.map((b) => b.id));
    return {
      boxes: m.boxes.slice(0, 9).map((b) => {
        const about = items.filter((i) => b.items.includes(i.id));
        const states = about.map(stateOf), state = WORST.find((s) => states.includes(s));
        return { id: b.id, label: clip(b.label, 40), icon: b.icon, state, go: about.find((i) => stateOf(i) === state)?.id, has: about.map((i) => i.id), tip: about.map((i) => m.cards.find((c) => c.item === i.id)?.short ?? headline(i)).join(" · ") };
      }),
      arrows: m.arrows.filter((a) => ids.has(a.from) && ids.has(a.to) && a.from !== a.to).map(({ from, to }) => ({ from, to })),
    };
  }
  // Without a model: only what plain code knows.
  const f = p.facts, files = new Set(f.edits.map((e) => e.file)).size, last = f.checks.at(-1);
  const tested = f.lastCheckFailed ? { label: "Last test failed", state: "broken" } : f.neverChecked ? { label: "No test seen", state: "unsure" } : f.editedAfterCheck.length ? { label: "Changed after the last test", state: "unsure" } : last || f.looks?.length ? { label: "Tests ran" } : null;
  return chain([{ label: "You asked", icon: "chat" }, { label: `${files} ${files === 1 ? "file" : "files"} changed`, icon: "page" }, ...(tested ? [{ icon: "test", ...tested }] : []),
    ...(items.length ? [{ label: `${items.length} to look at`, icon: "person", state: "you", go: items[0].id }] : [])]);
}

/** One small drawing and one short line for each finding. */
export function cardOf(p, item) {
  const c = p.picture?.cards.find((x) => x.item === item.id), state = stateOf(item);
  const short = clip(c?.short || headline(item), 90);
  if (c?.scene.length > 1) return { short, kind: KIND[item.type], state, scene: chain(c.scene.slice(0, 3).map((s, i) => ({ label: clip(s.label, 40), icon: s.icon, state: i === c.hit ? state : undefined }))) };
  const two = {
    against: () => [{ label: clip(`You: ${item.quote}`, 48), icon: "person" }, { label: clip(item.why, 48), icon: "robot", state }],
    missed: () => [{ label: clip(item.question, 48), icon: "robot" }, { label: clip(item.went_with, 48), icon: "robot", state }],
    choice: () => (item.options?.length ? [{ label: clip(item.after || item.title, 48), icon: "robot", state }, { label: clip(`Or: ${item.options[0]}`, 48), icon: "person" }] : []),
  }[item.type]?.() ?? [];
  return { short, kind: KIND[item.type], state, scene: two.length ? { ...chain(two), arrows: item.type === "choice" ? [] : chain(two).arrows } : null };
}

const HARD = ["cannot", "outside_help"];
/** What can't be undone is never left out, however few things the person wants to see. */
export const isHard = (item) => item.type === "choice" && HARD.includes(item.undo);
export const isShown = (item, n, limit) => limit === "all" || n < limit || isHard(item);
