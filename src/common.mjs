// Shared helpers for AI Wrapped multi-source scanners.
import path from 'node:path';

export const GAP_CAP_MS = 5 * 60 * 1000; // idle gaps > 5m do not count as active human time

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

// Semantic classification of MCP servers so creative/media/browser/ops MCPs
// do NOT falsely inflate "toolsmith / harness engineer".
const MCP_DOMAINS = [
  ['media_design', /(higgsfield|kling|runway|luma|midjourney|flux|ideogram|recraft|elevenlabs|suno|udio|ffmpeg|remotion|blender|figma|canva|stitch|nano[-_]?banana|imagen|veo|sora|heygen|descript|capcut|whisper|video|image|audio|photo|media|design)/i],
  ['browser', /(browser|yab[-_]?browser|playwright|puppeteer|selenium|chrome|devtools|cdp|firecrawl|browserbase|stagehand)/i],
  ['content_social', /(viralmaxing|youtube|instagram|tiktok|threads|twitter|linkedin|scrapecreators|apify|meta[-_]?ads|webflow|framer|substack|wordpress|social)/i],
  ['comms_ops', /(telegram|slack|discord|whatsapp|gmail|mail|calendar|gog|linear|jira|asana|notion|obsidian|airtable|crm|hubspot|amocrm|prior|sheets)/i],
  ['research', /(perplexity|tavily|exa|brave|context7|qmd|diary|wiki|arxiv|scholar|rag|search)/i],
  ['dev_infra', /(supabase|postgres|mysql|sqlite|redis|github|gitlab|vercel|netlify|cloudflare|aws|docker|k8s|terraform|sentry|xcode|posthog|stripe)/i],
];

export function classifyMcpServer(serverName) {
  if (!serverName) return 'other';
  for (const [domain, re] of MCP_DOMAINS) {
    if (re.test(serverName)) return domain;
  }
  return 'other';
}

export function isHarnessPath(fp) {
  if (!fp || typeof fp !== 'string') return false;
  return /(?:^|[\\/])(?:\.claude|\.codex|\.agents|\.cursor|skills|hooks)(?:[\\/]|$)|(?:^|[\\/])(?:SKILL|AGENTS|CLAUDE)\.md$|mcp\.json$/i.test(fp);
}

// Bilingual (EN + RU) use-case genres with strict word boundaries to prevent
// substring false positives (e.g. работа->бот, продукт->прод, контекст->текст, build->ui).
export const CATEGORIES = [
  ['design', 'Дизайн и медиа', 'Design & media', [
    /\b(design|redesign|logo|thumbnail|image|images|video|animation|animate|color|palette|font|typography|brand|branding|figma|canva|higgsfield|remotion|render|editing|photo|music|audio|subtitle|subtitles|voiceover|carousel|mockup|wireframe|shader|layout|reel|reels|shorts)\b/i,
    /(?<![а-яё])(дизайн[а-яё]*|редизайн[а-яё]*|обложк[а-яё]*|картинк[а-яё]*|изображен[а-яё]*|видео[а-яё]*|ролик[а-яё]*|рилс[а-яё]*|шортс[а-яё]*|сторис|карусел[а-яё]*|монтаж[а-яё]*|анимац[а-яё]*|шрифт[а-яё]*|цвет[а-яё]*|палитр[а-яё]*|стил[ьяею][а-яё]*|бренд[а-яё]*|рендер[а-яё]*|фото[а-яё]*|звук[а-яё]*|музык[а-яё]*|озвучк[а-яё]*|субтитр[а-яё]*|макет[а-яё]*|типографик[а-яё]*|презентац[а-яё]*|визуал[а-яё]*)(?![а-яё])/i,
  ]],
  ['content', 'Контент и тексты', 'Writing & content', [
    /\b(write|writing|rewrite|script|linkedin|email|newsletter|blog|article|caption|outline|tweet|thread|storytelling|proposal|copywriting)\b/i,
    /(?<![а-яё])(сценари[а-яё]*|пост(?:а|у|ом|е|ы|ов|ах)?|текст(?:а|у|ом|е|ы|ов)?|стать[а-яё]*|рассылк[а-яё]*|письм[а-яё]*|описани[а-яё]*|заголов[а-яё]*|хук(?:и|ов|а)?|копирайт[а-яё]*|редактур[а-яё]*|перепиши|напиши)(?![а-яё])/i,
  ]],
  ['building', 'Сборка продуктов', 'Building apps & sites', [
    /\b(build|website|landing|component|frontend|front-end|backend|react|next\.?js|nuxt|vue|svelte|feature|implement|dashboard|prototype|mvp|extension|widget|endpoint|api)\b/i,
    /\b(app|ui|site)\b/i,
    /(?<![а-яё])(собери|сайт[а-яё]*|лендинг[а-яё]*|приложени[а-яё]*|интерфейс[а-яё]*|фич[а-яё]*|кнопк[а-яё]*|экран[а-яё]*|страниц[а-яё]*|компонент[а-яё]*|виджет[а-яё]*|вёрстк[а-яё]*|верстк[а-яё]*|бэкенд[а-яё]*|фронтенд[а-яё]*)(?![а-яё])/i,
  ]],
  ['bugs', 'Фикс багов', 'Fixing bugs', [
    /\b(bug|bugs|error|errors|fix|fixing|broken|crash|crashing|failing|fails|doesn'?t work|not working|traceback|exception|stack trace|debug|hotfix)\b/i,
    /(?<![а-яё])(баг[а-яё]*|ошибк[а-яё]*|сломал[а-яё]*|почин[а-яё]*|не работает|падает|упал[а-яё]*|фикс[а-яё]*|исправ[а-яё]*|краш[а-яё]*|дебаг[а-яё]*|отлад[а-яё]*)(?![а-яё])/i,
  ]],
  ['agents', 'Агенты и автоматизация', 'Automation & agents', [
    /\b(automate|automation|workflow|n8n|zapier|agent|agents|subagent|cron|schedule|webhook|integration|mcp|pipeline|bot|scrape|scraper|skill|harness)\b/i,
    /(?<![а-яё])(скилл?[а-яё]*|агент[а-яё]*|субагент[а-яё]*|автоматизац[а-яё]*|бот(?:а|у|ом|е|ы|ов)?|пайплайн[а-яё]*|воркфлоу|крон[а-яё]*|триггер[а-яё]*|конвейер[а-яё]*|парсер[а-яё]*|харнес[а-яё]*)(?![а-яё])/i,
  ]],
  ['data', 'Аналитика и данные', 'Data & analysis', [
    /\b(data|analy[sz]e|analysis|csv|spreadsheet|excel|chart|report|metrics|sql|database|postgres|stats|forecast|cohort|funnel|conversion)\b/i,
    /(?<![а-яё])(воронк[а-яё]*|аналитик[а-яё]*|метрик[а-яё]*|цифр[а-яё]*|отч[её]т[а-яё]*|таблиц[а-яё]*|выгрузк[а-яё]*|баз[аеуы]|статистик[а-яё]*|конверс[а-яё]*|посчитай[а-яё]*|график[а-яё]*|дашборд[а-яё]*)(?![а-яё])/i,
  ]],
  ['research', 'Ресёрч и стратегия', 'Research & strategy', [
    /\b(research|explain|compare|summari[sz]e|strategy|competitor|audit|interview|transcript|understand|investigate)\b/i,
    /(?<![а-яё])(ресёрч[а-яё]*|исследован[а-яё]*|разбор[а-яё]*|разбери|стратег[а-яё]*|сравни[а-яё]*|изучи[а-яё]*|подумаем|гипотез[а-яё]*|конкурент[а-яё]*|звонок|созвон[а-яё]*|стенограмм[а-яё]*|объясни)(?![а-яё])/i,
  ]],
  ['devops', 'Деплой и инфра', 'DevOps & setup', [
    /\b(deploy|deployment|install|setup|config|configure|server|docker|git|github|vercel|netlify|env|ssh|vps|aws|domain|dns|ci|cd|nginx|caddy)\b/i,
    /(?<![а-яё])(депло[а-яё]*|выкат[а-яё]*|сервер[а-яё]*|докер[а-яё]*|гит[а-яё]*|коммит[а-яё]*|ветк[а-яё]*|мерж[а-яё]*|настрой[а-яё]*|установ[а-яё]*|прод(?:е|а|у)?|пуш[а-яё]*|репозитор[а-яё]*)(?![а-яё])/i,
  ]],
  ['refactor', 'Рефакторинг', 'Refactoring & cleanup', [
    /\b(refactor|clean ?up|organi[sz]e|rename|simplify|restructure|migrate|migration|tidy)\b/i,
    /(?<![а-яё])(рефактор[а-яё]*|почист[а-яё]*|упрост[а-яё]*|переимен[а-яё]*|перенес[а-яё]*|миграц[а-яё]*|структур[а-яё]*)(?![а-яё])/i,
  ]],
  ['review', 'Тесты и ревью', 'Testing & review', [
    /\b(test|tests|testing|review|verify|qa|lint|coverage|pytest|vitest|jest)\b/i,
    /(?<![а-яё])(тест(?:ы|ов|а|ам|ах|ир[а-яё]*)?|ревью|проверь|валидац[а-яё]*|проверк[а-яё]*)(?![а-яё])/i,
  ]],
];

export function categorize(text, signals = null) {
  const scores = {};
  if (text) {
    for (const [key, , , regexes] of CATEGORIES) {
      const matched = new Set();
      for (const re of regexes) {
        const g = new RegExp(re.source, 'gi');
        let m;
        while ((m = g.exec(text)) !== null) {
          matched.add(m[0].toLowerCase().slice(0, 6));
          if (matched.size >= 12) break;
        }
      }
      if (matched.size) scores[key] = matched.size;
    }
  }
  if (signals) {
    if (signals.mediaMcp) scores.design = (scores.design || 0) + Math.min(4, signals.mediaMcp);
    if (signals.socialMcp) scores.content = (scores.content || 0) + Math.min(3, signals.socialMcp);
    if (signals.designFiles) scores.design = (scores.design || 0) + Math.min(2, signals.designFiles);
    if (signals.researchMcp) scores.research = (scores.research || 0) + Math.min(2, signals.researchMcp);
  }
  let bestKey = 'other', best = 0;
  for (const [key, val] of Object.entries(scores)) {
    if (val > best) { best = val; bestKey = key; }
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
  let root = cwd.split(/[\\/]\.claude[\\/]worktrees[\\/]/)[0];
  const bbWt = root.match(/[\\/]worktrees[\\/][^\\/]+[\\/]([^\\/]+)/);
  if (bbWt) return bbWt[1];
  const parts = root.replace(/[\\/]+$/, '').split(/[\\/]/);
  const base = (parts[parts.length - 1] || '').replace(/[-_][0-9a-f]{6,}$/i, '');
  if (!base || base === '/' || base === '~') return null;
  return base;
}

export function detectLangFromPath(fp) {
  if (!fp || typeof fp !== 'string') return null;
  const parts = fp.split(/[\\/]/);
  const base = (parts[parts.length - 1] || '').toLowerCase();
  const ext = base === 'dockerfile' ? 'dockerfile' : base.includes('.') ? base.split('.').pop() : '';
  return LANGS[ext] || null;
}

export function newAgg() {
  return {
    files: 0, bytes: 0, subagentFiles: 0,
    sources: {},
    models: {},
    tools: {}, skills: {}, slash: {}, mcp: {}, mcpDomains: {}, agentTypes: {}, langs: {},
    hours: new Array(24).fill(0), weekdays: new Array(7).fill(0),
    days: {},
    sessions: [],
    prompts: 0, promptWords: 0, slashPrompts: 0, customSlashPrompts: 0, harnessFileEdits: 0,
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

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

export function prettyModel(id) {
  if (!id || id === '<synthetic>' || id === 'unknown') return { family: 'other', vendor: 'Other', ver: 0, name: 'Unknown' };
  // Strip Bedrock/Vertex/OpenRouter provider prefixes and date/variant suffixes
  const raw = String(id).trim()
    .replace(/^(?:us\.|eu\.|global\.)?(?:anthropic|openai|google|vertex_ai|bedrock)[/.:]/i, '')
    .replace(/@\d{6,8}$/, '')
    .replace(/:thinking$/i, '');
  const low = raw.toLowerCase();

  if (low.includes('claude') || /^(opus|sonnet|haiku|fable|mythos)/.test(low)) {
    const s = low.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '');
    let m = s.match(/^(opus|sonnet|haiku|fable|mythos)-(\d+)(?:[.-](\d{1,2}))?(?:-|$)/);
    if (m) return { family: m[1], vendor: 'Anthropic', ver: Number(m[2] + '.' + (m[3] || 0)), name: `Claude ${cap(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}` };
    m = s.match(/^(\d+)(?:[.-](\d))?-(opus|sonnet|haiku)/);
    if (m) return { family: m[3], vendor: 'Anthropic', ver: Number(m[1] + '.' + (m[2] || 0)), name: `Claude ${cap(m[3])} ${m[1]}${m[2] ? '.' + m[2] : ''}` };
    return { family: 'claude', vendor: 'Anthropic', ver: 4, name: raw };
  }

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

  if (low.includes('gemini')) {
    let m = low.match(/gemini-(\d+(?:\.\d+)?)-([a-z]+)/);
    if (m) return { family: 'gemini', vendor: 'Google', ver: Number(m[1]), name: `Gemini ${m[1]} ${cap(m[2])}` };
    return { family: 'gemini', vendor: 'Google', ver: 3, name: raw };
  }

  return { family: 'other', vendor: 'Other', ver: 0, name: raw };
}

export function modelPrice(pm) {
  const { family, ver, name } = pm;
  const low = name.toLowerCase();
  switch (family) {
    case 'fable': case 'mythos': return ver >= 5.2 ? [8, 40, 0.2] : [10, 50, 0.25];
    case 'opus': return ver >= 5.5 ? [4, 20, 0.2] : ver >= 4.5 ? [5, 25, 0.5] : [15, 75, 1.5];
    case 'sonnet': return ver >= 5 ? [2, 10, 0.2] : [3, 15, 0.3];
    case 'haiku': return ver >= 5.5 ? [0.1, 0.5, 0.01] : ver >= 4.5 ? [1, 5, 0.1] : [0.8, 4, 0.08];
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
