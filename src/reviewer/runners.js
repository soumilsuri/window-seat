import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MARK, SENT } from "./prompts.js";
import { findCommand, runTool } from "./run-tool.js";

const MINUTES = 60_000;
const LIMIT = /usage[_ ]limit|spend limit|rate[_ ]limit|quota|too many requests|\b429\b|out of credits/i;
const SIGNED_OUT = /not logged in|authentication|unauthori[sz]ed|\b401\b|expired|sign in|log ?in/i;

/** Pulls the JSON object out of an answer that may have words or a code fence around it. */
export function parseAnswer(text) {
  text = (text ?? "").trim();
  const tries = [text, text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1], text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)];
  for (const t of tries) {
    try {
      const value = JSON.parse(t);
      if (value && typeof value === "object") return value;
    } catch { /* try the next form */ }
  }
  return null;
}

/** Tells our hooks that this run changes things, so the person's blocks stay on. */
const FIXING = { WINDOW_SEAT_REVIEW: "fix" };
/** A fix may run the project's own checks, and no other command unless the person's settings already allow it. */
const CHECKS = ["npm test", "npm run test", "npm run lint", "npm run build", "npm run typecheck", "npx vitest", "npx jest", "npx tsc", "pnpm test", "yarn test", "bun test", "node --test", "pytest", "python -m pytest", "cargo test", "go test", "dotnet test", "mix test", "make test"].flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]);

const LOG_LINE = /^\d{4}-\d\d-\d\dT|^(?:WARNING|warning|DEBUG|INFO|ERROR)\b.*(?:::|rmcp)/;
const failure = (r, text) => {
  const lines = (text || r.err || r.out).trim().split("\n").filter((l) => l.trim() && !LOG_LINE.test(l));
  const say = lines.at(-1)?.slice(0, 300) ?? "";
  if (r.missing) return { error: "missing", say: r.err };
  if (r.timedOut) return { error: "timeout", say: "The reviewer took too long." };
  if (LIMIT.test(say)) return { error: "limit", say };
  if (SIGNED_OUT.test(say)) return { error: "signed_out", say };
  return { error: "failed", say: say || "The reviewer stopped without an answer." };
};

const withShape = (prompt, shape) => `${prompt}\n\nAnswer with one JSON object and nothing else. It must fit this JSON Schema:\n${JSON.stringify(shape)}`;

const lastJson = (out) => {
  for (const line of out.trim().split("\n").reverse()) {
    try { return JSON.parse(line); } catch { /* not a JSON line */ }
  }
  return null;
};
const jsonLines = (out) => out.split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

/** For tools that take their prompt as an argument: the text goes in a file, because an argument has a length limit. */
async function withPromptFile(prompt, use, mark = MARK) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "window-seat-"));
  try {
    const file = path.join(dir, "instructions.md");
    fs.writeFileSync(file, prompt, { mode: 0o600 });
    return await use({ dir, file, say: `${mark}. Read the file ${file.replaceAll("\\", "/")} from start to end and follow it exactly. Your reply must be only what it asks for.` });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const answerFrom = (r, text) => { const answer = parseAnswer(text); return answer ? { answer } : failure(r, text ? "The reviewer didn't answer in the right form." : ""); };

/**
 * One entry per coding tool. Each starts a clean, read-only run and returns
 * { answer, costUsd?, tokens? } or { error, say }. `cwd` holds the evidence.
 */
export const RUNNERS = {
  "claude-code": {
    name: "Claude Code", command: "claude",
    async run({ prompt, shape, cwd, project, model }) {
      const args = ["-p", "--safe-mode", "--no-session-persistence", "--tools", "Read,Grep,Glob", "--disallowedTools", "Read(//**/.env*)", "Read(**/.env*)",
        "--output-format", "json"];
      // A .cmd launcher can't carry JSON safely, so there the shape goes in the prompt instead.
      if (/\.cmd$/i.test(findCommand("claude") ?? "")) prompt = withShape(prompt, shape);
      else args.push("--json-schema", JSON.stringify(shape));
      if (project) args.push("--add-dir", project);
      if (model) args.push("--model", model);
      const r = await runTool("claude", args, { input: prompt, cwd, timeoutMs: 15 * MINUTES });
      const reply = lastJson(r.out);
      if (!reply || reply.is_error) return failure(r, reply?.result);
      // Counted as for Codex: what was new, without what was read from the tool's memory.
      const u = reply.usage, tokens = u && (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
      return { answer: reply.structured_output ?? parseAnswer(reply.result), costUsd: reply.total_cost_usd, tokens, model: Object.keys(reply.modelUsage ?? {}).join(" + ") || undefined };
    },
    /** Only used after the person pressed "Send". Their own settings and rules apply. */
    async work({ prompt, cwd }) {
      const r = await runTool("claude", ["-p", "--permission-mode", "acceptEdits", "--allowedTools", CHECKS.join(","), "--output-format", "json"], { input: prompt, cwd, timeoutMs: 45 * MINUTES, env: FIXING });
      const reply = lastJson(r.out);
      return !reply || reply.is_error ? failure(r, reply?.result) : { text: reply.result ?? "" };
    },
  },
  codex: {
    name: "Codex", command: "codex",
    async run({ prompt, shape, cwd, model }) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "window-seat-"));
      try {
        const shapeFile = path.join(tmp, "shape.json"), outFile = path.join(tmp, "answer.json");
        fs.writeFileSync(shapeFile, JSON.stringify(shape));
        const args = ["exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules",
          "--sandbox", "read-only", "--color", "never", "--json", "--output-schema", shapeFile, "-o", outFile];
        // Without the user's settings, Codex on Windows has no sandbox and refuses every read.
        if (process.platform === "win32") args.push("-c", "windows.sandbox=unelevated");
        if (model) args.push("--model", model);
        const r = await runTool("codex", [...args, "-"], { input: prompt, cwd, timeoutMs: 15 * MINUTES });
        const text = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
        const events = jsonLines(r.out);
        const usage = events.findLast((e) => e.usage)?.usage;
        if (!text) return failure(r, events.findLast((e) => e.message || e.error)?.message ?? events.findLast((e) => e.error)?.error?.message);
        return { answer: parseAnswer(text), tokens: usage && usage.input_tokens - (usage.cached_input_tokens ?? 0) + usage.output_tokens };
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    },
    async work({ prompt, cwd }) {
      const r = await runTool("codex", ["exec", "--skip-git-repo-check", "--sandbox", "workspace-write", "--color", "never", "--json", "-"], { input: prompt, cwd, timeoutMs: 45 * MINUTES, env: FIXING });
      const events = jsonLines(r.out);
      const text = events.findLast((e) => e.item?.type === "agent_message")?.item.text;
      return r.code === 0 && text ? { text } : failure(r, events.findLast((e) => e.message || e.error)?.message);
    },
  },
  opencode: {
    name: "OpenCode", command: "opencode",
    async run({ prompt, shape, cwd, model }) {
      // An agent of our own, because the person's settings for theirs could allow changes.
      const permission = { "*": "deny", read: { "*": "allow", "*.env": "deny", "*.env.*": "deny" }, grep: "allow", glob: "allow", list: "allow", external_directory: "allow" };
      const args = ["run", "--pure", "--agent", "window-seat-review", "--format", "json", "--title", MARK, ...(model ? ["--model", model] : [])];
      const r = await runTool("opencode", args, { input: withShape(prompt, shape), cwd, timeoutMs: 15 * MINUTES, env: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ agent: { "window-seat-review": { mode: "primary", description: "Reads only", permission } } }) } });
      const events = jsonLines(r.out);
      const error = events.findLast((e) => e.type === "error")?.error;
      if (error) return failure(r, error.data?.message ?? error.message ?? error.name);
      const tokens = events.filter((e) => e.type === "step_finish").reduce((n, e) => n + (e.part?.tokens?.input ?? 0) + (e.part?.tokens?.output ?? 0), 0);
      return { ...answerFrom(r, events.filter((e) => e.type === "text").map((e) => e.part?.text ?? "").join("\n")), tokens };
    },
    async work({ prompt, cwd }) {
      const r = await runTool("opencode", ["run", "--format", "json"], { input: prompt, cwd, timeoutMs: 45 * MINUTES, env: FIXING });
      const events = jsonLines(r.out), text = events.findLast((e) => e.type === "text")?.part?.text, error = events.findLast((e) => e.type === "error")?.error;
      return text && !error ? { text } : failure(r, error?.data?.message ?? error?.message);
    },
  },
  antigravity: {
    name: "Antigravity", command: "agy",
    run: ({ prompt, shape, cwd, project, model }) => withPromptFile(prompt, async ({ dir, say }) => {
      const shapeFile = path.join(dir, "shape.json");
      fs.writeFileSync(shapeFile, JSON.stringify(shape));
      const r = await runTool("agy", ["--mode", "plan", "--sandbox", "--output-format", "json", "--json-schema", shapeFile, "--add-dir", dir, ...(project ? ["--add-dir", project] : []), ...(model ? ["--model", model] : []), "-p", say], { cwd, timeoutMs: 15 * MINUTES });
      const reply = parseAnswer(r.out);
      if (!reply || reply.status !== "SUCCESS") return failure(r, reply?.error);
      return { ...(reply.structured_output ? { answer: reply.structured_output } : answerFrom(r, reply.response)), tokens: reply.usage?.total_tokens };
    }),
    work: ({ prompt, cwd }) => withPromptFile(prompt, async ({ dir, say }) => {
      const r = await runTool("agy", ["--mode", "accept-edits", "--output-format", "json", "--add-dir", dir, "-p", say], { cwd, timeoutMs: 45 * MINUTES, env: FIXING });
      const reply = parseAnswer(r.out);
      return reply?.status === "SUCCESS" ? { text: reply.response ?? "" } : failure(r, reply?.error);
    }, SENT),
  },
  copilot: {
    name: "GitHub Copilot", command: "copilot",
    run: ({ prompt, shape, cwd, project, model }) => withPromptFile(withShape(prompt, shape), async ({ dir, say }) => {
      const args = ["-p", say, "-s", "--no-ask-user", "--available-tools=view,grep,glob,rg", "--deny-tool=write", "--deny-tool=shell", `--add-dir=${dir}`, `--add-dir=${cwd}`, ...(project ? [`--add-dir=${project}`] : []), ...(model ? [`--model=${model}`] : [])];
      const r = await runTool("copilot", args, { cwd, timeoutMs: 15 * MINUTES });
      return r.code === 0 ? answerFrom(r, r.out) : failure(r);
    }),
    work: ({ prompt, cwd }) => withPromptFile(prompt, async ({ dir, say }) => {
      const r = await runTool("copilot", ["-p", say, "-s", "--no-ask-user", "--allow-tool=write", `--add-dir=${dir}`], { cwd, timeoutMs: 45 * MINUTES, env: FIXING });
      return r.code === 0 && r.out.trim() ? { text: r.out.trim() } : failure(r);
    }, SENT),
  },
  "grok-build": {
    name: "Grok Build", command: "grok",
    run: ({ prompt, shape, cwd, model }) => withPromptFile(withShape(prompt, shape), async ({ say }) => {
      const r = await runTool("grok", ["-p", say, "--cwd", cwd, "--output-format", "plain", "--no-auto-update", "--sandbox", "read-only", "--tools", "read_file,grep,list_dir", ...(model ? ["--model", model] : [])], { cwd, timeoutMs: 15 * MINUTES, env: { GROK_WRITE_FILE: "0" } });
      return r.code === 0 ? answerFrom(r, r.out) : failure(r);
    }),
    work: ({ prompt, cwd }) => withPromptFile(prompt, async ({ say }) => {
      const r = await runTool("grok", ["-p", say, "--cwd", cwd, "--output-format", "plain", "--no-auto-update", "--sandbox", "workspace", "--always-approve"], { cwd, timeoutMs: 45 * MINUTES, env: FIXING });
      return r.code === 0 && r.out.trim() ? { text: r.out.trim() } : failure(r);
    }, SENT),
  },
};

export const installed = (id) => Boolean(RUNNERS[id] && findCommand(RUNNERS[id].command));
export { withShape, failure, jsonLines, lastJson };
