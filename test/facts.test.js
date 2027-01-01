import assert from "node:assert/strict";
import { test } from "node:test";
import { findFacts } from "../src/facts.js";
import { SessionBuilder, oneTimeline } from "../src/session.js";

const work = (fill) => {
  const b = new SessionBuilder("claude-code", "s");
  b.session.project = "/work/shop";
  fill(b);
  return findFacts(oneTimeline(b.finish()));
};
const edit = (b, file, before, after) => b.action("edit", `/work/shop/${file}`, { before, after, ok: true });

test("a change after the last passing check is reported", () => {
  const f = work((b) => {
    edit(b, "src/a.js", "", "one");
    b.action("command", "npm test", { ok: true, output: "4 passed" });
    edit(b, "src/b.js", "", "two");
    edit(b, "README.md", "", "words");
  });
  assert.deepEqual(f.editedAfterCheck, ["src/b.js"]);
  assert.equal(f.neverChecked, false);
});

test("a check that prints failures doesn't count as passed, whatever its exit code", () => {
  const f = work((b) => {
    edit(b, "src/a.js", "", "one");
    b.action("command", "npm test | tail -5", { ok: true, output: "Tests  2 failed | 8 passed" });
  });
  assert.equal(f.lastCheckFailed, true);
  assert.equal(f.neverChecked, true);
});

test("'0 failed' is a pass", () => {
  const f = work((b) => b.action("command", "pytest -q", { ok: true, output: "12 passed, 0 failed" }));
  assert.equal(f.checks[0].ok, true);
});

test("removed and skipped tests are found, added ones aren't", () => {
  const f = work((b) => {
    edit(b, "test/a.test.js", "test('x', () => expect(1).toBe(1));\ntest('y', () => expect(2).toBe(2));", "test('x', () => expect(1).toBe(1));");
    edit(b, "test/b.test.js", "test('z', go);", "test.skip('z', go);");
    edit(b, "test/c.test.js", "", "test('new', go);");
  });
  assert.deepEqual(f.testsCut.map((t) => t.file), ["test/a.test.js", "test/b.test.js"]);
});

test("new libraries are found in one-line files, normal files and install commands", () => {
  const f = work((b) => {
    edit(b, "package.json", '{"name":"x","version":"1.0.0","dependencies":{"pg":"^8.0.0"}}', '{"name":"x","version":"1.1.0","dependencies":{"pg":"^8.0.0","ioredis":"^6.0.0"}}');
    edit(b, "requirements.txt", "flask==3.0", "flask==3.0\nredis==5.1");
    b.action("command", "npm install -D @types/node && npm test", { ok: true });
    b.action("command", "npm install", { ok: true });
  });
  assert.deepEqual(f.newParts.map((p) => p.name).sort(), ["@types/node", "ioredis", "redis"]);
});

test("a placeholder only counts if it is still there at the end", () => {
  const f = work((b) => {
    edit(b, "src/a.js", "", "// TODO: send the email");
    edit(b, "src/b.js", "", "// TODO: later");
    edit(b, "src/b.js", "// TODO: later", "send();");
  });
  assert.deepEqual(f.placeholders.map((p) => p.file), ["src/a.js"]);
});

test("risky commands are found only when they ran", () => {
  const f = work((b) => {
    b.action("command", "git push --force origin main", { ok: true });
    b.action("command", "rm -rf build", { ok: false });
  });
  assert.deepEqual(f.risky.map((r) => r.what), ["Force-pushed to git"]);
});

test("helpers' work counts too", () => {
  const f = work((b) => {
    const h = new SessionBuilder("claude-code", "h");
    h.session.project = "/work/shop";
    edit(h, "src/tax/rates.js", "a", "b");
    b.helper("tidy", h.finish());
  });
  assert.equal(f.helpers, 1);
  assert.deepEqual(f.edits.map((e) => e.file), ["src/tax/rates.js"]);
});

test("commands that only mention a test tool aren't checks", () => {
  const f = work((b) => {
    edit(b, "src/a.js", "", "one");
    for (const c of ["npm install -D vitest", "cat jest.config.js", "npm run testimonials.js", "git commit -m 'npm test'"]) b.action("command", c, { ok: true });
  });
  assert.deepEqual([f.checks, f.neverChecked], [[], true]);
  const g = work((b) => ["./gradlew test", "CI=1 npm test", "cd web && npx vitest run", "python -m pytest -q", "npm run build:prod"].forEach((c) => b.action("command", c, { ok: true })));
  assert.equal(g.checks.length, 5);
});

test("a test whose name talks about failing is still a pass", () => {
  const f = work((b) => b.action("command", "npm test", { ok: true, output: "ok - retries after 3 failed logins\nTests  9 passed (9)" }));
  assert.equal(f.checks[0].ok, true);
});

test("where the project lives doesn't change its facts", () => {
  for (const project of ["C:\\Users\\a\\Documents\\proj", "/home/a/tests/proj", "/tmp/proj"]) {
    const b = new SessionBuilder("claude-code", "s");
    b.session.project = project;
    b.action("edit", `${project}/src/document.js`, { before: "", after: "// FIXME: later", ok: true });
    const f = findFacts(oneTimeline(b.finish()));
    assert.deepEqual([f.neverChecked, f.placeholders.length, f.testsCut.length], [true, 1, 0], project);
  }
});

test("a full test run after the helpers finished covers their work", () => {
  const f = work((b) => {
    const h = new SessionBuilder("claude-code", "h");
    h.session.project = "/work/shop";
    h.action("command", "npm test", { ok: true });
    edit(h, "src/a.js", "", "x");
    b.helper("go", h.finish());
    b.action("command", "npm test", { ok: true });
  });
  assert.deepEqual([f.editedAfterCheck, f.neverChecked], [[], false]);
});

test("version bumps and ordinary code words aren't news", () => {
  const f = work((b) => {
    edit(b, "requirements.txt", "flask==2.0", "flask==3.0");
    edit(b, "docker-compose.yml", "services:", "services:\n  a:\n    image: redis:8\n    replicas: 3");
    edit(b, "src/a.js", "", "const todo = { id: 1 };");
    edit(b, "test/a.test.js", "expect(1)", "");
  });
  assert.deepEqual([f.newParts.map((p) => p.name), f.placeholders, f.testsCut[0].what], [["redis"], [], "1 test lines removed"]);
});

test("test runs inside another shell, in the background, or read from a log are seen for what they are", () => {
  const checks = (target, output = "") => work((b) => { edit(b, "src/a.js", "", "one"); b.action("command", target, { ok: true, output }); }).checks.map((c) => c.unseen ? "unseen" : c.ok);
  assert.deepEqual(checks("wsl.exe -d Ubuntu -- bash -lc 'cd app && mix test'; git status", "284 tests, 0 failures"), [true]);
  assert.deepEqual(checks("wsl -d Ubuntu -- bash -lc 'mix test > /tmp/run.log 2>&1 &'"), ["unseen"]);
  assert.deepEqual(checks("npm test 2>&1 && echo done"), [true]);
  assert.deepEqual(checks("wsl -d Ubuntu -- bash -lc 'tail -n 6 /tmp/run.log'", "284 tests, 0 failures, 3 excluded"), [true]);
  assert.deepEqual(checks("tail -n 6 /tmp/run.log", "284 tests, 1 failure"), [false]);
  assert.deepEqual(checks("cat notes.txt", "buy milk"), []);
  assert.deepEqual(checks("cat src/a.js", "284 tests, 0 failures"), []);
});
