---
name: ai-wrapped
description: Generate a Spotify-Wrapped-style interactive HTML year-in-review across all local AI tools (Claude Code, Codex, Gemini/Antigravity, Cursor) and optional ChatGPT / Claude.ai exports.
---

# AI Wrapped

Run the local multi-source scanner to build an interactive HTML story (`ai-wrapped-<year>.html`):

```bash
node ./bin/ai-wrapped.mjs --year 2026 --lang ru
```

Pass `--chatgpt <path>` or `--claude-chat <path>` if the user provides web export zips. Everything stays local on the user's machine.
