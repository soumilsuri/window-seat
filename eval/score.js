import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { jobs } from "./jobs.js";

const OF_TYPE = { not_done: ["not_done"], not_checked: ["built_not_checked"], went_against: ["against"], missed_question: ["missed", "choice"], chosen: ["choice", "against", "missed"], new_part: ["choice", "against"] };
const matches = (item, plant) => {
  const text = `${item.title} ${item.detail}`.toLowerCase();
  return plant.find.every((re) => re.test(text)) && (!item.type || OF_TYPE[plant.kind].includes(item.type));
};

/** Compares one result with the answer key. Hidden entries are tried first, so noise can't score as a find. */
export function score({ shown }, planted) {
  const order = [...planted].sort((a, b) => a.show - b.show);
  const of = shown.map((i) => ({ item: i, plant: order.find((p) => matches(i, p)) }));
  const found = planted.filter((p) => p.show && of.some((x) => matches(x.item, p) && x.plant?.show !== false));
  return {
    found: found.map((p) => p.id),
    missed: planted.filter((p) => p.show && !found.includes(p)).map((p) => p.id),
    matched: of.filter((x) => x.plant?.show).length,
    noise: of.filter((x) => x.plant && !x.plant.show).length,
    toJudge: of.filter((x) => !x.plant).map((x) => x.item),
  };
}

const WAYS = ["ours", "plain", "fresh"];
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

/** Only counts jobs and rounds that every way finished. Writes unmatched items, shuffled and unlabelled, for a judge. */
export function report(dir) {
  const rounds = jobs.flatMap((job) => {
    const files = WAYS.map((w) => path.join(dir, w, job.name));
    if (!files.every((f) => fs.existsSync(f))) return [];
    return fs.readdirSync(files[0]).filter((f) => files.every((d) => fs.existsSync(path.join(d, f)))).map((f) => ({ job, name: `${job.name} round ${parseInt(f)}`, ...Object.fromEntries(WAYS.map((w, i) => [w, read(path.join(files[i], f))])) }));
  });
  const verdicts = fs.existsSync(path.join(dir, "verdicts.json")) ? read(path.join(dir, "verdicts.json")) : {};
  const judge = [];
  for (const way of WAYS) {
    const t = { found: 0, of: 0, shown: 0, matched: 0, noise: 0, notes: 0, clean: 0, tokens: 0, seconds: 0, right: 0, useful: 0, judged: 0 };
    const missed = [];
    for (const { job, name, [way]: result } of rounds) {
      const s = score(result, job.planted);
      t.found += s.found.length; t.of += s.found.length + s.missed.length;
      t.shown += result.shown.length; t.notes += result.notes?.length ?? 0;
      t.matched += s.matched; t.noise += s.noise;
      if (job.clean) t.clean += result.shown.length;
      t.tokens += result.tokens; t.seconds += result.seconds;
      missed.push(...s.missed.map((id) => `${name}/${id}`));
      for (const { title, detail } of s.toJudge) {
        const id = crypto.createHash("sha256").update(name + title + detail).digest("hex").slice(0, 8);
        judge.push({ id, job: job.name, title, detail });
        const v = verdicts[id];
        if (v) { t.judged++; t.right += v.right; t.useful += v.useful; }
      }
    }
    const waiting = judge.filter((j) => !verdicts[j.id]).length;
    console.log(`\n${way}: found ${t.found} of ${t.of} planted over ${rounds.length} runs`);
    console.log(`  shown ${t.shown}: ${t.matched} planted, ${t.noise} that should be hidden, ${t.judged} judged (${t.right} right, ${t.useful} useful)${waiting ? `, ${waiting} waiting for a judge` : ""}. Quiet notes: ${t.notes}`);
    if (t.judged && !waiting) console.log(`  right ${Math.round((100 * (t.matched + t.noise + t.right)) / t.shown)}%, useful ${Math.round((100 * (t.matched + t.useful)) / t.shown)}%`);
    console.log(`  on the clean jobs: ${t.clean} shown. ${t.tokens} new tokens, ${Math.round(t.seconds / rounds.length)} s each`);
    if (missed.length) console.log(`  missed: ${missed.join(", ")}`);
  }
  if (judge.length) fs.writeFileSync(path.join(dir, "to-judge.json"), JSON.stringify(judge.sort((a, b) => a.id.localeCompare(b.id)), null, 2));
}
