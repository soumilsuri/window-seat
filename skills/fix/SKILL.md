---
name: fix
description: "Send items from the last Window Seat review to a new chat to be fixed, then check them once."
argument-hint: "<numbers | all>"
disable-model-invocation: true
---

The program is `node "${CLAUDE_PLUGIN_ROOT}/src/cli.js"`. If that path still shows a variable, use the folder that contains `skills/` instead. If you still see the word $ARGUMENTS below, use what the person typed after the name of this skill. Pass on only chat ids, numbers and options, each in quotes.

1. Run `fix $ARGUMENTS` with it. This only prints what would be sent. Show it to the person as it is.
2. Ask if they want to change anything. If it says "(write it here)", ask for their answer. Save a changed text in a temporary file outside the project.
3. Only after a clear yes, run it again with `--yes`, and with `--text <file>` if the text was changed. Allow at least 30 minutes or run it in the background.
4. Show the result as it is. It checks once. Don't start another round by yourself.
