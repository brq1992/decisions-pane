# decisions-pane 🍡

A Claude Code plugin: a cute side pane that shows what is waiting for **your** decision, read from a `decisions.json` the assistant keeps up to date. Each option is a button; pressing it (or typing your own answer) sends your reply into the chat.

一个 Claude Code 插件：在对话旁边常驻一个 Q 版面板，列出「待你决定」的事。数据来自助手维护的 `decisions.json`；点选项按钮（或自己写意见）就等于在对话里回复。

## Install

At the prompt of a terminal session:

```
/plugin marketplace add brq1992/decisions-pane
/plugin install decisions-pane@decisions-pane
```

From a shell:

```bash
claude plugin marketplace add brq1992/decisions-pane
claude plugin install decisions-pane@decisions-pane
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `brq1992/decisions-pane`, then Add plugin.

Open the pane with `/decisions`.

## Which projects, and who

The board belongs to a project, and each person turns it on for themselves:

- **A project opts in** by having a board file (`.claude/decisions.json`) committed. `/decisions init` writes an empty one. A project without one gets nothing: the pane says the board is not on there, and the assistant is told nothing.
- **A person opts in** by installing the plugin. While it is enabled and the project has a board, the plugin adds the board's rules to the assistant's system prompt (`decisions-pane:rule`): put every question for you in `decide`, move answers to `decided` with `by`, record the AI's own choices with `why`, keep `todo` and `inProgress` current, commit the file. Nobody needs to write these rules into CLAUDE.md or AGENTS.md, and teammates without the plugin are not affected.
- **Switch it per project**: `/decisions off` turns the board off for the current project, for you on this computer only (the pane, the status line and the rules for the assistant); `/decisions on` turns it back on. To turn it off everywhere, disable the plugin.

按项目、按人开关：项目里提交了 `.claude/decisions.json` 才算启用（`/decisions init` 建空板）；装了插件的人，AI 才会收到维护这块板的规矩，没装插件的同事不受影响；`/decisions off` / `on` 只开关你本机的当前项目。

## Data file

The plugin looks, relative to the session's working directory, for the `file` option if set, then `.claude/decisions.json`, then `decisions.json`, and re-reads it every 3 seconds.

```json
{
  "updated": "2026-11-09",
  "title": "📋 待你决定",
  "assistant": "Claude",
  "avatars": { "Claude": "🤖", "Ann": "🎨" },
  "decide": [
    {
      "id": "1",
      "title": "Split the next batch in two?",
      "detail": "Optional context.",
      "options": [
        { "key": "yes", "label": "Split it", "detail": "Optional" },
        { "key": "no", "label": "Keep one batch" }
      ],
      "recommend": "yes",
      "why": "Playable sooner",
      "blocks": "What waits on this"
    }
  ],
  "todo": [{ "id": "A", "title": "Try the build", "detail": "", "path": "C:\builds\game.exe", "waiting": false }],
  "inProgress": [{ "who": "Ann", "what": "Fixing the waiter pose" }],
  "decided": [
    { "date": "2026-11-09", "text": "Labels stay in English", "by": "user" },
    { "date": "2026-11-09", "text": "Merge the fix first", "by": "Musk", "why": "tests passed" }
  ]
}
```

A button sends `【待你决定 <id>｜<title>】<option label>` as your message. The same answer is sent only once per decision; the card shows it as delivered until the assistant moves the decision to `decided`.

Tell your assistant to add every question it needs you to answer to `decide`, and to move it to `decided` once you answer.

Each `decided` entry carries `by`: `"user"` for what you decided, or the name of the AI that chose on its own (with an optional `why`). The pane shows them in separate groups, 「你定的」 and 「AI 定的」; entries without `by` go under 「没写谁定的」.
