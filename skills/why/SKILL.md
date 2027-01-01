---
name: why
description: "Explain one item from the last Window Seat review with its proof: what the person said, what was done, and where."
argument-hint: "<number>"
---

The program is `node "${CLAUDE_PLUGIN_ROOT}/src/cli.js"`. If that path still shows a variable, use the folder that contains `skills/` instead. If you still see the word $ARGUMENTS below, use what the person typed after the name of this skill. Pass on only chat ids, numbers and options, each in quotes.

Run `why $ARGUMENTS` with it and show the text as it is. If the person wants to know more, open the place the proof points to and explain it in plain words. Say what you can't tell.
