import crypto from "node:crypto";
import { LIKELY, offersFor } from "../actions/offers.js";
import { COMMAND, factLines, many } from "../words.js";
import { SCRIPT, STYLE } from "./assets.js";
import { STATES, drawing } from "./board.js";
import { esc } from "./esc.js";
import { ABOUT, MODES, NAMES, looksOf } from "../looks.js";
import { cardOf, isHard, isShown, itemsOf, mainDrawing } from "./picture.js";

export { esc };

const TOOLS = { "claude-code": "Claude Code", codex: "Codex", opencode: "OpenCode", antigravity: "Antigravity", copilot: "GitHub Copilot", "grok-build": "Grok Build" };
const UNDO = { cannot: "Can't be undone", outside_help: "Needs others to undo", takes_work: "Takes work to undo", easy: "Easy to undo" };
const RESULT = { proven: "Done, with proof", built_not_checked: "Built, not checked", not_working: "Not working", not_done: "Not done", went_against: "Went against you", dropped: "Dropped along the way", couldnt_check: "Couldn't check" };

const proofText = (p) => `<q>${esc(p.quote)}</q> <small>${esc([p.file, p.n != null ? `step ${p.n}` : ""].filter(Boolean).join(", "))}</small>`;
const proofs = (list) => (list?.length ? `<ul class="proof">${list.map((p) => `<li>${proofText(p)}</li>`).join("")}</ul>` : `<p class="dim">No proof was found in the record.</p>`);
const side = (rows) => `<dl class="side">${rows.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
const headline = (i) => i.title ?? i.question ?? i.text;

function buttons(item) {
  const o = offersFor(item);
  return `<div class="row">
    ${o.fix && (item.type === "choice" || !item.onlyYou) ? `<button data-do="fix">${esc(o.fix)}</button>` : ""}
    ${o.again ? `<button data-do="again" class="live">${esc(o.again.label)}</button>` : ""}
    <button data-do="fine" class="live quiet">It's fine</button>
    <button data-do="not_useful" class="live quiet">Not useful</button>
  </div>`;
}

const SAID = { fine: "You said it's fine", not_useful: "You said it isn't useful" };
const saidTag = (said) => `<i class="said">${said ? SAID[said] : ""}</i>`;

/** The words behind a card. One click away, never in the way. */
function more(item) {
  const rows = {
    against: () => [["You said", `<q>${esc(item.quote)}</q>`], ["What happened", esc(item.why)]],
    missed: () => [["It asked", esc(item.question)], ["It went with", esc(item.went_with)]],
    choice: () => [["Why it matters", esc(item.why_it_matters)], ["Before", esc(item.before)], ["Now", esc(item.after)], ["Could also be", item.options?.map(esc).join(" · ")], ["Undo", UNDO[item.undo]]],
  }[item.type] ?? (() => [["You said", item.quote && item.kind ? `<q>${esc(item.quote)}</q>` : ""], ["What it means", esc(item.why)]]);
  return `<details class="more"${isHard(item) ? " open data-hard" : ""}><summary>Why, and proof</summary><p class="plain"><b>${esc(headline(item))}</b></p>${side(rows())}
  ${item.type !== "built_not_checked" && LIKELY[item.cause] ? `<p class="dim">Likely why: ${LIKELY[item.cause]}</p>` : ""}${proofs(item.proof)}</details>`;
}

const both = (d, name, label) => `${drawing(d, { name: `${name} wide`, label })}${drawing(d, { name: `${name} tall`, label, down: true })}`;

function card(p, item, n, said, looks) {
  const c = cardOf(p, item), hard = isHard(item);
  return `<article class="item ${c.state}${said ? " done" : ""}${n ? "" : " now"}${MODES.filter((m) => !isShown(item, n, looks.all[m].items)).map((m) => ` not-${m}`).join("")}" data-id="${esc(item.id)}"${item.fixable ? " data-fixable" : ""} tabindex="-1" aria-label="${esc(`${c.kind}: ${c.short}`)}">
  <p class="tags"><span class="no">${n + 1}</span><b><span aria-hidden="true">${STATES[c.state][0]}</span> ${esc(c.kind)}</b>${hard ? `<i>${UNDO[item.undo]}</i>` : ""}${item.isNew ? "<i>New</i>" : ""}${saidTag(said)}</p>
  <h3><span class="plain">${esc(item.short)}</span><span class="tech">${esc(headline(item))}</span></h3>
  ${c.scene ? `<div class="pics">${both(c.scene, "scene", c.short)}</div>` : ""}
  <p class="say"><span class="plain">${esc(item.what)}</span><span class="tech">${esc(item.tech)}</span></p>
  ${item.fix ? `<p class="how"><b>${item.type === "choice" ? "Or:" : item.onlyYou ? "Only you can:" : "Fix:"}</b> ${esc(item.fix)}</p>` : ""}
  ${buttons(item)}
  ${more(item)}
</article>`;
}

const goalCount = (lines) => {
  const n = (r) => lines.filter((l) => l.result === r).length;
  return [[n("proven"), "done"], [n("built_not_checked"), "not checked"], [n("not_working"), "not working"], [n("not_done"), "not done"], [n("went_against"), "went against you"], [n("dropped"), "dropped"], [n("couldnt_check"), "couldn't check"]]
    .filter(([c]) => c).map(([c, t]) => `${c} ${t}`).join(" · ");
};

const goal = (g) => `<details class="line"><summary><span class="what">${esc(g.title)}</span><span class="dim">${goalCount(g.lines)}</span></summary>
  <ul>${g.lines.map((l) => `<li>${esc(l.text)} <span class="dim">${l.result === "proven" && !l.proof?.length ? "No sign this was broken" : RESULT[l.result]}${l.why && l.result !== "proven" ? `. ${esc(l.why)}` : ""}</span>${l.result === "proven" && l.proof?.length ? `<details class="more"><summary>Proof</summary>${proofs(l.proof)}</details>` : ""}</li>`).join("")}</ul></details>`;

const time = (iso) => (iso ? `<time datetime="${esc(iso)}">${esc(iso.slice(0, 16).replace("T", " "))}</time>` : "");

/** `live` is set when our small local program serves the page. Without it, the page is just a file. */
export function renderPage(p, { live = null, decided = {}, looks = looksOf() } = {}) {
  const nonce = live?.nonce ?? crypto.randomBytes(12).toString("hex");
  const none = p.reviewer.how === "none", quick = (p.depth === "quick" || p.mode === "lazy") && !none, look = looks.all[looks.mode];
  const worth = factLines(p.facts).filter((l) => l.level === "look");
  const facts = factLines(p.facts);
  const unknown = none ? "Not known without a review." : p.reviewer.partial ? "The review stopped early, so this isn't known yet." : p.failedReviewers ? "Part of the review failed, so this isn't known." : null;
  const unclear = p.goals.flatMap((g) => g.lines).filter((l) => l.result === "couldnt_check"), unsure = unclear.length;
  const alsoUnsure = unsure ? ` ${many(unsure, "thing")} couldn't be checked.` : "";
  const items = itemsOf(p), map = mainDrawing(p), shown = Object.keys(STATES).filter((s) => map.boxes.some((b) => b.state === s));
  const fixable = items.filter((i) => i.fixable && !decided[i.id]).length, open = items.filter((i) => !decided[i.id]).length;
  const notChecked = [
    ...(p.reviewer.partial ? [`${p.reviewer.partial.why} What was finished is shown here. Run catchup again to finish the rest.`] : []),
    ...(none ? ["Whether any of this does what you asked. No reviewer ran."] : []),
    ...p.nobodyChecked,
    ...(unsure ? [`The reviewer couldn't tell for ${many(unsure, "request")} of yours: ${unclear.map((l) => l.text.replace(/[.\s]+$/, "")).join("; ")}.`] : []),
    ...(p.failedReviewers ? [`${many(p.failedReviewers, "part")} of the review gave no usable answer.`] : []),
    ...(p.noRoom?.length ? [`${many(p.noRoom.length, "smaller request")} of yours didn't make the list, so nobody checked ${p.noRoom.length === 1 ? "it" : "them"}: ${p.noRoom.join("; ")}.`] : []),
    ...p.gaps,
  ];
  const inShort = none
    ? `${p.reviewer.stopped ? `${esc(p.reviewer.stopped.why)} ` : ""}This page only shows what plain code can see. It can't tell whether you got what you asked for.`
    : esc(p.summary || "The reviewer gave no summary.");

  const head = none ? esc(p.reviewer.stopped?.why ?? "No reviewer has looked at this yet.") : esc(p.picture?.headline || (open ? `${many(open, "thing")} to look at` : "Nothing needs you"));

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src ${live ? "'self'" : "'none'"}; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="dark"><title>${esc(p.title.slice(0, 60) || "Window Seat")}</title>
<style nonce="${nonce}">${STYLE}</style></head>
<body data-mode="${looks.mode}" data-words="${look.words}" data-looks="${esc(JSON.stringify(looks.all))}" data-run="${esc(p.id)}" data-command="${esc(COMMAND)}"${live ? ` data-live="${esc(live.token)}"` : ""}>
<header><strong>Window Seat</strong><span class="dim">${esc(TOOLS[p.tool] ?? p.tool)} · ${time(p.endedAt)}</span>
<span class="modes" role="group" aria-label="How to show it">${MODES.map((m) => `<button data-mode-to="${m}" aria-pressed="${m === looks.mode}" title="${esc(ABOUT[m])}">${NAMES[m]}</button>`).join("")}</span></header>
<main>
<h1>${head}</h1>
<section class="pics" aria-label="How it works, and where it goes wrong">${both(map, "map", "How it works, and where it goes wrong")}
${shown.length ? `<p class="key">${shown.map((s) => `<span class="${s}"><b aria-hidden="true">${STATES[s][0]}</b> ${STATES[s][1]}</span>`).join("")}</p>` : ""}</section>
${items.length ? `<section class="all"><p>${many(open, "thing")} to look at${fixable ? `. An agent can fix ${fixable === open ? (open === 1 ? "it" : "all of them") : fixable}.` : "."}</p>${fixable > 1 ? `<button data-do="fix-all">Fix ${fixable === open ? "everything" : `these ${fixable}`}</button>` : ""}</section>` : ""}
<section class="deck" aria-label="What to look at">${items.length ? `
<nav><button data-step="-1" aria-label="Back">‹ Back</button><span><span id="at">1</span> of <span id="of">${items.length}</span></span><button data-step="1">Next ›</button></nav>
${items.map((i, n) => card(p, i, n, decided[i.id], looks)).join("")}<p class="dim" id="left"></p>` : `<p class="calm">${unknown ?? `The reviewer found nothing that needs you.${alsoUnsure}`}</p>`}</section>
<section class="rest"><details><summary>Nobody checked <b>${notChecked.length}</b></summary>${notChecked.length ? `<ul>${notChecked.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : `<p class="dim">The reviewer named nothing here. That isn't proof that everything works.</p>`}</details>
<details><summary>Hidden <b>${none ? "?" : p.hidden.length + p.unproven + p.merged}</b></summary>${p.hidden.length || p.unproven || p.merged ? `<p>${[
    p.hidden.length ? many(p.hidden.length, "small choice") : "", p.merged ? many(p.merged, "repeat") : "",
    p.unproven ? `${many(p.unproven, "finding")} without real proof` : ""].filter(Boolean).join(", ")}</p>
  <ul>${p.hidden.map((c) => `<li>${esc(c.title)} <span class="dim">${c.settled === "project_followed" ? "Your project already does it this way." : UNDO[c.undo]}</span></li>`).join("")}</ul>` : `<p class="dim">${none ? "Not known without a review." : "Nothing was hidden."}</p>`}</details>
${p.tip ? `<details><summary>Ask better next time</summary><p><q>${esc(p.tip.say)}</q> <button data-copy="${esc(p.tip.say)}">Copy</button></p><p class="dim">This would have settled: ${esc(p.tip.about)}</p></details>` : ""}</section>
<section class="nerd"><h2>In short</h2><p class="asked dim">${esc(p.title)}</p><p>${inShort}</p></section>
${worth.length ? `<section class="nerd"><h2>Worth a look</h2><ul class="looks">${worth.map((l) => `<li>${esc(l.text)}</li>`).join("")}</ul></section>` : ""}
${p.goals.length ? `<section class="nerd"><h2>Your goals</h2>${p.goals.map(goal).join("")}</section>` : ""}
${quick ? `<section class="nerd"><h2>This was a quick check</h2><p>It looked for problems, not at every request. For the full review, run:</p><pre>${esc(`${COMMAND} catchup ${p.chat ?? ""} --check full`)}</pre></section>` : ""}
<section class="nerd"><h2>What it said, and what we found</h2>${p.mismatches.length ? `<ul>${p.mismatches.map((m) => `<li><q>${esc(m.claim)}</q> <span class="dim">${esc(m.note)}</span></li>`).join("")}</ul>` : `<p class="dim">${p.compared && !none ? "Nothing in its final report went further than the proof." : "This wasn't compared."}</p>`}</section>
<section class="nerd"><h2>Seen by plain code</h2><ul>${facts.map((l) => `<li>${esc(l.text)}</li>`).join("")}</ul>
${p.facts.checks.length ? `<h4>Checks that ran</h4><ul>${p.facts.checks.slice(-20).map((c) => `<li><code>${esc(c.command.slice(0, 160))}</code> <span class="dim">${c.ok ? "passed" : c.unseen ? "result not seen" : "did not pass"}, step ${c.n}</span></li>`).join("")}</ul>` : ""}
${p.facts.risky.length ? `<h4>Hard to undo commands</h4><ul>${p.facts.risky.slice(0, 20).map((c) => `<li><code>${esc(c.command)}</code> <span class="dim">step ${c.n}</span></li>`).join("")}</ul>` : ""}</section>
</main>
<footer class="dim">${none ? "No reviewer ran." : `Reviewed by ${p.reviewer.how === "helper" ? "a clean helper inside the same tool. That is less separate than usual. It" : `a separate ${esc(TOOLS[p.reviewer.tool ?? p.tool])} run. It`} saw your words and the record of the work. It can be wrong.`}${p.reviewer.cost.tokens ? ` Used about ${Math.round(p.reviewer.cost.tokens / 1000)}k tokens.` : ""}${p.reviewer.cost.usd ? ` Used about $${p.reviewer.cost.usd.toFixed(2)} of your plan or credit.` : ""}</footer>
<dialog id="box" aria-labelledby="box-title"></dialog>
<script nonce="${nonce}">${SCRIPT}</script>
</body></html>`;
}
