import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { blockPaths, stops, trial } from "../src/actions/blocks.js";
import { SessionBuilder } from "../src/session.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ws block "));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
const project = path.join(root, "shop");
fs.mkdirSync(path.join(project, "src/payments"), { recursive: true });
fs.writeFileSync(path.join(project, "src/payments/fees.js"), "x");
const make = (...paths) => ({ kind: "block", project, paths: blockPaths(paths, project) });
const block = make("src/payments/");
const wrong = (list, want, b = block, cwd = project) => list.filter(([kind, target]) => stops(b, { kind, target, project: cwd }) !== want).map((x) => x[1]);
const cmd = (list) => list.map((c) => ["command", c]);
const F = "src/payments/fees.js";

test("changes to the blocked folder are stopped, however they are written", () => {
  assert.deepEqual(wrong([["edit", F], ["edit", "./src/payments/new/deep.js"], ["edit", "src/other/../payments/a.js"], ["edit", "SRC/Payments/Fees.js"], ["edit", path.join(project, F)], ["edit", "src//payments/./a.js"]], true), []);
  assert.deepEqual(wrong(cmd([
    "rm -rf src/payments", `rm ${F}`, "rm -rf src", "rm -rf src/*", "rm -rf src/pay*", "rm -rf src/{payments,x}", "D=src/payments; rm -rf $D", `rm \\\n ${F}`,
    "cd src/payments && rm fees.js", "cd src && rm -rf payments", "npm test && rm -r src/payments", "sudo rm -r ./src//payments", "bash -c 'rm -rf src/payments'",
    `sed -i 's/a/b/' ${F}`, `sed --in-place s/a/b/ ${F}`, `echo x > ${F}`, `echo x >> ./${F}`, `echo x 2>&1 > ${F}`, `cat a | tee ${F}`, "touch src/payments/b.js", "mkdir src/payments/new",
    "mv src/payments src/old", "mv a.js src/payments/", "cp a.js src/payments/a.js", "git checkout -- src/payments", "git restore .", "git rm src/payments/fees.js",
    "find src/payments -name '*.js' -delete", "npx prettier --write src/payments", "npx eslint --fix src", `curl -s https://x.example -o ${F}`, "patch src/payments/fees.js < a.diff",
    "Set-Content src\\payments\\fees.js 'x'", "Remove-Item -Recurse src\\payments", "ri src\\payments\\fees.js", "[IO.File]::WriteAllText('src/payments/fees.js','x')",
    `python -c "open('${F}','w').write('x')"`, `python3 -c "import os; os.remove('${F}')"`, `node -e "const fs=require('fs');fs.writeFileSync('${F}','')"`,
    `python - <<'EOF'\nimport os\nopen('${F}','w').write('x')\nEOF`, `cat > ${F} <<'EOF'\nconst a = 1;\nEOF`, `cat <<'EOF' > ${F}\nconst a = 1;\nEOF`,
  ]), true), []);
});

test("reading it, and changing anything else, goes through", () => {
  assert.deepEqual(wrong([
    ...["src/cart.js", "src/payments.js", "src/payments-ui/a.js", "test/payments.test.js", "docs/payments.md", "packages/other/src/payments/a.js", "payments/a.js"].map((f) => ["edit", f]), ["edit", path.join(root, "other/src/payments/a.js")],
    ...cmd([
      `cat ${F}`, `cat ${F} > /tmp/copy.js`, `cat ${F} 2>/dev/null`, `cat ${F} 2>&1`, `cp ${F} src/refunds/fees.js`, `cp ${F} /tmp/`, "git diff src/payments > p.diff", "git log -- src/payments", "git add src/payments", "git commit -m 'do not move src/payments'",
      "npm test -- src/payments > out.txt", "npm test -- src/payments > /dev/null", "ls src/payments >/dev/null 2>&1", "grep -rn install src/payments", "grep -rn src/payments . > hits.txt", "echo 'see src/payments' >> notes.md",
      "node --test src/payments/remove.test.js", "python src/payments/rename_report.py", `python -c "print(open('${F}').read())"`, "npx eslint src/payments", "find src/payments -name '*.js'", "sed -n 1,5p src/payments/fees.js",
      `cat ${F}; rm tmp.txt`, "rm -rf dist", "rm src/payments.old", "mv a.js b.js", "git checkout main", "npm run build", "mkdir web", "cat > src/cart.js <<'EOF'\n// see src/payments\nEOF", "diff src/payments/a.js src/payments/b.js", "Get-Content src\\payments\\fees.js", "curl https://x.example/src/payments",
    ]),
  ], false), []);
});

test("it still holds when the agent works in a subfolder", () => {
  assert.deepEqual(wrong([["edit", "payments/a.js"], ["edit", path.join(project, F)], ["command", "rm -rf payments"], ["command", "rm ../src/payments/fees.js"]], true, block, path.join(project, "src")), []);
  assert.deepEqual(wrong([["edit", "cart.js"], ["command", "rm cart.js"]], false, block, path.join(project, "src")), []);
});

test("a link to the folder doesn't get around it", (t) => {
  try { fs.symlinkSync(path.join(project, "src/payments"), path.join(project, "shortcut"), "junction"); } catch { return t.skip("links aren't allowed here"); }
  assert.ok(stops(block, { kind: "edit", target: "shortcut/fees.js", project }));
});

test("names, patterns and full paths all make a working block", () => {
  assert.ok(stops(make("payments"), { kind: "edit", target: F, project }));
  assert.ok(stops(make("*.env"), { kind: "edit", target: "local.env", project }));
  assert.ok(stops(make("src/**/*.sql"), { kind: "edit", target: "src/db/a/b.sql", project }));
  assert.ok(stops(make(path.join(project, "src/payments")), { kind: "edit", target: F, project }));
  assert.deepEqual(blockPaths([path.join(root, "elsewhere"), "..", "/"], project), []);
});

test("a block is tried on past work first", () => {
  const b = new SessionBuilder("claude-code", "s");
  b.session.project = project;
  b.action("edit", path.join(project, F), { ok: true });
  b.action("edit", path.join(project, "src/cart.js"), { ok: true });
  assert.deepEqual(trial({ project, paths: ["src/payments"] }, [b.finish()]), { tried: 2, stopped: 1, examples: [F] });
});
