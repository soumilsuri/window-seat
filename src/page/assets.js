export const STYLE = `
:root { color-scheme: dark; --bg: #121212; --card: #1b1b1d; --line: #2e2e33; --text: #ececf1; --dim: #a3a3ad; --need: #ffb454; --bad: #ff8f8f; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.55 system-ui, "Segoe UI", sans-serif; }
header, main, footer { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
header { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding-top: 20px; font-size: 14px; }
footer { padding: 36px 24px 48px; font-size: 13px; }
.dim, small { color: var(--dim); }
h1 { font-size: 34px; line-height: 1.2; text-align: center; margin: 34px auto 26px; max-width: 22em; overflow-wrap: anywhere; text-wrap: balance; }
h2 { font-size: 15px; margin: 0 0 10px; color: var(--dim); }
h3 { font-size: 23px; line-height: 1.3; margin: 4px 0 18px; overflow-wrap: anywhere; text-wrap: balance; }
h4 { font-size: 14px; margin: 14px 0 4px; }
section { margin-top: 30px; }
.draw { display: block; margin: 0 auto; max-width: 100%; height: auto; overflow: visible; } .tall { display: none; }
.draw rect { fill: #1c1c1f; } .draw path { fill: none; stroke: #8d939b; stroke-width: 1.4; }
.draw .in { height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 3px; padding: 4px 8px; text-align: center; overflow: hidden; }
.in { font-family: Excalifont, Virgil, "Segoe Print", "Bradley Hand", "Comic Sans MS", cursive; font-size: 15px; line-height: 1.25; color: var(--text); overflow-wrap: anywhere; }
.pic { font-size: 24px; line-height: 1.2; }
.box.broken rect { fill: #4a1f22; } .box.missing rect { fill: #18181a; } .box.unsure rect { fill: #40370f; } .box.you rect { fill: #17384f; }
.box.broken .edge { stroke: #ff8f8f; stroke-width: 2; } .box.missing .edge { stroke: #c9c9d2; stroke-dasharray: 7 7; } .box.unsure .edge { stroke: #e8cf6a; } .box.you .edge { stroke: #7cc4f5; stroke-width: 2; }
.sign { fill: var(--dim); } .box.broken .sign { fill: #ff8f8f; } .box.missing .sign { fill: #c9c9d2; } .box.unsure .sign { fill: #e8cf6a; } .box.you .sign { fill: #7cc4f5; } .mark { font-size: 17px; font-weight: 700; fill: #121212; }
[data-go] { cursor: pointer; } [data-go]:hover rect { filter: brightness(1.3); } [data-go]:focus-visible { outline: none; } [data-go]:focus-visible .edge { stroke: #fff; stroke-width: 4; } .here .edge { stroke: #fff; stroke-width: 3.5; }
.key { display: flex; gap: 20px; justify-content: center; flex-wrap: wrap; font-size: 13px; color: var(--dim); margin: 18px 0 0; }
.key .broken b, .item.broken .tags b { color: #ff8f8f; } .key .missing b, .item.missing .tags b { color: #d5d5dd; } .key .unsure b, .item.unsure .tags b { color: #e8cf6a; } .key .you b, .item.you .tags b { color: #7cc4f5; }
.deck { max-width: 680px; margin-left: auto; margin-right: auto; } .calm { text-align: center; font-size: 18px; }
nav { display: none; justify-content: space-between; align-items: center; margin-bottom: 10px; color: var(--dim); font-size: 14px; } .js nav { display: flex; }
.item { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 18px 24px 16px; margin: 0 0 14px; text-align: center; } .item:focus { outline: none; }
.js[data-mode=adhd] .item:not(.now) { display: none; } body:not([data-mode=adhd]) nav, body:not([data-mode=adhd]) .pics { display: none; }
body[data-mode=adhd] .not-adhd:not(.now), body[data-mode=lazy] .not-lazy, body[data-mode=nerd] .not-nerd { display: none; }
body[data-words=plain] .tech, body[data-words=technical] .plain, body[data-mode=adhd] .say { display: none; } body:not([data-mode=nerd]) .nerd { display: none; }
body:not([data-mode=adhd]) .item { text-align: left; padding: 18px 22px 14px; } body:not([data-mode=adhd]) .item .row, body:not([data-mode=adhd]) .tags { justify-content: flex-start; }
body:not([data-mode=adhd]) h3 { font-size: 19px; margin: 4px 0 6px; } .say { margin: 0 0 8px; } .how { margin: 0; } .how b { color: var(--need); font-weight: 600; } .no { color: var(--dim); } body[data-mode=adhd] .no { display: none; }
.all { text-align: center; } .all p { margin: 0 0 12px; color: var(--dim); } .all button { font-size: 16px; padding: 9px 20px; border-color: var(--need); } #left { text-align: center; } #left:empty { display: none; }
.item .row { justify-content: center; } .item .more { text-align: left; margin-top: 14px; }
.done h3 { color: var(--dim); } .said:empty { display: none; }
.error { color: var(--bad); } .error:empty { display: none; }
.tags { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; font-size: 14px; margin: 0; } .tags i { font-style: normal; color: var(--dim); }
/* One under the other, so opening one never moves the ones above it. */
.rest { max-width: 680px; margin-inline: auto; font-size: 14px; } .rest details { padding: 8px 0; border-top: 1px solid var(--line); } .rest b { color: var(--text); }
summary { cursor: pointer; color: var(--dim); padding: 6px 0; } .line { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 4px 16px; margin: 8px 0; } .line .what { color: var(--text); margin-right: 10px; }
.nerd, .nerd + .nerd { max-width: 760px; margin-left: auto; margin-right: auto; } .asked { font-size: 14px; overflow-wrap: anywhere; }
.side { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin: 8px 0 10px; }
.side > div { border-left: 2px solid var(--line); padding-left: 12px; }
dt { font-size: 13px; color: var(--dim); } dd { margin: 0; overflow-wrap: anywhere; }
ul { margin: 6px 0; padding-left: 20px; } li { margin: 4px 0; overflow-wrap: anywhere; }
q { quotes: "\\201c" "\\201d"; } .proof q, code { font-family: ui-monospace, Consolas, monospace; font-size: 13px; overflow-wrap: anywhere; }
.row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 18px; }
button { font: inherit; font-size: 14px; color: var(--text); background: #2a2a2f; border: 1px solid #45454d; border-radius: 8px; padding: 6px 12px; cursor: pointer; }
button:hover { background: #36363d; } button:disabled { opacity: .5; cursor: default; }
button.quiet { background: none; border-color: transparent; color: var(--dim); }
:focus-visible { outline: 2px solid var(--need); outline-offset: 2px; }
body:not([data-live]) .live { display: none; }
.modes { margin-left: auto; display: flex; gap: 4px; } .modes button { padding: 3px 10px; background: none; border-color: transparent; color: var(--dim); }
.modes [aria-pressed=true] { border-color: #45454d; color: var(--text); }
dialog { background: var(--card); color: var(--text); border: 1px solid #45454d; border-radius: 12px; width: min(680px, calc(100vw - 32px)); padding: 20px; }
dialog::backdrop { background: #000a; }
dialog h3 { margin: 0 0 8px; } textarea { width: 100%; min-height: 220px; background: #111; color: var(--text); border: 1px solid #45454d; border-radius: 8px; padding: 10px; font: 14px/1.5 ui-monospace, Consolas, monospace; }
textarea.small { min-height: 70px; } pre { white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 700px) { h1 { font-size: 26px; } h3 { font-size: 20px; } header, main, footer { padding-left: 14px; padding-right: 14px; } .wide { display: none; } .tall { display: block; } .item { padding: 14px; } }
`;

/** Runs in the browser. Text only ever goes in with textContent. */
export const SCRIPT = `
const $ = (s, at = document) => at.querySelector(s);
const token = document.body.dataset.live, box = $("#box");
const make = (tag, text, more = {}) => Object.assign(document.createElement(tag), { textContent: text ?? "" }, more);
const call = async (name, body) => {
  let r;
  try { r = await fetch("/do/" + name, { method: "POST", headers: { "content-type": "application/json", "x-window-seat": token }, body: JSON.stringify(body ?? {}) }); }
  catch { throw new Error("Window Seat has closed. To go on, run: " + document.body.dataset.command + " open"); }
  const answer = await r.json();
  if (!r.ok) throw new Error(answer.error || "That didn't work.");
  return answer;
};
const show = (title, ...parts) => {
  const head = make("h3", title, { id: "box-title", tabIndex: -1 }), error = make("p", "", { className: "error" });
  error.setAttribute("role", "alert");
  const last = parts.pop();
  box.replaceChildren(head, ...parts, error, last);
  if (!box.open) box.showModal();
  head.focus();
};
/** Says what went wrong without throwing away what was typed. */
const complain = (e) => { const at = $(".error", box); if (box.open && at) at.textContent = e.message; else oops(e); };
const row = (...items) => { const d = make("div", "", { className: "row" }); d.append(...items); return d; };
const button = (text, go, more) => make("button", text, { onclick: go, ...more });
const close = (text = "Close") => button(text, () => box.close(), { className: "quiet" });
const copy = async (text, from) => { try { await navigator.clipboard.writeText(text); from.textContent = "Copied"; } catch { from.textContent = "Couldn't copy. Select the text instead."; } };
const oops = (e) => show("That didn't work", make("p", e.message), row(close()));

document.body.classList.add("js");
const all = [...document.querySelectorAll(".item")], looks = JSON.parse(document.body.dataset.looks);
let cards = [], now = 0;
/** One thing at a time. It only moves when the person asks. */
const turn = (to, focus) => {
  now = Math.max(0, Math.min(cards.length - 1, to));
  all.forEach((c) => c.classList.toggle("now", c === cards[now]));
  for (const b of document.querySelectorAll("[data-has]")) b.classList.toggle("here", b.dataset.has.split(" ").includes(cards[now].dataset.id));
  $("#at").textContent = now + 1; $("#of").textContent = cards.length;
  $("[data-step='-1']").disabled = now === 0; $("[data-step='1']").disabled = now === cards.length - 1;
  if (focus) { cards[now].focus({ preventScroll: true }); cards[now].scrollIntoView({ block: "nearest" }); }
};
/** The same findings, shown another way. */
const look = (mode) => {
  const hidden = "not-" + mode, { proof, words } = looks[mode];
  Object.assign(document.body.dataset, { mode, words });
  for (const b of document.querySelectorAll("[data-mode-to]")) b.setAttribute("aria-pressed", b.dataset.modeTo === mode);
  for (const d of document.querySelectorAll(".item .more")) d.open = proof === "on" || d.hasAttribute("data-hard");
  cards = all.filter((c) => !c.classList.contains(hidden));
  if (!all.length) return;
  const wide = Object.keys(looks).find((m) => looks[m].items === "all");
  $("#left").textContent = all.length > cards.length ? all.length - cards.length + " more" + (wide ? " in " + $("[data-mode-to=" + wide + "]").textContent : "") : "";
  turn(0);
};
look(document.body.dataset.mode);
for (const b of document.querySelectorAll("[data-mode-to]")) b.onclick = () => look(b.dataset.modeTo);
for (const b of document.querySelectorAll("[data-step]")) b.onclick = () => turn(now + Number(b.dataset.step));
for (const b of document.querySelectorAll("[data-go]")) {
  b.onclick = () => {
    const to = all.find((c) => c.dataset.id === b.dataset.go);
    // Asked for, so it joins the others.
    if (!cards.includes(to)) cards = all.filter((c) => c === to || cards.includes(c));
    turn(cards.indexOf(to), true);
  };
  b.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); b.onclick(); } };
}
document.addEventListener("keydown", (e) => {
  if (document.body.dataset.mode !== "adhd" || !cards.length || box.open || /^(?:TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") turn(now + 1); if (e.key === "ArrowLeft") turn(now - 1);
});

for (const b of document.querySelectorAll("[data-copy]")) b.onclick = () => copy(b.dataset.copy, b);
for (const t of document.querySelectorAll("time")) t.textContent = new Date(t.dateTime).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

document.addEventListener("click", async (e) => {
  const what = e.target.dataset?.do;
  if (what === "fix-all") return fix([...document.querySelectorAll(".item[data-fixable]:not(.done)")].map((c) => c.dataset.id)).catch(oops);
  const item = e.target.closest("[data-id]");
  if (!what || !item) return;
  const id = item.dataset.id;
  try {
    if (what === "fix") return await fix([id]);
    if (what === "again") return await again(id);
    await call("decide", { item: id, what });
    item.classList.add("done");
    $(".said", item).textContent = what === "fine" ? "You said it's fine" : "You said it isn't useful";
  } catch (err) { oops(err); }
});

async function fix(ids) {
  if (!document.body.dataset.live) return show("To fix this", make("p", "This page can't start an agent by itself. In a terminal, run:"), make("pre", document.body.dataset.command + " fix " + document.body.dataset.run + " " + ids.join(" ")), row(close()));
  const { text, tool, list } = await call("brief", { items: ids });
  const area = make("textarea", "", { value: text }), what = make("ul"), exact = make("details", "", { className: "more", open: text.includes("(write it here)") });
  area.setAttribute("aria-label", "What the agent will be told");
  for (const l of list) what.append(make("li", l));
  exact.append(make("summary", "Read or change exactly what it will be told"), area);
  const go = button("Start", async () => {
    try { await call("fix", { items: ids, text: area.value }); quiet = false; await watch(); } catch (err) { exact.open = true; complain(err); }
  });
  show(ids.length > 1 ? "Fix these " + ids.length + " things?" : "Fix this?", what,
    make("p", "A new " + tool + " chat will work on your project now. It can change files and run the project's own tests. Then a separate check looks at the result once."),
    make("p", "There is no undo button yet. If you use git, save your work there first.", { className: "dim" }), exact,
    row(go, button("Copy instead", (e) => copy(area.value, e.target)), close("Cancel")));
}

let quiet = false, step = "";
async function watch() {
  const s = await call("fix-status");
  if (s.state === "running") {
    if (!quiet && s.step !== step) show("Working on it", make("p", step = s.step), make("p", "You can close this box. Keep the page open until it's done.", { className: "dim" }), row(button("Close", () => { quiet = true; box.close(); }, { className: "quiet" })));
    return setTimeout(() => watch().catch(oops), 1500);
  }
  step = "";
  if (s.state === "failed") return oops(new Error(s.why));
  const list = make("ul"); for (const l of s.lines) list.append(make("li", l));
  show(s.checked ? "Checked once" : "Done, but not checked", list, row(close()));
}

async function again(id) {
  const p = await call("again-preview", { item: id });
  const area = make("textarea", "", { value: p.text, className: "small", placeholder: "Say it in your own words" });
  area.setAttribute("aria-label", "The exact words that will be saved");
  const save = button("Save", async () => {
    try { const s = await call("again-save", { item: id, text: area.value }); show("Saved", make("p", s.say), make("p", "To see or remove it: " + document.body.dataset.command + " rules", { className: "dim" }), row(close())); } catch (err) { complain(err); }
  });
  show(p.title, make("p", p.where), area, make("p", p.trial ?? "", { className: "dim" }), row(save, close("Cancel")));
}
box.addEventListener("cancel", () => { quiet = true; });
if (token) {
  // A fix may still be going, or have ended, since the page was last open.
  call("fix-status").then((s) => { if (s.state !== "none") return watch(); }).catch(() => {});
  // Our program closes a little after this page does.
  const alive = new EventSource("/alive?key=" + encodeURIComponent(token));
  alive.onerror = () => { document.body.removeAttribute("data-live"); };
  alive.onopen = () => { document.body.dataset.live = token; };
}
`;
