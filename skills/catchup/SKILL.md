---
name: catchup
description: "Show what an AI agent built in a chat, what it chose without the person, and what needs them now, checked by a separate reviewer. Use when the person asks to catch up, what was done, what was decided for them, or whether a job is really finished."
argument-hint: "[start of a chat id]"
---

The program is `node "${CLAUDE_PLUGIN_ROOT}/src/cli.js"`. If that path still shows a variable, use the folder that contains `skills/` instead. If you still see the word $ARGUMENTS below, use what the person typed after the name of this skill. Pass on only chat ids, numbers and options, each in quotes.

Run `catchup $ARGUMENTS` with it. A separate reviewer takes a few minutes, so allow at least 10 minutes or run it in the background. It opens a page in the browser.

Then show the printed text as it is. You may have done this work yourself, so don't judge, defend or soften what it found. Don't start fixing anything until the person says so.

If it can't start a second run here (no network, or not allowed), ask the person to allow it, or to run it in a normal terminal. If neither works, add `--helper` and follow what it prints. Give each helper only the sentence it prints, nothing from this chat.
