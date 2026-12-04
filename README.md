# AI Wrapped

**Твой год с нейронками — в стиле Spotify Wrapped.** Один автономный HTML-файл из 23 слайдов со звуком, анимациями, мини-квизом, сравнением экосистем, часами, токенами, счётом по ценам API и готовой шеринг-карточкой `1080×1920` (4 варианта отделки).

*Your year with AI — Claude Code, Codex, Gemini/Antigravity, Cursor, ChatGPT & Claude.ai — turned into a 23-slide Swiss Editorial story. 100% local, zero dependencies.*

![AI Wrapped slides: cover, activity matrix, hours, top model, 24h clock, and boarding-pass share card](docs/hero.jpg)

## Что внутри

- **Мульти-источники:** читает локальные логи сразу из **Claude Code**, **OpenAI Codex CLI**, **Antigravity / Gemini CLI** и **Cursor**, плюс опционально подхватывает zip-экспорты **ChatGPT** и **Claude.ai**.
- **100% локально и без зависимостей:** чистый Node.js (`>= 18`, для Cursor `>= 22.5` со встроенным `node:sqlite`), ничего никуда не отправляется, 15 ГБ логов сканируются за ~11 секунд.
- **23 полноэкранных слайда:** первый промпт года, сравнение экосистем, матрица активности по 12 месяцам, интерактивный квиз, чистое время vs параллельные агент-часы, топ моделей, проекты, скиллы, инструменты, языки, 24-часовой циферблат, рекордный день, «квитанции», эквивалент цены по API, ИИ-архетип и паспорт года `1080×1920` PNG.
- **Безопасная карточка для сторис:** на финальном PNG нет текстов твоих промптов и названий приватных проектов — можно сразу постить.

| Обложка | Матрица активности | Часы с ИИ |
|---|---|---|
| ![Cover](docs/cover.jpg) | ![Activity matrix](docs/ecosystems.jpg) | ![Hours](docs/hours.jpg) |

| Топ моделей | Цикл 24ч | Паспорт года 1080×1920 |
|---|---|---|
| ![Top model](docs/model.jpg) | ![24h clock](docs/clock.jpg) | ![Share card](docs/card.jpg) |

## Быстрый старт

### Вариант 1 — через своего ИИ-агента (Claude Code / Codex / Antigravity)

Просто отправь агенту:

```text
Склонируй https://github.com/alexey-muzyka-1/ai-wrapped и запусти мой AI Wrapped за 2026 год
```

### Вариант 2 — в терминале

```bash
git clone https://github.com/alexey-muzyka-1/ai-wrapped
cd ai-wrapped
node ./bin/ai-wrapped.mjs --year 2026 --lang ru
```

Скрипт соберёт `~/ai-wrapped/ai-wrapped-2026.html` и откроет его в браузере.

## Поддерживаемые источники

| Источник | Откуда читает |
|---|---|
| **Claude Code** | `~/.claude/projects/**/*.jsonl` + `history.jsonl` |
| **OpenAI Codex CLI** | `~/.codex/sessions/**/*.jsonl` + `archived_sessions/**/*.jsonl` |
| **Antigravity / Gemini CLI** | `~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl` |
| **Cursor** | `state.vscdb` (read-only) |
| **ChatGPT (web)** | `--chatgpt <export.zip\|conversations.json>` |
| **Claude.ai (web)** | `--claude-chat <export.zip\|dir>` |

## Флаги CLI

```bash
node ./bin/ai-wrapped.mjs [options]
```

- `--year <YYYY>` — год (по умолчанию текущий)
- `--name <имя>` — имя на обложке и карточке (по умолчанию `git config user.name`)
- `--lang <ru|en>` — язык интерфейса (`ru` или `en`, по умолчанию `ru`)
- `--sources <список>` — какие локальные источники сканировать (`claude,codex,gemini,cursor`)
- `--chatgpt <путь>` — путь к zip-экспорту или `conversations.json` из ChatGPT
- `--claude-chat <путь>` — путь к zip-экспорту или папке из Claude.ai
- `--out <папка>` — папка для HTML и JSON (по умолчанию `~/ai-wrapped`)
- `--no-open` — не открывать браузер автоматически

## Приватность

Вся обработка идёт строго на твоём компьютере. Единственный внешний запрос в открытом HTML — шрифты `Inter Tight` и `JetBrains Mono` с Google Fonts.

## Лицензия

MIT
