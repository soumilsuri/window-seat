import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Readable } from "node:stream";
import zlib from "node:zlib";

/** Reads a JSON-lines file one record at a time. Broken lines are counted, never thrown. */
export async function* records(file, onBroken = () => {}) {
  const bytes = file.endsWith(".zst") ? Readable.from([zlib.zstdDecompressSync(fs.readFileSync(file))]) : fs.createReadStream(file);
  for await (const line of readline.createInterface({ input: bytes, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    try {
      yield JSON.parse(line);
    } catch {
      onBroken();
    }
  }
}

/** All files under `dir` that pass `keep`, newest first. A missing folder is just empty. */
export function newest(dir, keep, depth = 8) {
  const found = [];
  const walk = (d, left) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (left > 0) walk(full, left - 1); }
      else if (keep(e.name, full)) {
        try { const s = fs.statSync(full); found.push({ file: full, at: s.mtimeMs, size: s.size }); } catch { /* it just went away */ }
      }
    }
  };
  walk(dir, depth);
  return found.sort((a, b) => b.at - a.at);
}

export const brokenNote = (n) => `${n} broken ${n === 1 ? "line" : "lines"} in the saved chat couldn't be read.`;

/** Removes notes that tools put inside a person's message. */
export const withoutTags = (text, ...tags) =>
  tags.reduce((t, tag) => t.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`, "g"), ""), text ?? "").trim();
