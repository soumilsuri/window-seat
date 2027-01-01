# Window Seat

**Did your AI do what you meant?**

AI agents finish big jobs fast. Window Seat tells you whether the result is what you asked for. A separate reviewer compares your own words with the finished work, then shows you in plain language:

- **What is wrong** or still missing
- **What was decided without you**
- **How to fix it**, with one click

Every finding is checked against the record of the work. You don't need to read code.

## Install

Requires [Node.js](https://nodejs.org) 22.15 or newer.

### Claude Code

```
/plugin marketplace add soumilsuri/window-seat
/plugin install window-seat@window-seat
```

### Codex

```
codex plugin marketplace add soumilsuri/window-seat
codex plugin add window-seat@window-seat
```

When Codex asks, trust the plug-in's hooks to turn on blocks and reminders.

## Get started

Open a new chat in your project and ask for a review:

| Claude Code | Codex |
|---|---|
| `/window-seat:catchup` | `$window-seat:catchup` |

Window Seat reviews your latest chat in that project and opens the result in your browser. After a big job, it also offers a review the next time you open a chat there.

## Commands

| Command | What it does |
|---|---|
| `catchup` | Reviews a chat and opens its page |
| `choices` | Lists what was decided without you |
| `why 2` | Explains finding 2, with its proof |
| `fix 1 3` | Fixes findings 1 and 3. Use `fix all` for everything an agent can fix |
| `rules` | Shows the rules, reminders and blocks you saved |
| `mode` | Changes how reviews look |

In Claude Code, `/window-seat-panel` keeps the latest review beside your chat.

## Choose your view

Switch at any time with one click on the page.

| Mode | Best for |
|---|---|
| **Lazy** | Short, plain text: what is wrong and how to fix it. The default |
| **ADHD** | A drawing of how everything fits together, then one finding at a time |
| **Nerd** | Every detail: files, errors, proof and each request |

Make a mode your default, and adjust it to your taste:

```
mode adhd
mode lazy items=3 proof=on words=technical
mode lazy reset
```

Short jobs get a quick check and long jobs a full review. To choose yourself, use `mode check=quick`, `mode check=full` or `mode check=auto`.

## Fix what it finds

1. Press **Fix** on the page, or use the `fix` command.
2. Read the instructions, and change them if you like. Nothing starts until you confirm.
3. A new chat in your own tool makes the changes, and a separate reviewer checks the result.

Fixes change files in your project, so commit your work first. Decisions, accounts and publishing always stay with you.

You can also stop something from happening again: save it as a project rule, a reminder or a block.

## Privacy

- Window Seat has no account and no tracking.
- Reviews run through your own AI tool, on your own plan. The chat and the parts of your project it needs go to that tool's AI provider, as in any other chat.
- Passwords and keys that Window Seat recognises are hidden before a review.
- Reviews are stored on your computer, in `~/.window-seat`.

## Uninstall

| Tool | Command |
|---|---|
| Claude Code | `/plugin uninstall window-seat@window-seat` |
| Codex | `codex plugin remove window-seat@window-seat` |

To remove your saved reviews as well, delete the `~/.window-seat` folder. Rules you saved stay in your project's `CLAUDE.md` or `AGENTS.md` until you remove them.

## License

[MIT](LICENSE)
