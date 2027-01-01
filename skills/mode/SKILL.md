---
name: mode
description: "See or set how Window Seat shows a review: adhd (drawings), lazy (short plain text) or nerd (everything, technical), and the settings of each."
argument-hint: "[adhd | lazy | nerd] [items=5] [proof=on] [words=plain]"
disable-model-invocation: true
---

The program is `node "${CLAUDE_PLUGIN_ROOT}/src/cli.js"`. If that path still shows a variable, use the folder that contains `skills/` instead. If you still see the word $ARGUMENTS below, use what the person typed after the name of this skill.

Run `mode $ARGUMENTS` with it and show the text as it is. Only change something when the person asked for it. If they say it in their own words, such as "show me fewer things", turn it into one of these settings:

- `mode lazy` picks the mode. `mode lazy reset` puts its settings back.
- `mode lazy items=3` shows three problems. `items=all` shows all.
- `mode lazy proof=on` shows the proof at once.
- `mode lazy words=technical` uses technical words. `words=plain` uses everyday words.
- `mode check=full` always runs the full review, `check=quick` never, `check=auto` only for long jobs.
