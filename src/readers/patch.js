/** Splits a unified diff into the text before and after. */
export function sides(diff) {
  const before = [], after = [];
  let started = !/^@@/m.test(diff ?? "");
  for (const line of (diff ?? "").split(/\r?\n/)) {
    if (/^@@/.test(line)) { started = true; continue; }
    if (!started || line.startsWith("\\ No newline")) continue;
    if (line[0] !== "+") before.push(line.slice(1));
    if (line[0] !== "-") after.push(line.slice(1));
  }
  return { before: before.join("\n"), after: after.join("\n") };
}

/** Reads the "*** Begin Patch" text that several tools use. */
export function readPatch(patch) {
  const edits = [];
  for (const part of patch.split(/^(?=\*\*\* (?:Add|Update|Delete) File: )/m)) {
    const m = part.match(/^\*\*\* (Add|Update|Delete) File: (.+)\r?\n?([\s\S]*)$/);
    if (!m) continue;
    const body = m[3].replace(/^\*\*\* .*$/gm, "").trimEnd();
    edits.push({ target: m[2].trim(), ...(m[1] === "Delete" ? { before: "", after: "", deleted: true } : sides(body)) });
  }
  return edits;
}
