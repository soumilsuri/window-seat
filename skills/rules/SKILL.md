---
name: rules
description: "List or remove the rules, reminders and blocks the person saved with Window Seat."
argument-hint: "[undo <id>]"
disable-model-invocation: true
---

The program is `node "${CLAUDE_PLUGIN_ROOT}/src/cli.js"`. If that path still shows a variable, use the folder that contains `skills/` instead. If you still see the word $ARGUMENTS below, use what the person typed after the name of this skill. Pass on only chat ids, numbers and options, each in quotes.

Run `rules $ARGUMENTS` with it and show the text as it is. Only remove one when the person asked for that one.
