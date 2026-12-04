# AI Wrapped

Твой год с нейронками — в стиле Spotify Wrapped. Один автономный HTML-файл с музыкой, анимациями, мини-квизом, сравнением экосистем и шеринг-карточкой 1080×1920.

Работает **100% локально**, без внешних зависимостей (`Node >= 18`, для Cursor — `Node >= 22.5` со встроенным `node:sqlite`). Ни один байт истории никуда не отправляется.

## Поддерживаемые источники

- **Claude Code** — `~/.claude/projects/**/*.jsonl` + `history.jsonl`
- **OpenAI Codex CLI** — `~/.codex/sessions/**/*.jsonl` + `archived_sessions/**/*.jsonl`
- **Antigravity / Gemini CLI** — `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl`
- **Cursor** — `state.vscdb` (только чтение)
- **ChatGPT (web)** — опционально через `--chatgpt <export.zip|conversations.json>`
- **Claude.ai (web)** — опционально через `--claude-chat <export.zip|dir>`

## Быстрый старт

```bash
node ./bin/ai-wrapped.mjs --year 2026 --name "Алексей" --lang ru
```

После публикации в npm / GitHub:

```bash
npx ai-wrapped
```

### Флаги

- `--year <YYYY>` — год (по умолчанию текущий)
- `--name <имя>` — имя на обложке и карточке (по умолчанию `git config user.name`)
- `--lang <ru|en>` — язык интерфейса (`ru` по умолчанию)
- `--sources <список>` — какие локальные источники читать (`claude,codex,gemini,cursor`)
- `--chatgpt <путь>` — путь к zip-экспорту или `conversations.json` из ChatGPT
- `--claude-chat <путь>` — путь к zip-экспорту или папке из Claude.ai
- `--out <папка>` — куда сохранить HTML и JSON (по умолчанию `~/ai-wrapped`)
- `--no-open` — не открывать браузер автоматически

## Приватность

Всё считается локально на твоей машине. Финальная карточка 1080×1920 для сторис и каналов не содержит текстов промптов и названий приватных проектов — её можно безопасно публиковать.

## Лицензия

MIT
