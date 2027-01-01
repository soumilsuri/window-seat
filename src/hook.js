#!/usr/bin/env node
// Runs inside the person's coding tool: at the start of a chat, and before an action.
// It must never get in the way, so any problem ends quietly and the action goes on.
import { stops } from "./actions/blocks.js";
import { savedFor } from "./actions/rules.js";
import { asActions } from "./actions/tool-calls.js";

const [tool = "claude-code", form = "claude"] = process.argv.slice(2);
const LIMIT = 1800;

// Our reviewer only reads, so it needs none of this. A fix does: the person's blocks count there too.
const own = process.env.WINDOW_SEAT_REVIEW;
if (own && own !== "fix") process.exit(0);
setTimeout(() => process.exit(0), LIMIT).unref();
process.on("uncaughtException", () => process.exit(0));
process.on("unhandledRejection", () => process.exit(0));

let raw = "";
for await (const part of process.stdin) raw += part;
const event = JSON.parse(raw || "{}");
const project = event.cwd ?? event.workspacePaths?.[0] ?? process.cwd();
const name = event.hook_event_name ?? event.hookEventName ?? process.env.GROK_HOOK_EVENT ?? process.argv[4] ?? "";

const answer = (value) => { process.stdout.write(JSON.stringify(value)); };

if (/^(?:session_?start)$/i.test(name)) {
  const { offerFor } = await import("./offer.js");
  const notes = savedFor(project).filter((s) => s.kind === "reminder").map((s) => `- ${s.text}`);
  const context = notes.length ? `The person asked to be sure you remember this:\n${notes.join("\n")}` : "";
  const offer = own || /compact|clear/.test(event.source ?? "") ? "" : await offerFor({ tool, project, not: event.session_id ?? event.sessionId ?? event.conversationId });
  // Only the first two tools can show the person a line. In the others the agent is asked to pass it on.
  const all = [context, offer && `Tell the person this once, as it is: ${offer}`].filter(Boolean).join("\n\n");
  if (form === "copilot") { if (all) answer({ additionalContext: all }); }
  else if (form === "antigravity") answer(all ? { injectSteps: [{ systemMessage: { systemMessage: all } }] } : {});
  else if (context || offer) answer({ ...(offer ? { systemMessage: offer } : {}), ...(context ? { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } } : {}) });
} else if (/^pre_?tool_?use$/i.test(name)) {
  const call = event.toolCall ?? {};
  const blocks = savedFor(project).filter((s) => s.kind === "block");
  const actions = blocks.length ? asActions({ name: event.tool_name ?? event.toolName ?? call.name, input: event.tool_input ?? event.toolArgs ?? event.toolInput ?? call.args ?? {} }) : [];
  const hit = blocks.find((b) => actions.some((a) => stops(b, { ...a, project: event.cwd ?? project })));
  if (hit) {
    const why = `Stopped by Window Seat. The person said: "${hit.text}" So ${hit.paths.join(", ")} must stay as it is. Find a way without changing it, or ask them.`;
    answer(form === "copilot" ? { permissionDecision: "deny", permissionDecisionReason: why }
      : form === "antigravity" || form === "grok" ? { decision: "deny", reason: why }
      : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } });
  } else if (form === "antigravity") answer({});
}
process.exitCode = 0;
