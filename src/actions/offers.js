/** What a person can do about one item. The likely cause decides what would stop it happening again. */
export function offersFor(item) {
  if (item.type === "not_done" || item.type === "built_not_checked") return { fix: item.type === "not_done" ? "Finish it" : "Check it" };
  if (item.type === "you") return {};
  if (item.type === "open" || item.type === "not_working") return { fix: "Fix it" };
  if (item.type === "against") {
    const text = `${item.quote.replace(/[.\s]+$/, "")}.`;
    if (item.paths?.length && item.kind === "dont") return { fix: "Fix it", again: { kind: "block", label: "Block this next time", text, paths: item.paths } };
    if (item.cause === "lost") return { fix: "Fix it", again: { kind: "reminder", label: "Remind it after long chats", text } };
    return { fix: "Fix it", again: { kind: "rule", label: "Make this a project rule", text } };
  }
  if (item.type === "missed") return { fix: "Change it", again: { kind: "rule", label: "Always do this", text: "" } };
  return {
    fix: "Change it", again: { kind: "rule", label: "Always do this", text: "" },
    ...(item.settled === "nobody" && item.say_next_time ? { tip: item.say_next_time } : {}),
  };
}

/** Can an agent put this right without asking anything more? Choices and questions need the person first. */
export const canFix = (item, card) => ["open", "against", "not_working", "not_done", "built_not_checked"].includes(item.type) && card?.who !== "you";

export const LIKELY = {
  ignored: "The instruction was clear and still in view.",
  lost: "You said it early, and the chat was shortened before this happened.",
  not_told: "A helper did this, and was never told.",
  no_check: "It was called done without being checked.",
};
