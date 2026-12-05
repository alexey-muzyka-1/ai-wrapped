// Aggregates merged multi-source stats into the final Wrapped JSON payload.
import { categoryLabel, classifyMcpServer, dayKey, modelPrice, prettyModel } from './common.mjs';

const SOURCE_META = {
  'claude-code': { label: 'Claude Code', color: '#E2653A' },
  'codex':       { label: 'Codex',       color: '#10A37F' },
  'gemini':      { label: 'Gemini',      color: '#4E86F5' },
  'cursor':      { label: 'Cursor',      color: '#6C4BFF' },
  'chatgpt':     { label: 'ChatGPT',     color: '#0EAD69' },
  'claude-web':  { label: 'Claude.ai',   color: '#F4A261' },
};

const AGENTIC_SOURCES = new Set(['claude-code', 'codex', 'gemini']);

function phi(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

// Circular mean hour in [0, 24) so midnight/01:00/02:00 work stays nocturnal instead of averaging to morning.
export function circularMeanHour(hours) {
  let sinSum = 0, cosSum = 0, total = 0;
  for (let h = 0; h < 24; h++) {
    const w = hours[h] || 0;
    if (!w) continue;
    const rad = (h / 24) * Math.PI * 2;
    sinSum += w * Math.sin(rad);
    cosSum += w * Math.cos(rad);
    total += w;
  }
  if (!total) return 12;
  let ang = Math.atan2(sinSum, cosSum);
  if (ang < 0) ang += Math.PI * 2;
  return (ang / (Math.PI * 2)) * 24;
}

export function buildWrappedData({ A, wall, year, name, lang = 'ru', totalFiles }) {
  // ---------- models & API value ----------
  const modelRows = {};
  let usd = 0, tokIn = 0, tokOut = 0, tokCR = 0, tokCW = 0;
  for (const [id, m] of Object.entries(A.models || {})) {
    const pm = prettyModel(id);
    if (pm.name === 'Unknown') continue;
    const [pi, po, pr] = modelPrice(pm);
    const cost = (m.input * pi + m.output * po + m.cacheRead * pr + m.cacheWrite * pi * 1.25) / 1e6;
    usd += cost; tokIn += m.input; tokOut += m.output; tokCR += m.cacheRead; tokCW += m.cacheWrite;
    const r = (modelRows[pm.name] ||= { name: pm.name, family: pm.family, vendor: pm.vendor, msgs: 0, tokens: 0, output: 0, usd: 0 });
    r.msgs += m.msgs;
    r.tokens += m.input + m.output + m.cacheRead + m.cacheWrite;
    r.output += m.output;
    r.usd += cost;
  }
  const totalMsgs = Object.values(modelRows).reduce((a, r) => a + r.msgs, 0) || 1;
  const models = Object.values(modelRows)
    .sort((a, b) => b.msgs - a.msgs)
    .map(r => ({ ...r, share: r.msgs / totalMsgs, usd: Math.round(r.usd) }));

  // ---------- ecosystems / sources breakdown ----------
  const srcList = Object.entries(A.sources || {})
    .filter(([, s]) => s.prompts > 0 || s.msgs > 0 || s.tokens > 0)
    .map(([id, s]) => ({
      id,
      name: SOURCE_META[id]?.label || id,
      color: SOURCE_META[id]?.color || '#E2653A',
      sessions: s.sessions || 0,
      prompts: s.prompts || 0,
      msgs: s.msgs || 0,
      tokens: s.tokens || 0,
      hours: Math.round((s.minutes || 0) / 6) / 10,
    }))
    .sort((a, b) => b.prompts - a.prompts || b.msgs - a.msgs);
  const srcTotalPrompts = srcList.reduce((a, s) => a + s.prompts, 0) || 1;
  const sources = srcList.map(s => ({ ...s, share: s.prompts / srcTotalPrompts }));

  // ---------- days, streaks (human prompts > 0), wall-clock vs parallel agent hours ----------
  const activeDayKeys = Object.keys(A.days || {}).filter(k => A.days[k].prompts > 0).sort();
  const fallbackDayKeys = activeDayKeys.length ? activeDayKeys : Object.keys(A.days || {}).filter(k => A.days[k].msgs > 0).sort();
  let longest = 0, run = 0, prev = null, longestEnd = null;
  for (const k of fallbackDayKeys) {
    const d = new Date(k + 'T12:00:00');
    run = prev && Math.round((d - prev) / 864e5) === 1 ? run + 1 : 1;
    if (run > longest) { longest = run; longestEnd = k; }
    prev = d;
  }

  const sessionsMain = (A.sessions || []).filter(s => s.prompts > 0);
  const agenticSessionsN = Math.max(1, sessionsMain.filter(s => AGENTIC_SOURCES.has(s.source)).length);
  const activeMinutes = sessionsMain.reduce((a, s) => a + s.activeMin, 0);
  let wallMinutes = 0;
  const wallByDay = {};
  const Y0 = new Date(year, 0, 1).getTime();
  for (let i = 0; i < wall.length; i++) {
    if (wall[i]) {
      wallMinutes++;
      const k = dayKey(new Date(Y0 + i * 60000));
      wallByDay[k] = (wallByDay[k] || 0) + 1;
    }
  }

  const activeDaysN = Math.max(1, fallbackDayKeys.length);
  const biggest = fallbackDayKeys.reduce((b, k) => (!b || A.days[k].prompts > A.days[b].prompts ? k : b), null);
  const longestSession = sessionsMain.reduce((b, s) => (!b || s.activeMin > b.activeMin ? s : b), null);
  const sortedLens = sessionsMain.map(s => s.activeMin).sort((a, b) => a - b);
  const medianSession = sortedLens.length ? sortedLens[Math.floor(sortedLens.length / 2)] : 0;

  // ---------- projects, use cases, tools, MCP domains, langs ----------
  const IGNORE_PROJECTS = new Set(['unknown', 'codex', 'antigravity', 'cursor', 'ChatGPT', 'Claude.ai']);
  const projMap = {};
  for (const s of sessionsMain) {
    const pName = s.project || 'unknown';
    if (IGNORE_PROJECTS.has(pName)) continue;
    const p = (projMap[pName] ||= { name: pName, minutes: 0, sessions: 0, prompts: 0 });
    p.minutes += s.activeMin; p.sessions++; p.prompts += s.prompts;
  }
  const projects = Object.values(projMap).sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts);

  const caseMap = {};
  for (const s of sessionsMain) {
    const c = (caseMap[s.cat] ||= { key: s.cat, name: categoryLabel(s.cat, lang), sessions: 0, prompts: 0 });
    c.sessions++; c.prompts += s.prompts;
  }
  // Normalize recognized genres among classified prompts so treemap shares are meaningful
  const recognizedPrompts = sessionsMain.filter(s => s.cat !== 'other').reduce((a, s) => a + s.prompts, 0);
  const caseDenom = recognizedPrompts || sessionsMain.reduce((a, s) => a + s.prompts, 0) || 1;
  const useCases = Object.values(caseMap)
    .sort((a, b) => b.prompts - a.prompts)
    .map(c => ({ ...c, share: c.prompts / caseDenom }));

  const top = (o, n = 10) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, count]) => ({ name: k, count }));
  const toolTotal = Object.values(A.tools || {}).reduce((a, b) => a + b, 0);
  const langTotal = Object.values(A.langs || {}).reduce((a, b) => a + b, 0) || 1;
  const langs = top(A.langs, 8).map(l => ({ ...l, share: l.count / langTotal }));

  // Semantic MCP breakdown (prevents Higgsfield / Figma / Browser MCP from being mislabeled as harness engineering)
  const mcpClean = Object.fromEntries(Object.entries(A.mcp || {}).filter(([k]) => !/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(k)));
  const mcpByDomain = { media_design: 0, browser: 0, content_social: 0, comms_ops: 0, research: 0, dev_infra: 0, other: 0 };
  for (const [srv, cnt] of Object.entries(mcpClean)) {
    const dom = classifyMcpServer(srv);
    mcpByDomain[dom] = (mcpByDomain[dom] || 0) + cnt;
  }
  const mcpTotal = Object.values(mcpByDomain).reduce((a, b) => a + b, 0);

  // ---------- percentile (across ALL active days, not just token-only days) ----------
  const perDay = usd / activeDaysN;
  const topRaw = perDay > 0 ? (1 - phi((Math.log(perDay) - Math.log(8.33)) / 1.0)) * 100 : 100;
  const BUCKETS = [0.01, 0.1, 0.5, 1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50];
  const topPct = usd > 0 ? (BUCKETS.find(b => topRaw <= b) ?? null) : null;

  // ---------- balanced [0..1] traits & personality ----------
  const T = A.tools || {};
  const builds = (T.Edit || 0) + (T.Write || 0) + (T.MultiEdit || 0) + (T.NotebookEdit || 0);
  const reads = (T.Read || 0) + (T.Grep || 0) + (T.Glob || 0) + (T.WebFetch || 0) + (T.WebSearch || 0) + (T.LS || 0);
  const hoursTotal = (A.hours || []).reduce((a, b) => a + b, 0) || 1;
  const share = (from, to) => { let n = 0; for (let h = from; h !== to; h = (h + 1) % 24) n += (A.hours[h] || 0); return n / hoursTotal; };
  const sessionsN = Math.max(1, sessionsMain.length);
  const clamp = x => Math.max(0, Math.min(1, x));
  const caseShare = key => (caseMap[key]?.prompts || 0) / caseDenom;

  // Shannon-entropy polyglot score (ignores sources with < 2% share so 1 stray prompt doesn't inflate score)
  const significantSrcs = sources.filter(s => s.share >= 0.02);
  let entropy = 0;
  for (const s of significantSrcs) entropy -= s.share * Math.log(s.share);
  const effSources = Math.exp(entropy);

  const mediaMcpShare = (mcpByDomain.media_design + mcpByDomain.content_social) / Math.max(1, toolTotal);
  const prodBrowserShare = mcpByDomain.browser / Math.max(1, toolTotal);
  const opsMcpShare = (mcpByDomain.comms_ops + mcpByDomain.browser) / Math.max(1, toolTotal);
  const devMcpShare = mcpByDomain.dev_infra / Math.max(1, toolTotal);
  const creativeMcpRatio = (mcpByDomain.media_design + mcpByDomain.content_social + mcpByDomain.browser * 0.5) / Math.max(1, mcpTotal);

  const hasCodeTools = builds + reads >= 10;
  const buildSignal = hasCodeTools
    ? builds / Math.max(1, builds + reads)
    : clamp(caseShare('building') + caseShare('design') + caseShare('content'));

  const traits = {
    build: clamp(buildSignal),
    creator: clamp(caseShare('content') * 0.9 + caseShare('design') * 1.1 + clamp(mediaMcpShare / 0.08) * 0.45 + clamp(prodBrowserShare / 0.12) * 0.25),
    design: clamp(caseShare('design') * 1.35 + clamp(mcpByDomain.media_design / Math.max(1, toolTotal) / 0.06) * 0.45),
    night: share(21, 3), // 6h window: 21:00–02:59
    early: share(5, 11), // 6h window: 05:00–10:59
    delegate: clamp((A.subagentsSpawned || 0) / agenticSessionsN / 3),
    marathon: clamp(medianSession / 50),
    polite: clamp(((A.please || 0) + (A.thanks || 0)) / Math.max(1, A.prompts) / 0.25),
    // True harness engineering: harness files edited + Skill tool + custom slash commands + dev/infra MCPs (NOT media/browser MCPs!)
    toolsmith: clamp(
      0.40 * clamp((A.harnessFileEdits || 0) / Math.max(10, A.filesTouched || 10) / 0.12) +
      0.35 * clamp((T.Skill || 0) / Math.max(1, toolTotal) / 0.06) +
      0.15 * clamp((A.customSlashPrompts || 0) / Math.max(1, A.prompts) / 0.08) +
      0.10 * clamp(devMcpShare / 0.08)
    ),
    operator: clamp(caseShare('agents') * 0.85 + clamp(opsMcpShare / 0.10) * 0.45),
    shipper: clamp((A.gitCommits || 0) / activeDaysN / 3),
    research: clamp((caseShare('research') + caseShare('data')) * 0.85 + (hasCodeTools ? (reads / Math.max(1, builds + reads)) * 0.35 : 0.2)),
    variety: clamp(projects.length / 25),
    speed: clamp(sessionsN / activeDaysN / 8),
    polyglot: clamp((effSources - 1) / 2.2),
  };

  // All archetype scores are strictly normalized to [0..1] so no single heuristic hijacks every profile.
  const ru = lang === 'ru';
  const ARCHETYPES = [
    { key: 'creator', name: ru ? 'Контент-креатор' : 'The Creator',
      score: clamp(0.45 * caseShare('design') + 0.40 * caseShare('content') + 0.35 * clamp(mediaMcpShare / 0.06) + 0.20 * (creativeMcpRatio > 0.4 ? creativeMcpRatio : 0)),
      colors: ['#FF4D00', '#FFD23F'],
      tagline: ru ? 'ИИ для тебя — продакшн-студия, а не просто чат.' : 'AI is your production studio, not just a chat.',
      desc: ru ? 'Генерация медиа, дизайн, сценарии, монтаж и публикация. Ты превратил нейронки и MCP-сервисы в собственный творческий конвейер.' : 'Media generation, design, scripts, and publishing. You turned AI into a full creative studio.' },
    { key: 'conductor', name: ru ? 'Дирижёр агентов' : 'The Conductor',
      score: clamp(0.65 * traits.delegate + 0.35 * traits.polyglot),
      colors: ['#00C2A8', '#B4FF39'],
      tagline: ru ? 'Зачем делать руками, если можно запустить оркестр?' : 'Why do it alone when you can conduct an orchestra?',
      desc: ru ? 'Ты запускал параллельных агентов и перепрыгивал между экосистемами как тимлид с бесконечным штатом. Для тебя ИИ — не чат, а команда.' : 'You ran parallel subagents across multiple AI ecosystems like a lead with an infinite hiring budget.' },
    { key: 'architect', name: ru ? 'Архитектор' : 'The Architect',
      score: clamp(0.45 * traits.build + 0.35 * caseShare('building') + 0.20 * traits.marathon),
      colors: ['#FF6B35', '#FFD23F'],
      tagline: ru ? 'Пришёл строить — и построил целые системы.' : 'You came to build, and you built a lot.',
      desc: ru ? 'Большая часть твоего времени с ИИ ушла на созидание: новые файлы, крупные правки, целые продукты. Ты думаешь чертежами, а агенты кладут кирпичи.' : 'Most of your AI time went into making things: new files, big edits, whole systems.' },
    { key: 'toolsmith', name: ru ? 'Инженер харнеса' : 'The Toolsmith',
      score: traits.toolsmith,
      colors: ['#7B2FF7', '#F72585'],
      tagline: ru ? 'Ты строишь инструменты, которые строят всё остальное.' : 'You built the tools that build the things.',
      desc: ru ? 'Скиллы, правила AGENTS.md, кастомные команды и инфраструктура агентов. Ты собрал из нейронок собственную операционную систему.' : 'Skills, agent rules, custom commands, and harness infrastructure run your workflow.' },
    { key: 'operator', name: ru ? 'Оператор систем' : 'The Operator',
      score: traits.operator,
      colors: ['#1E4BFF', '#00D492'],
      tagline: ru ? 'Рутина работает сама, пока ты держишь пульт.' : 'Routines run themselves while you hold the console.',
      desc: ru ? 'Автоматизации, браузерные процессы, боты и связки сервисов — ты системно перекладываешь повторяющуюся работу на агентов.' : 'Automations, browser ops, and connected workflows run your day-to-day.' },
    { key: 'researcher', name: ru ? 'Исследователь' : 'The Researcher',
      score: traits.research,
      colors: ['#2EC4B6', '#8ECAE6'],
      tagline: ru ? 'Сначала глубина и факты, потом действия.' : 'Depth and facts first, execution second.',
      desc: ru ? 'Аналитика, разборы, поиск закономерностей и проверка гипотез. ИИ стал твоим главным исследовательским штабом.' : 'Analysis, strategy, and evidence-backed decisions powered by AI.' },
    { key: 'shipper', name: ru ? 'Шиппер' : 'The Shipper',
      score: clamp(0.75 * traits.shipper + 0.25 * caseShare('devops')),
      colors: ['#FF3D71', '#FFC93C'],
      tagline: ru ? 'Не закоммитил — значит не было.' : 'If it is not committed, it did not happen.',
      desc: ru ? 'Твои сессии заканчиваются коммитами и деплоем. ИИ для тебя — напарник, который доводит дело до прода.' : 'Your sessions end in commits and shipped code.' },
    { key: 'detective', name: ru ? 'Детектив' : 'The Detective',
      score: clamp(0.80 * caseShare('bugs') + 0.20 * caseShare('review')),
      colors: ['#2EC4B6', '#CBF3F0'],
      tagline: ru ? 'Ни один баг от тебя не уйдёт.' : 'No bug survives you.',
      desc: ru ? 'Стектрейсы тебя не пугают — они показывают, куда копать.' : 'Error messages do not scare you.' },
    { key: 'owl', name: ru ? 'Ночная сова' : 'The Night Owl',
      score: traits.night > 0.38 ? clamp(traits.night * 1.15) : traits.night * 0.5,
      colors: ['#5B2EFF', '#00E5FF'],
      tagline: ru ? 'Лучшие идеи приходят после заката.' : 'Your best ideas show up after dark.',
      desc: ru ? 'Огромная доля твоих промптов улетела после 21:00. Пока остальные спали, ты и твои агенты катили релизы.' : 'A huge share of your prompts landed after 9 PM.' },
    { key: 'lark', name: ru ? 'Жаворонок' : 'The Early Bird',
      score: traits.early > 0.40 ? clamp(traits.early * 1.15) : traits.early * 0.5,
      colors: ['#FFB703', '#FF5D8F'],
      tagline: ru ? 'Сначала кофе, потом промпт.' : 'Coffee, then prompts.',
      desc: ru ? 'Твой пик продуктивности — пока остальные только открывают ноутбуки.' : 'You get your best work done before most people open their laptops.' },
    { key: 'marathoner', name: ru ? 'Марафонец' : 'The Marathoner',
      score: traits.marathon * 0.78,
      colors: ['#0EAD69', '#3BCEAC'],
      tagline: ru ? 'Ты не открываешь сессию — ты в неё переезжаешь.' : 'You do not start a session. You move in.',
      desc: ru ? 'Твои сессии длинные и глубокие. Если взялся за задачу, не отпускаешь до результата.' : 'Your sessions run long and deep.' },
    { key: 'speedrunner', name: ru ? 'Спидраннер' : 'The Speedrunner',
      score: clamp((1 - traits.marathon) * 0.4 + traits.speed * 0.45),
      colors: ['#FF006E', '#3A86FF'],
      tagline: ru ? 'Зашёл, решил, погнал дальше.' : 'In, done, next.',
      desc: ru ? 'Десятки коротких, точных сессий в день. Ты точно знаешь, что хочешь, ставишь задачу и идёшь дальше.' : 'Lots of short, sharp sessions.' },
  ];

  const persona = ARCHETYPES.reduce((b, a) => (a.score > b.score ? a : b));
  const runnerUp = ARCHETYPES.filter(a => a !== persona).reduce((b, a) => (a.score > b.score ? a : b));

  // Circular mean hour fixes midnight wrap-around (00:00–03:00 stays night, never averages to morning)
  const meanH = circularMeanHour(A.hours || []);
  const isNocturnal = traits.night >= 0.30 || meanH >= 19 || meanH < 4;
  const isMorning = !isNocturnal && (traits.early >= 0.35 || (meanH >= 5 && meanH < 12));

  const firstLetter = traits.creator >= 0.42 && traits.creator > traits.build
    ? 'C'
    : (traits.build >= 0.45 ? 'B' : 'R');

  const code = [
    firstLetter,
    (A.subagentsSpawned || 0) / agenticSessionsN >= 0.4 ? 'D' : 'S',
    isNocturnal ? 'O' : isMorning ? 'L' : 'A',
    medianSession >= 30 ? 'M' : 'Q',
  ].join('');

  const codeLegend = ru ? {
    C: ['Креатор', 'Создаёшь контент, дизайн и медиа.'],
    B: ['Строитель', 'Больше создаёшь, чем читаешь.'],
    R: ['Исследователь', 'Сначала разбираешься, потом правишь.'],
    D: ['Делегатор', 'Раздаёшь задачи субагентам.'],
    S: ['Соло', 'Работаешь с ИИ один на один.'],
    O: ['Сова', 'Пик активности — вечером и ночью.'],
    L: ['Жаворонок', 'Пик активности — утром.'],
    A: ['Дневной', 'Ровный дневной ритм работы.'],
    M: ['Марафон', 'Длинные глубокие сессии.'],
    Q: ['Спринт', 'Короткие чёткие заходы.'],
  } : {
    C: ['Creator', 'You produce content, design & media.'],
    B: ['Builder', 'You write more than you read.'],
    R: ['Reader', 'You explore before touching anything.'],
    D: ['Delegator', 'You hand work to subagents.'],
    S: ['Solo', 'You and AI, one on one.'],
    O: ['Owl', 'You peak late.'],
    L: ['Lark', 'You peak early.'],
    A: ['Daytime', 'Steady daytime rhythm.'],
    M: ['Marathon', 'Long, deep sessions.'],
    Q: ['Quick', 'Short, sharp sessions.'],
  };

  // Dynamic top-4 strongest traits so creators/researchers/operators don't get 4 low coder bars
  const allTraitBars = ru ? [
    { label: 'Креатор', value: traits.creator },
    { label: 'Строитель', value: traits.build },
    { label: 'Делегатор', value: traits.delegate },
    { label: 'Оператор', value: traits.operator },
    { label: 'Исследователь', value: traits.research },
    { label: 'Харнес', value: traits.toolsmith },
    { label: 'Марафонец', value: traits.marathon },
    { label: 'Сова', value: traits.night },
  ] : [
    { label: 'Creator', value: traits.creator },
    { label: 'Builder', value: traits.build },
    { label: 'Delegator', value: traits.delegate },
    { label: 'Operator', value: traits.operator },
    { label: 'Researcher', value: traits.research },
    { label: 'Toolsmith', value: traits.toolsmith },
    { label: 'Marathoner', value: traits.marathon },
    { label: 'Night owl', value: traits.night },
  ];
  const topTraits = allTraitBars.sort((a, b) => b.value - a.value).slice(0, 4);

  const heat = {};
  for (const k of fallbackDayKeys) heat[k] = A.days[k].prompts || Math.max(1, Math.round((A.days[k].msgs || 0) / 4));
  const peakHour = A.hours.indexOf(Math.max(...A.hours));
  const fmtHour = h => ru ? `${String(h).padStart(2, '0')}:00` : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
  const clockLabel = ru
    ? (peakHour >= 21 || peakHour < 4 ? 'Ночная сова' : peakHour < 10 ? 'Ранняя пташка' : peakHour < 13 ? 'Утренний билдер' : peakHour < 18 ? 'Дневной гриндер' : 'Вечерний шиппер')
    : (peakHour >= 21 || peakHour < 4 ? 'Night Owl' : peakHour < 10 ? 'Early Bird' : peakHour < 13 ? 'Morning Builder' : peakHour < 18 ? 'Afternoon Grinder' : 'Evening Shipper');

  const firstDay = fallbackDayKeys[0] || null;
  const yearStart = `${year}-01-01`;
  const coverageGap = firstDay ? Math.round((new Date(firstDay) - new Date(yearStart)) / 864e5) : 0;

  // Merge skills + custom slash commands cleanly (so slash commands aren't hidden when 1 Skill exists)
  const combinedSkills = { ...(A.skills || {}) };
  for (const [k, v] of Object.entries(A.slash || {})) combinedSkills[k] = (combinedSkills[k] || 0) + v;

  const lsProj = longestSession && !IGNORE_PROJECTS.has(longestSession.project) ? longestSession.project : null;

  return {
    version: 2,
    year,
    lang,
    name,
    generatedAt: new Date().toISOString(),
    coverage: {
      firstDay,
      lastDay: fallbackDayKeys.at(-1) || null,
      partial: coverageGap > 20,
      files: totalFiles,
      sourceCount: sources.length,
    },
    sources,
    totals: {
      sessions: sessionsMain.length,
      prompts: A.prompts || 0,
      replies: A.assistantTurns || 0,
      activeHours: Math.round(wallMinutes / 60),
      minutes: Math.round(wallMinutes),
      agentHours: Math.round(activeMinutes / 60),
      activeDays: fallbackDayKeys.length,
      longestStreak: longest,
      streakEnd: longestEnd,
      tokens: tokIn + tokOut + tokCR + tokCW,
      input: tokIn,
      output: tokOut,
      cacheRead: tokCR,
      cacheWrite: tokCW,
      aiWords: A.aiWords || 0,
      promptWords: A.promptWords || 0,
      linesWritten: A.linesWritten || 0,
      filesTouched: A.filesTouched || 0,
      subagents: A.subagentsSpawned || 0,
      commits: A.gitCommits || 0,
      pushes: A.gitPushes || 0,
      webSearches: A.webSearches || 0,
      webFetches: A.webFetches || 0,
      toolCalls: toolTotal,
      projects: projects.length,
      medianSessionMin: medianSession,
    },
    value: {
      usd: Math.round(usd),
      perActiveDay: Math.round(perDay * 100) / 100,
      topPct,
    },
    models: models.slice(0, 6),
    projects: projects.slice(0, 5).map(p => ({ name: p.name, hours: Math.round(p.minutes / 6) / 10, sessions: p.sessions, prompts: p.prompts })),
    skills: top(combinedSkills, 5),
    slash: top(A.slash, 5),
    tools: top(A.tools, 8),
    mcp: top(mcpClean, 5),
    mcpDomains: mcpByDomain,
    langs,
    useCases: useCases.slice(0, 8),
    clock: { hours: A.hours, peakHour, peakLabel: fmtHour(peakHour), label: clockLabel },
    weekdays: A.weekdays,
    heat,
    biggestDay: biggest ? {
      date: biggest,
      prompts: A.days[biggest].prompts,
      hours: Math.round((wallByDay[biggest] || 0) / 6) / 10,
      agentHours: Math.round(A.days[biggest].minutes / 6) / 10,
      sessions: A.days[biggest].sessions,
    } : null,
    longestSession: longestSession ? {
      project: lsProj,
      source: SOURCE_META[longestSession.source]?.label || longestSession.source,
      minutes: longestSession.activeMin,
      date: dayKey(new Date(longestSession.start)),
      prompts: longestSession.prompts,
    } : null,
    receipts: {
      absolutelyRight: A.absolutelyRight || 0,
      greatQuestion: A.greatQuestion || 0,
      please: A.please || 0,
      thanks: A.thanks || 0,
      sorry: A.sorry || 0,
      swears: A.swears || 0,
      pushback: A.pushback || 0,
      interrupts: A.interrupts || 0,
      allCaps: A.allCaps || 0,
      questions: A.questions || 0,
      wow: A.wow || 0,
    },
    firstPrompt: A.firstPrompt ? {
      date: dayKey(new Date(A.firstPrompt.ts)),
      text: A.firstPrompt.text,
      project: IGNORE_PROJECTS.has(A.firstPrompt.project) ? null : A.firstPrompt.project,
      source: SOURCE_META[A.firstPrompt.source]?.label || A.firstPrompt.source,
    } : null,
    personality: {
      key: persona.key,
      name: persona.name,
      tagline: persona.tagline,
      desc: persona.desc,
      colors: persona.colors,
      runnerUp: runnerUp.name,
      code,
      legend: code.split('').map(c => ({ letter: c, word: codeLegend[c][0], line: codeLegend[c][1] })),
      traits: topTraits,
    },
  };
}
