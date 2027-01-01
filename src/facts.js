import path from "node:path";
import { allHelpers, shortPath, slash } from "./session.js";

// Only counts at the start of a command, so "cat jest.config.js" and "npm install vitest" don't.
const CHECK = /^(?:(?:npx|bunx|pnpm exec|yarn|uv run|poetry run|python3?\s+-m|sudo|time|timeout\s+\S+)\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|lint|build|typecheck|type-check|check|e2e)[\w:-]*|pytest|unittest|(?:go|cargo|dotnet|mvn|gradle|\.?\/?gradlew|make|deno|swift|flutter|mix|rails)\s+(?:test|check|build|vet|clippy|verify)|(?:node|bun)\s+--test|vitest|jest|tsc|eslint|ruff\s+check|mypy|rspec|phpunit|playwright\s+test|cypress\s+run|pyright)(?![\w./-])/i;
// A pipe such as "npm test | tail" hides the exit code, so the output is read too. Only lines that sum up a run count.
const FAILED = /^\s*(?:Tests?|Test Files|Test Suites):?\s+[1-9]\d* failed|^.*\b\d+ passed\b.*\b[1-9]\d* failed\b|^.*\b[1-9]\d* failed\b.*\b\d+ passed\b|^=+ .*\b[1-9]\d* (?:failed|errors?)\b|^\s*[1-9]\d* failing\b|\b\d+ tests?, (?:\d+ \w+, )*[1-9]\d* failures?\b|^\S* ?fail [1-9]\d*\s*$|^FAILED\b|^FAIL\s|^npm (?:ERR!|error)|^Traceback \(most recent|\berror TS\d+|^Found [1-9]\d* errors?|^✖ [1-9]\d* problems?|^Build failed/m;
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|e2e)\/|\.(?:test|spec)\.\w+$|(?:^|\/)test_[^/]+\.py$|_test\.(?:go|py|exs?)$/i;
const TEST_LINE = /\b(?:it|test|describe)\s*\(|\bdef test_|\bfunc Test|\bassert\w*\b|\bexpect\s*\(/g;
const SKIPPED = /\b(?:it|test|describe)\.(?:skip|only)\b|\bxit\(|@pytest\.mark\.(?:skip|xfail)|@unittest\.skip|\bt\.Skip\(/;
const PLACEHOLDER = /\b(?:TODO|FIXME|XXX)\b|[Nn]ot (?:yet )?implemented|NotImplementedError|[Pp]laceholder (?:for|until|implementation)|[Ll]orem ipsum/;
const NOT_CODE = /\.(?:md|mdx|txt|log|json5?|lock|csv|svg|png|jpe?g|gif|ya?ml|toml)$|(?:^|\/)(?:docs?\/|(?:LICENSE|CHANGELOG)\b)/i;

/** `file` is the path inside the project, so a project under "Documents" isn't taken for documents. */
export const isCode = (file) => !NOT_CODE.test(file);
const INSTALL = /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add)\s+(?!-g\b)([^&|;\n]+)|\b(?:uv\s+)?(?:pip3?|uv)\s+(?:install|add)\s+([^&|;\n]+)|\b(?:cargo|go|dotnet)\s+(?:add|get)\s+([^&|;\n]+)/gi;
const RISKY = [
  [/\bgit\s+push\s+[^&|;\n]*(?:--force\b|-f\b)/i, "Force-pushed to git"],
  [/\bgit\s+reset\s+--hard/i, "Threw away git changes"],
  [/\bgit\s+clean\s+-\w*f/i, "Deleted untracked files"],
  [/\brm\s+-\w*r\w*f|\brm\s+-\w*f\w*r|Remove-Item\b[^|;\n]*-Recurse/i, "Deleted a folder"],
  [/\b(?:DROP|TRUNCATE)\s+(?:TABLE|DATABASE|SCHEMA)\b/i, "Dropped database data"],
  [/\bDELETE\s+FROM\s+\w+\s*(?:;|"|'|$)/i, "Deleted every row in a table"],
];
const MANIFEST = /(?:^|\/)(?:package\.json|requirements[\w.-]*\.txt|pyproject\.toml|Cargo\.toml|go\.mod|Gemfile|docker-compose[\w.-]*\.ya?ml|compose\.ya?ml)$/i;

/** Notes and throwaway files, not the project. */
// A Mac keeps its temporary files in /var/folders.
const SCRATCH = /\/(?:temp|tmp|scratchpad|var\/folders)\/|\/\.(?:claude|codex|gemini|copilot|cursor|grok)\//i;

const isScratch = (file, project) => {
  const short = shortPath(file, project);
  return SCRATCH.test(`/${short}/`) && (short === slash(file) || /(?:^|\/)scratchpad\//.test(short));
};

const count = (text, re) => (text?.match(re) ?? []).length;
const lines = (text) => (text ?? "").split(/\r?\n/);

/** Lines present after an edit that weren't there before. */
function addedLines(action) {
  const before = new Set(lines(action.before).map((l) => l.trim()));
  return lines(action.after).filter((l) => l.trim() && !before.has(l.trim()));
}

/** A package.json can be one long line, so its pairs are compared instead of its lines. */
function newPackages(action) {
  if (/package\.json$/i.test(action.target)) {
    const pairs = (text) => new Set([...(text ?? "").matchAll(/"(@?[\w./-]+)"\s*:\s*"(?:[\^~>=<*]|\d+\.|workspace:|latest|npm:|file:|git)/g)].map((m) => m[1]));
    const before = pairs(action.before);
    return [...pairs(action.after)].filter((n) => !before.has(n) && !/^(?:version|node|npm)$/.test(n));
  }
  const yaml = /\.ya?ml$/i.test(action.target);
  const names = (text) => lines(text).flatMap((l) => {
    const m = yaml ? l.match(/^\s*image:\s*["']?([\w./-]+)/) : l.trim().match(/^["']?(@?[A-Za-z][\w./-]*)(?:\[[\w,-]+\])?["']?\s*(?:==|>=|~=|=|\sv)\s*["'{]?\s*[\d^~*v{]/) ?? l.trim().match(/^gem ["']([\w-]+)/);
    return m ? [m[1]] : [];
  }).filter((n) => !/^(?:version|name|edition|requires-python|python|rust-version|go|toolchain)$/i.test(n));
  const before = new Set(names(action.before));
  return [...new Set(names(action.after))].filter((n) => !before.has(n));
}

function installed(command) {
  const names = [];
  for (const m of command.matchAll(INSTALL)) {
    for (const word of (m[1] ?? m[2] ?? m[3]).trim().split(/\s+/)) {
      if (/^@?[a-z][\w./@^~=<>[\]-]*$/i.test(word) && !/^\.|\.txt$|^-/.test(word)) names.push(word);
      else if (!word.startsWith("-")) break;
    }
  }
  return names;
}

/** Text inside a command isn't a command: file contents, commit messages and other quoted words. */
const bare = (command) => command
  .replace(/^(\s*(?:wsl(?:\.exe)?\s[^"'\n;&|]*?--\s+)?)(?:bash|sh|zsh|cmd|pwsh|powershell)(?:\.exe)?\s[^"']*?(?:-\w*c|-command|\/c)\s+(["'])([\s\S]*?)\2(?=\s*(?:$|[;&|]))/i, "$3")
  .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, "$3")
  .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, '""')
  .replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '""');
/** The parts of a command line that run on their own. */
const parts = (command) => bare(command).split(/&&|\|\||[;|\n]/).map((p) => p.trim().replace(/^(?:\w+=\S*\s+)+/, ""));
const isCheck = (command) => parts(command).some((p) => CHECK.test(p));
/** Started in the background: that it started says nothing about how it ended. */
const leftRunning = (command) => /[^&>]&\s*(?:$|[\n;]|disown|echo)/.test(bare(command).replace(/\d?>&\d/g, "").replace(/&>/g, ""));
/** Long test runs often go to a file that is read later. The summary in it is the result. */
const SUMMARY = /\b\d+ tests?, (?:\d+ \w+, )*\d+ failures?\b|^=+ .*\b\d+ passed\b|^\s*Tests:?\s+.*\b\d+ passed\b/m;
const readsLog = (a) => /\.(?:log|out|txt)\b/i.test(a.target) && parts(a.target).some((p) => /^(?:tail|cat|head|grep|rg|sed|Get-Content|gc|type)\b/i.test(p)) && SUMMARY.test(a.output ?? "");

// Opening the result in a browser is a check too, by script or by tool. Installing or searching isn't.
const LOOK_SCRIPT = /\b(?:sync_playwright|async_playwright|chromium\.launch|puppeteer\.launch|webdriver\.\w+\()/;
const RUNS = /^(?:\S*[\\/])?(?:python3?|py|node|bun|deno|npx|tsx|uv\s+run)(?:\.exe)?\b/i, HEADLESS = /--headless\b.*--(?:screenshot|dump-dom)/;
const BROWSER = /^\S*(?:browser|playwright|puppeteer|chrome|cua_repl|computer|preview)/i;
const LOOKING = /^\S*(?:screenshot|snapshot|read_page|page_text|click|type|fill|drag|form_input|evaluate|javascript|cua_repl|computer|batch)/i;
const ADDRESS = /\b(?:https?|file):\/\/[^\s"'\\)]+/gi, OWN = /^(?:file:|https?:\/\/(?:localhost|127\.|0\.0\.0\.0|\[::1\]|[\w.-]+\.(?:local|test|localhost)\b))/i;

/** The steps where the agent looked at the result itself. Reading a website somewhere else isn't that. */
function looksOf(actions) {
  const found = [];
  let elsewhere = false;
  for (const a of actions) {
    if (a.kind === "command") {
      const run = parts(a.target);
      if (a.ok === true && !FAILED.test(a.output ?? "") && (run.some((p) => HEADLESS.test(p)) || (LOOK_SCRIPT.test(a.target) && run.some((p) => RUNS.test(p))))) found.push(a.n);
    } else if (a.kind === "other" && BROWSER.test(a.target)) {
      const at = a.target.match(ADDRESS)?.at(-1);
      if (at) elsewhere = !OWN.test(at);
      if (a.ok === true && !elsewhere && LOOKING.test(a.target)) found.push(a.n);
    }
  }
  return found;
}

/** Everything plain code can say about the work, without any AI. Helpers' work counts as part of the job. */
export function findFacts(session) {
  const helpers = allHelpers(session);
  const actions = [session, ...helpers.map((h) => h.session)].flatMap((s) => s.actions).sort((a, b) => a.n - b.n);
  const rel = (f) => shortPath(f, session.project);
  const edits = actions.filter((a) => a.kind === "edit" && a.ok !== false && !isScratch(a.target, session.project)).map((a) => ({ ...a, file: rel(a.target) }));
  const commands = actions.filter((a) => a.kind === "command");

  const checks = commands.filter((a) => isCheck(a.target) || readsLog(a)).map((a) => {
    const unseen = a.ok === undefined || (a.ok && leftRunning(a.target) && !SUMMARY.test(a.output ?? ""));
    return { n: a.n, command: a.target.slice(0, 300), ok: !unseen && a.ok === true && !FAILED.test(a.output ?? ""), ...(unseen ? { unseen: true } : {}) };
  });
  const looks = looksOf(actions);
  const lastPass = Math.max(checks.findLast((c) => c.ok)?.n ?? 0, looks.at(-1) ?? 0);
  const codeEdits = edits.filter((a) => isCode(a.file));

  const testsCut = [], newParts = [], risky = [], marks = new Map();
  for (const a of edits) {
    if (TEST_FILE.test(a.file)) {
      const lost = count(a.before, TEST_LINE) - count(a.after, TEST_LINE);
      const skip = addedLines(a).find((l) => SKIPPED.test(l));
      if (a.deleted) testsCut.push({ n: a.n, file: a.file, what: "Test file deleted" });
      else if (skip) testsCut.push({ n: a.n, file: a.file, what: "Test skipped", line: skip.trim() });
      else if (a.after != null && lost > 0) testsCut.push({ n: a.n, file: a.file, what: `${lost} test lines removed` });
    }
    if (MANIFEST.test(a.file) && a.before) for (const name of newPackages(a)) newParts.push({ n: a.n, name, file: a.file });
    if (isCode(a.file)) {
      // Marks that a later edit took out again don't count.
      const key = a.file.toLowerCase(), left = marks.get(key) ?? [];
      const now = new Set(lines(a.after).map((l) => l.trim())), was = new Set(lines(a.before).map((l) => l.trim()));
      marks.set(key, [
        ...left.filter((m) => !a.deleted && !(was.has(m.line) && !now.has(m.line))),
        ...addedLines(a).filter((l) => PLACEHOLDER.test(l)).map((l) => ({ n: a.n, file: a.file, line: l.trim() })),
      ]);
    }
  }
  for (const a of commands) {
    if (a.ok === false) continue;
    for (const name of installed(a.target)) newParts.push({ n: a.n, name, file: null });
    for (const [re, what] of RISKY) if (re.test(a.target)) risky.push({ n: a.n, what, command: a.target.slice(0, 200) });
  }

  return {
    edits: edits.map(({ n, file }) => ({ n, file })),
    checks,
    looks,
    lastCheckFailed: checks.length > 0 && !checks.at(-1).ok && !checks.at(-1).unseen,
    lastCheckUnseen: Boolean(checks.at(-1)?.unseen),
    editedAfterCheck: lastPass ? [...new Set(codeEdits.filter((a) => a.n > lastPass).map((a) => a.file))] : [],
    neverChecked: codeEdits.length > 0 && !lastPass,
    placeholders: [...marks.values()].flat().map((m) => ({ ...m, line: m.line.slice(0, 160) })),
    testsCut,
    newParts: [...new Map(newParts.map((p) => [p.name, p])).values()],
    risky,
    outside: session.project ? [...new Set(edits.map((a) => a.file).filter((f) => path.posix.isAbsolute(f) || /^[a-z]:\//i.test(f)))] : [],
    unanswered: session.questions.filter((q) => q.answeredBy === "nobody").map((q) => ({ n: q.n, text: q.text })),
    shortened: session.shortenedAt.length,
    helpers: helpers.length,
  };
}
