// Shared helpers for AI Wrapped multi-source scanners.
import path from 'node:path';

export const GAP_CAP_MS = 10 * 60 * 1000; // idle gaps > 10m do not count as active time

export const LANGS = {
  ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript',
  py: 'Python', ipynb: 'Python', rb: 'Ruby', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', swift: 'Swift',
  c: 'C', h: 'C', cpp: 'C++', cc: 'C++', hpp: 'C++', cs: 'C#', php: 'PHP', scala: 'Scala', dart: 'Dart',
  lua: 'Lua', r: 'R', jl: 'Julia', ex: 'Elixir', exs: 'Elixir', sol: 'Solidity', zig: 'Zig', vue: 'Vue', svelte: 'Svelte',
  html: 'HTML', htm: 'HTML', css: 'CSS', scss: 'CSS', sass: 'CSS', less: 'CSS',
  md: 'Markdown', mdx: 'Markdown', txt: 'Plain text', rst: 'Plain text',
  json: 'JSON', jsonl: 'JSON', yaml: 'YAML', yml: 'YAML', toml: 'TOML', xml: 'XML', csv: 'CSV', tsv: 'CSV',
  sql: 'SQL', sh: 'Shell', bash: 'Shell', zsh: 'Shell', ps1: 'PowerShell', bat: 'Shell', dockerfile: 'Docker',
  svg: 'SVG', tf: 'Terraform', prisma: 'Prisma', graphql: 'GraphQL', gql: 'GraphQL',
};

// Bilingual (EN + RU) use-case genres scored from first prompts of each session.
export const CATEGORIES = [
  ['building', 'Сборка продуктов', 'Building apps & sites',
    /(build|app|website|site|landing|component|frontend|react|next\.?js|ui|feature|implement|dashboard|prototype|mvp|собери|сделай|создай|сайт|лендинг|приложени|интерфейс|фич|кнопк|экран|страниц|компонент|виджет)/gi],
  ['bugs', 'Фикс багов', 'Fixing bugs',
    /(bug|bugs|error|errors|fix|broken|crash|failing|doesn'?t work|not working|issue|traceback|exception|debug|баг|ошибк|сломал|почин|не работает|падает|упал|фикс|исправ|краш|проблем)/gi],
  ['agents', 'Агенты и автоматизация', 'Automation & agents',
    /(automate|automation|workflow|agent|agents|cron|schedule|webhook|mcp|pipeline|bot|scrape|skill|скил|скилл|агент|автоматизац|бот|пайплайн|воркфлоу|крон|триггер|конвейер|парсер)/gi],
  ['content', 'Контент и тексты', 'Writing & content',
    /(write|rewrite|script|post|email|copy|blog|article|caption|newsletter|youtube|reel|shorts|thread|hook|сценари|ролик|рилс|пост|текст|стать|рассылк|письм|канал|описани|заголов|хук|обложк|монтаж)/gi],
  ['data', 'Аналитика и данные', 'Data & analysis',
    /(data|analy[sz]e|analysis|csv|spreadsheet|excel|chart|report|metrics|sql|database|numbers|stats|forecast|воронк|аналитик|метрик|цифр|отч[её]т|таблиц|выгрузк|баз[аеу]|статистик|конверс|посчитай)/gi],
  ['research', 'Ресёрч и стратегия', 'Research & strategy',
    /(research|explain|compare|summari[sz]e|strategy|plan|competitor|ресёрч|исследован|разбор|разбери|стратег|план|сравни|изучи|подумаем|гипотез|конкурент|звонок|созвон|стенограмм)/gi],
  ['design', 'Дизайн и медиа', 'Design & media',
    /(design|logo|thumbnail|image|video|animation|color|font|style|brand|figma|render|photo|music|дизайн|редизайн|обложк|картинк|видео|анимац|шрифт|цвет|стиль|бренд|рендер|фото|звук|музык)/gi],
  ['devops', 'Деплой и инфра', 'DevOps & setup',
    /(deploy|install|setup|config|server|docker|git|github|vercel|env|ssh|vps|domain|dns|ci|деплой|выкат|сервер|докер|гит|коммит|ветк|мерж|настрой|установ|прод|пуш|pr\b)/gi],
  ['refactor', 'Рефакторинг', 'Refactoring & cleanup',
    /(refactor|clean ?up|organi[sz]e|rename|simplify|restructure|migrate|рефактор|почист|удали|упрост|переимен|перенес|миграц|структур)/gi],
  ['review', 'Тесты и ревью', 'Testing & review',
    /(test|tests|testing|review|audit|verify|check|qa|lint|тест|ревью|проверь|аудит|валидац|проверк)/gi],
];

export function categorize(text) {
  if (!text) return 'other';
  let bestKey = 'other', best = 0;
  for (const [key, , , re] of CATEGORIES) {
    re.lastIndex = 0;
    const m = text.match(re);
    if (m && m.length > best) { best = m.length; bestKey = key; }
  }
  return bestKey;
}

export function categoryLabel(key, lang = 'ru') {
  const row = CATEGORIES.find(c => c[0] === key);
  if (!row) return lang === 'ru' ? 'Разное' : 'Everything else';
  return lang === 'ru' ? row[1] : row[2];
}

export const pad = n => (n < 10 ? '0' + n : '' + n);
export const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

export function wordCount(s) {
  if (!s) return 0;
  let n = 0, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ws = c === 32 || c === 10 || c === 9 || c === 13;
    if (!ws && !inWord) { n++; inWord = true; } else if (ws) inWord = false;
  }
  return n;
}

export function projectName(cwd) {
  if (!cwd) return null;
  // Strip Claude worktrees and BB worktrees to credit the underlying repo
  let root = cwd.split(/[\\/]\.claude[\\/]worktrees[\\/]/)[0];
  const bbWt = root.match(/[\\/]worktrees[\\/][^\\/]+[\\/]([^\\/]+)/);
  if (bbWt) return bbWt[1];
  const base = path.basename(root).replace(/[-_][0-9a-f]{6,}$/i, '');
  if (!base || base === '/' || base === '~') return null;
  return base;
}

export function detectLangFromPath(fp) {
  if (!fp || typeof fp !== 'string') return null;
  const base = path.basename(fp).toLowerCase();
  const ext = base === 'dockerfile' ? 'dockerfile' : base.includes('.') ? base.split('.').pop() : '';
  return LANGS[ext] || null;
}

export function newAgg() {
  return {
    files: 0, bytes: 0, subagentFiles: 0,
    sources: {},              // sourceId -> { sessions, prompts, msgs, tokens, minutes, usd }
    models: {},               // model -> { msgs, input, output, cacheRead, cacheWrite, source }
    tools: {}, skills: {}, slash: {}, mcp: {}, agentTypes: {}, langs: {},
    hours: new Array(24).fill(0), weekdays: new Array(7).fill(0),
    days: {},                 // YYYY-MM-DD -> { prompts, msgs, minutes, tokens, sessions, bySource: {} }
    sessions: [],
    prompts: 0, promptWords: 0, slashPrompts: 0,
    please: 0, thanks: 0, sorry: 0, swears: 0, pushback: 0, allCaps: 0, questions: 0, wow: 0,
    interrupts: 0, absolutelyRight: 0, greatQuestion: 0, aiWords: 0, assistantTurns: 0,
    gitCommits: 0, gitPushes: 0, webSearches: 0, webFetches: 0, subagentsSpawned: 0, todoUpdates: 0,
    linesWritten: 0, filesTouched: 0,
    entrypoints: {}, versions: {},
    firstPrompt: null, longestPrompt: null,
  };
}

export function scorePrompt(A, prompt) {
  const words = wordCount(prompt);
  A.promptWords += words;
  const low = prompt.toLowerCase();
  if (/\b(please|pls|plz)\b|(?:^|[\s,!.?])(пожалуйста|пж|пжлст)(?:$|[\s,!.?])/i.test(low)) A.please++;
  if (/\b(thank you|thanks|thx|ty|appreciate it)\b|(?:^|[\s,!.?])(спасибо|благодарю|спс)(?:$|[\s,!.?])/i.test(low)) A.thanks++;
  if (/\b(sorry|my bad|apologies)\b|(?:^|[\s,!.?])(извини|прости|сорри|сорян)(?:$|[\s,!.?])/i.test(low)) A.sorry++;
  if (/\b(wtf|wth|ffs|fuck\w*|shit\w*|damn\w*|goddamn|ugh+|bruh)\b|(?:^|[\s,!.?])(бля\w*|пизд\w*|хуй\w*|хуе\w*|хуё\w*|еба\w*|ёба\w*|наху\w*|сука|херн\w*|фигн\w*)(?:$|[\s,!.?])/i.test(low)) A.swears++;
  if (/\b(that'?s wrong|still (not|broken|doesn'?t|isn'?t)|not what i (asked|wanted)|doesn'?t work|try again|you broke|nope)\b|(не работает|сломал|не то|переделай|ты ошибся|всё равно не|все равно не|неправильно)/i.test(low)) A.pushback++;
  if (/\b(wow|amazing|incredible|perfect|beautiful|love it|nailed it|awesome|insane)\b|(?:^|[\s,!.?])(огонь|кайф|топ|круто|идеально|охуен\w*|пиздат\w*|супер|красава|вау)(?:$|[\s,!.?])/i.test(low)) A.wow++;
  if (prompt.includes('?')) A.questions++;
  const letters = prompt.replace(/[^A-Za-zА-Яа-яЁё]/g, '');
  if (letters.length >= 12 && letters.replace(/[^A-ZА-ЯЁ]/g, '').length / letters.length > 0.75) A.allCaps++;
  return words;
}

export function scoreReply(A, text) {
  A.aiWords += wordCount(text);
  if (/absolutely right|абсолютно прав|ты прав|вы абсолютно правы/i.test(text)) A.absolutelyRight++;
  if (/great question|отличный вопрос|хороший вопрос/i.test(text)) A.greatQuestion++;
}

// Normalize model IDs across Anthropic, OpenAI/Codex, Google/Gemini, Cursor
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

export function prettyModel(id) {
  if (!id || id === '<synthetic>' || id === 'unknown') return { family: 'other', vendor: 'Other', ver: 0, name: 'Unknown' };
  const raw = String(id).trim();
  const low = raw.toLowerCase();

  // Claude models
  if (low.includes('claude') || /^(opus|sonnet|haiku|fable|mythos)/.test(low)) {
    const s = low.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '');
    let m = s.match(/^(opus|sonnet|haiku|fable|mythos)-(\d+)(?:[.-](\d{1,2}))?(?:-|$)/);
    if (m) return { family: m[1], vendor: 'Anthropic', ver: Number(m[2] + '.' + (m[3] || 0)), name: `Claude ${cap(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}` };
    m = s.match(/^(\d+)(?:[.-](\d))?-(opus|sonnet|haiku)/);
    if (m) return { family: m[3], vendor: 'Anthropic', ver: Number(m[1] + '.' + (m[2] || 0)), name: `Claude ${cap(m[3])} ${m[1]}${m[2] ? '.' + m[2] : ''}` };
    return { family: 'claude', vendor: 'Anthropic', ver: 4, name: raw };
  }

  // OpenAI / Codex models
  if (low.startsWith('gpt-') || low.startsWith('o1') || low.startsWith('o3') || low.startsWith('o4') || low.includes('codex')) {
    if (low.includes('codex-auto') || low.includes('codex-mini')) return { family: 'codex', vendor: 'OpenAI', ver: 5, name: 'Codex Mini' };
    let m = low.match(/^gpt-(\d+(?:\.\d+)?)(?:-([a-z0-9-]+))?/);
    if (m) {
      const sub = m[2] ? m[2].replace(/-\d{4}-\d{2}-\d{2}$/, '').replace(/-preview$/, '') : '';
      const niceSub = sub ? ' ' + sub.split('-').map(cap).join(' ') : '';
      return { family: 'gpt', vendor: 'OpenAI', ver: Number(m[1]), name: `GPT-${m[1]}${niceSub}`.trim() };
    }
    if (/^o[134]/.test(low)) {
      const clean = low.replace(/-\d{4}-\d{2}-\d{2}$/, '');
      return { family: 'o-series', vendor: 'OpenAI', ver: 3, name: clean.toUpperCase().replace(/^O/, 'o') };
    }
    return { family: 'codex', vendor: 'OpenAI', ver: 5, name: raw };
  }

  // Gemini / Antigravity models
  if (low.includes('gemini')) {
    let m = low.match(/gemini-(\d+(?:\.\d+)?)-([a-z]+)/);
    if (m) return { family: 'gemini', vendor: 'Google', ver: Number(m[1]), name: `Gemini ${m[1]} ${cap(m[2])}` };
    return { family: 'gemini', vendor: 'Google', ver: 3, name: raw };
  }

  return { family: 'other', vendor: 'Other', ver: 0, name: raw };
}

// USD per 1M tokens: [input, output, cacheRead]
export function modelPrice(pm) {
  const { family, ver, name } = pm;
  const low = name.toLowerCase();
  switch (family) {
    case 'fable': case 'mythos': return ver >= 5.2 ? [8, 40, 0.2] : [10, 50, 0.25];
    case 'opus': return ver >= 5.5 ? [4, 20, 0.2] : ver >= 4.5 ? [5, 25, 0.5] : [15, 75, 1.5];
    case 'sonnet': return ver >= 5 ? [2, 10, 0.2] : [3, 15, 0.3];
    case 'haiku': return ver >= 5.5 ? [0.1, 0.5, 0.01] : [0.8, 4, 0.08];
    case 'gpt':
      if (low.includes('mini') || low.includes('nano')) return [0.25, 2.0, 0.025];
      if (low.includes('codex')) return [1.5, 12.0, 0.15];
      if (ver >= 5) return [1.25, 10.0, 0.125];
      return [2.5, 10.0, 1.25];
    case 'codex': return [1.5, 12.0, 0.15];
    case 'o-series': return low.includes('mini') ? [1.1, 4.4, 0.275] : [2.0, 8.0, 0.5];
    case 'gemini':
      if (low.includes('flash') || low.includes('lite')) return [0.15, 0.6, 0.04];
      return [1.25, 10.0, 0.3];
    default: return [2.5, 10.0, 0.25];
  }
}

export function mergeAgg(acc, p) {
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'number') acc[k] = (acc[k] || 0) + v;
    else if (Array.isArray(v) && k === 'sessions') acc[k] = (acc[k] || []).concat(v);
    else if (Array.isArray(v)) acc[k] = (acc[k] || new Array(v.length).fill(0)).map((x, i) => x + v[i]);
    else if (k === 'firstPrompt') { if (v && (!acc[k] || v.ts < acc[k].ts)) acc[k] = v; }
    else if (k === 'longestPrompt') { if (v && (!acc[k] || v.words > acc[k].words)) acc[k] = v; }
    else if (v && typeof v === 'object') {
      acc[k] ||= {};
      for (const [kk, vv] of Object.entries(v)) {
        if (typeof vv === 'number') acc[k][kk] = (acc[k][kk] || 0) + vv;
        else if (vv && typeof vv === 'object') {
          const t = (acc[k][kk] ||= {});
          for (const [a, b] of Object.entries(vv)) {
            if (typeof b === 'number') t[a] = (t[a] || 0) + b;
            else if (b && typeof b === 'object') {
              const sub = (t[a] ||= {});
              for (const [sa, sb] of Object.entries(b)) if (typeof sb === 'number') sub[sa] = (sub[sa] || 0) + sb;
            } else if (!t[a]) t[a] = b;
          }
        }
      }
    }
  }
  return acc;
}
