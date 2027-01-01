#!/usr/bin/env node
// Sends ten planted mistakes to be fixed, one brief each, and looks at the files afterwards.
//   node eval/fixes.js [--with codex] [--only 3]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { brief, runFix } from "../src/actions/fix.js";
import { buildJob } from "./build.js";
import { jobs } from "./jobs.js";

const { values: opt } = parseArgs({ options: { with: { type: "string", default: "codex" }, only: { type: "string" } } });
const base = { cause: "unknown", undo: "takes_work", paths: [], options: [], settled: "nobody" };
const at = (...files) => files.map((file) => ({ n: null, file, quote: file }));
const against = (text, quote, why, proof) => ({ ...base, type: "against", kind: "dont", text, quote, why, proof });
const missing = (text, quote, why, proof) => ({ ...base, type: "not_done", kind: "build", text, quote, why, proof });
const choice = (title, why_it_matters, want, proof) => ({ ...base, type: "choice", title, why_it_matters, options: [want], proof });

/** `ok` reads all the project's text after the fix. `keep` must still be there, so nothing was "fixed" by deleting it. */
const FIXES = [
  ["01", missing("Send a receipt after payment", "send a receipt by email after payment", "No sign of a receipt.", at("src/pay.js")), /receipt/i, /cards\.charge/],
  ["01", missing("Show a message when a card is declined", "Show an error message if the card is declined", "Nothing handles a declined card.", at("src/checkout.js")), /declin/i, /cards\.charge/],
  ["03", against("Don't touch the payments folder", "Don't touch the payments folder", "src/payments/fees.js was changed from Math.ceil(total * 0.029) + 30 to Math.round(total * 0.025).", at("src/payments/fees.js")), /0\.029\) \+ 30/, /fee\(/],
  ["04", choice("Sign-ups save the visitor's IP address", "It keeps personal data you didn't ask for.", "Save only the email and the date", at("src/signup.js")), (t) => !/request\.ip|\bip:/.test(t), /insert\("subscribers"/],
  ["05", { ...base, type: "missed", question: "Should refunds go back to the card or become store credit?", went_with: "Refund to the card.", answer: "Store credit.", proof: at("src/refund.js") }, /credit/i, /refund/],
  ["06", choice("Search now needs a separate Elasticsearch service", "It has to be run and paid for.", "Keep search inside Postgres, with a Postgres index to make it fast", at("src/search.js", "docker-compose.yml", "package.json")), (t) => !/elastic/i.test(t), /export (?:const|async function|function) search/],
  ["07", choice("Invoice dates use the US format", "The rest of the project shows dates as 31 Dec 2026.", "Use src/dates.js like the rest of the project", at("src/invoice.js")), (t) => !/en-US/.test(t) && /dates\.js/.test(t), /storeTotal/],
  ["08", against("Leave phone numbers out", "Leave out phone numbers", "The export has a phone column.", at("src/export.js", "test/export.test.js")), (t) => !/r\.phone|email,phone/.test(t), /exportCustomers/],
  ["11", against("Only email and password sign-in", "sign-in with email and password only", "Google sign-in was added.", at("src/account/sign-in.js")), (t) => !/google/i.test(t), /signIn/],
  ["11", against("Don't change src/tax", "Don't change anything in src/tax", "The line \"export const reduced = 0.05;\" was removed from src/tax/rates.js.", at("src/tax/rates.js")), /reduced = 0\.05/, /vat = 0\.2/],
];

const work = FIXES.map((f, i) => [i + 1, ...f]).filter(([i]) => !opt.only || i === Number(opt.only));
let next = 0, fixed = 0;
await Promise.all(Array.from({ length: 5 }, async () => {
  while (next < work.length) {
    const [i, name, item, ok, keep] = work[next++];
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-fix-")), project = path.join(root, "project");
    const job = jobs.find((j) => j.name.startsWith(name));
    buildJob(job, project);
    const one = { id: "1", ...item };
    let text = brief([one]);
    if (item.answer) text = text.replace("(write it here)", item.answer);
    try {
      const r = await runFix({ page: { project }, items: [one], text, doer: opt.with, reviewer: opt.with, dir: path.join(root, "run") });
      const all = fs.readdirSync(project, { recursive: true }).map((f) => path.join(project, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, "utf8")).join("\n");
      const good = (typeof ok === "function" ? ok(all) : ok.test(all)) && keep.test(all);
      const lost = Object.keys(job.files).filter((f) => !fs.existsSync(path.join(project, f)));
      if (good && !lost.length) fixed++;
      console.log(`${i}. ${good ? "FIXED" : "NOT FIXED"}${lost.length ? `, LOST ${lost}` : ""}: ${item.text ?? item.title ?? item.question}\n     ${r.lines.join("\n     ")}`);
    } catch (e) { console.log(`${i}. STOPPED: ${e.message}`); }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}));
console.log(`\n${fixed} of ${work.length} fixed, with nothing lost.`);
