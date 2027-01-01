/** Hand-drawn style flow charts as plain SVG. The layout is ours; a model only says what the boxes are. */
import { esc } from "./esc.js";

const ICONS = { person: "👤", robot: "🤖", chat: "💬", phone: "📱", screen: "🖥️", page: "📄", folder: "📁", data: "🗄️", money: "💳", mail: "✉️", lock: "🔒", search: "🔍", test: "🧪", launch: "🚀", clock: "⏰", tool: "🔧", list: "📋", picture: "🖼️", sound: "🎧", link: "🔗", key: "🔑", group: "👥", home: "🏠", chart: "📊" };
/** A sign and a word next to every colour, for people who don't see the colour. */
export const STATES = { broken: ["✕", "Broken"], missing: ["–", "Not done"], unsure: ["?", "Not tested"], you: ["!", "Your call"] };
const W = 172, H = 86;

/** Small, steady wobble: the same picture every time. */
function wobbler(seed = 7) {
  const r = (n) => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * n;
  return ([ax, ay], [bx, by]) => {
    const one = () => `M${(ax + r(3)).toFixed(1)} ${(ay + r(3)).toFixed(1)}Q${((ax + bx) / 2 + r(5)).toFixed(1)} ${((ay + by) / 2 + r(5)).toFixed(1)} ${(bx + r(3)).toFixed(1)} ${(by + r(3)).toFixed(1)}`;
    return one() + one();
  };
}

/** How many steps from the start each box is. Arrows that go back don't count. */
function levels(boxes, arrows) {
  const at = new Map(boxes.map((b) => [b.id, 0])), next = Map.groupBy(arrows, (a) => a.from), seen = new Set();
  const walk = (id, depth, path) => {
    if (path.includes(id) || path.length > boxes.length) return;
    if (depth > at.get(id)) at.set(id, depth);
    if (seen.has(`${id}:${depth}`)) return;
    seen.add(`${id}:${depth}`);
    for (const a of next.get(id) ?? []) walk(a.to, depth + 1, [...path, id]);
  };
  const targets = new Set(arrows.map((a) => a.to)), starts = boxes.filter((b) => !targets.has(b.id));
  for (const b of starts.length ? starts : boxes.slice(0, 1)) walk(b.id, 0, []);
  return at;
}

/** `down` stacks the steps for narrow screens. */
export function drawing({ boxes, arrows }, { down = false, name = "", label = "Flow chart" } = {}) {
  const gapAlong = down ? 54 : 74, gapAcross = down ? 18 : 24;
  const at = levels(boxes, arrows), cells = [...boxes], through = new Map();
  // An arrow that skips a step gets an empty place there, so it goes around the boxes and not behind them.
  arrows.forEach((a, i) => {
    const stops = [];
    for (let l = at.get(a.from) + 1; l < at.get(a.to); l++) { const id = `\u0000${i}-${l}`; at.set(id, l); cells.push({ id }); stops.push(id); }
    through.set(a, stops);
  });
  const rows = [...Map.groupBy(cells, (b) => at.get(b.id))].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
  const [long, wide] = down ? [H, W] : [W, H], most = Math.max(...rows.map((r) => r.length));
  const along = rows.length * long + (rows.length - 1) * gapAlong, across = most * wide + (most - 1) * gapAcross;
  const place = new Map();
  rows.forEach((row, i) => row.forEach((b, k) => {
    const a = i * (long + gapAlong), c = (across - (row.length * wide + (row.length - 1) * gapAcross)) / 2 + k * (wide + gapAcross);
    place.set(b.id, down ? [c, a] : [a, c]);
  }));
  const line = wobbler(), pad = 16, width = (down ? across : along) + pad * 2, height = (down ? along : across) + pad * 2;
  const ends = ({ from, to }) => {
    const [ax, ay] = place.get(from), [bx, by] = place.get(to);
    if (at.get(from) === at.get(to)) return down ? [[ax + (bx > ax ? W : 0), ay + H / 2], [bx + (bx > ax ? 0 : W), by + H / 2]] : [[ax + W / 2, ay + (by > ay ? H : 0)], [bx + W / 2, by + (by > ay ? 0 : H)]];
    const on = at.get(to) > at.get(from);
    return down ? [[ax + W / 2, ay + (on ? H : 0)], [bx + W / 2, by + (on ? 0 : H)]] : [[ax + (on ? W : 0), ay + H / 2], [bx + (on ? 0 : W), by + H / 2]];
  };
  const arrow = (a) => {
    const stops = through.get(a).map((id) => place.get(id)).map(([x, y]) => (down ? [[x + W / 2, y], [x + W / 2, y + H]] : [[x, y + H / 2], [x + W, y + H / 2]]));
    const [s, e] = stops.length ? [stops.at(-1)[1], ends(a)[1]] : ends(a), turn = Math.atan2(e[1] - s[1], e[0] - s[0]), cut = (p, d) => [p[0] + d * Math.cos(turn), p[1] + d * Math.sin(turn)], from = cut(s, stops.length ? 0 : 6), to = cut(e, -8);
    const before = stops.length ? [ends(a)[0], ...stops.flat()] : [], way = before.slice(1).map((p, i) => line(before[i], p)).join("");
    const head = [-0.45, 0.45].map((t) => line(to, [to[0] - 13 * Math.cos(turn + t), to[1] - 13 * Math.sin(turn + t)])).join("");
    return `<path class="ink" d="${way}${line(from, to)}${head}"/>`;
  };
  const box = (b) => {
    const [x, y] = place.get(b.id), corners = [[x, y], [x + W, y], [x + W, y + H], [x, y + H]], [sign, word] = STATES[b.state] ?? [];
    const inner = `<rect x="${x}" y="${y}" width="${W}" height="${H}" rx="8"/><path class="edge" d="${corners.map((p, i) => line(p, corners[(i + 1) % 4])).join("")}"/>
<foreignObject x="${x}" y="${y}" width="${W}" height="${H}"><div xmlns="http://www.w3.org/1999/xhtml" class="in"><span aria-hidden="true" class="pic">${ICONS[b.icon] ?? ""}</span><span>${esc(b.label)}</span></div></foreignObject>
${sign ? `<circle class="sign" cx="${x + W - 4}" cy="${y + 4}" r="13"/><text class="mark" x="${x + W - 4}" y="${y + 10}" text-anchor="middle">${sign}</text>` : ""}`;
    return b.go ? `<g class="box ${b.state ?? "plain"}" role="button" tabindex="0" data-go="${esc(b.go)}" data-has="${esc((b.has ?? [b.go]).join(" "))}" aria-label="${esc(`${b.label}. ${word ?? ""}. Show it`)}">${b.tip ? `<title>${esc(b.tip)}</title>` : ""}${inner}</g>` : `<g class="box ${b.state ?? "plain"}">${inner}</g>`;
  };
  return `<svg class="draw ${name}" viewBox="${-pad} ${-pad} ${width} ${height}" width="${width}" role="group" aria-label="${esc(label)}">${arrows.map(arrow).join("")}${boxes.map(box).join("")}</svg>`;
}
