// Aggregates merged multi-source stats into the final Wrapped JSON payload.
import { categoryLabel, dayKey, modelPrice, prettyModel } from './common.mjs';

const SOURCE_META = {
  'claude-code': { label: 'Claude Code', color: '#E2653A' },
  'codex':       { label: 'Codex',       color: '#10A37F' },
  'gemini':      { label: 'Gemini',      color: '#4E86F5' },
  'cursor':      { label: 'Cursor',      color: '#6C4BFF' },
  'chatgpt':     { label: 'ChatGPT',     color: '#0EAD69' },
  'claude-web':  { label: 'Claude.ai',   color: '#F4A261' },
};

function phi(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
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

  // ---------- days, streaks, wall-clock vs parallel agent hours ----------
  const activeDayKeys = Object.keys(A.days || {}).filter(k => A.days[k].prompts || A.days[k].msgs).sort();
  let longest = 0, run = 0, prev = null, longestEnd = null;
  for (const k of activeDayKeys) {
    const d = new Date(k + 'T12:00:00');
    run = prev && Math.round((d - prev) / 864e5) === 1 ? run + 1 : 1;
    if (run > longest) { longest = run; longestEnd = k; }
    prev = d;
  }

  const sessionsMain = (A.sessions || []).filter(s => s.prompts > 0);
  const activeMinutes = sessionsMain.reduce((a, s) => a + s.activeMin, 0); // parallel agent time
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

  const tokenDays = activeDayKeys.filter(k => A.days[k].tokens > 0).length || 1;
  const biggest = activeDayKeys.reduce((b, k) => (!b || A.days[k].prompts > A.days[b].prompts ? k : b), null);
  const longestSession = sessionsMain.reduce((b, s) => (!b || s.activeMin > b.activeMin ? s : b), null);
  const sortedLens = sessionsMain.map(s => s.activeMin).sort((a, b) => a - b);
  const medianSession = sortedLens.length ? sortedLens[Math.floor(sortedLens.length / 2)] : 0;

  // ---------- projects, use cases, tools, langs ----------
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
  const caseTotal = sessionsMain.reduce((a, s) => a + s.prompts, 0) || 1;
  const useCases = Object.values(caseMap)
    .sort((a, b) => b.prompts - a.prompts)
    .map(c => ({ ...c, share: c.prompts / caseTotal }));

  const top = (o, n = 10) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, count]) => ({ name: k, count }));
  const toolTotal = Object.values(A.tools || {}).reduce((a, b) => a + b, 0);
  const langTotal = Object.values(A.langs || {}).reduce((a, b) => a + b, 0) || 1;
  const langs = top(A.langs, 8).map(l => ({ ...l, share: l.count / langTotal }));

  // ---------- percentile ----------
  const perDay = usd / tokenDays;
  const topRaw = perDay > 0 ? (1 - phi((Math.log(perDay) - Math.log(8.33)) / 1.0)) * 100 : 100;
  const BUCKETS = [0.01, 0.1, 0.5, 1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50];
  const topPct = BUCKETS.find(b => topRaw <= b) ?? null;

  // ---------- personality ----------
  const T = A.tools || {};
  const builds = (T.Edit || 0) + (T.Write || 0) + (T.MultiEdit || 0) + (T.NotebookEdit || 0);
  const reads = (T.Read || 0) + (T.Grep || 0) + (T.Glob || 0) + (T.WebFetch || 0) + (T.WebSearch || 0) + (T.LS || 0);
  const hoursTotal = (A.hours || []).reduce((a, b) => a + b, 0) || 1;
  const share = (from, to) => { let n = 0; for (let h = from; h !== to; h = (h + 1) % 24) n += (A.hours[h] || 0); return n / hoursTotal; };
  const sessionsN = Math.max(1, sessionsMain.length);
  const activeDaysN = Math.max(1, activeDayKeys.length);
  const clamp = x => Math.max(0, Math.min(1, x));
  const caseShare = key => (caseMap[key]?.prompts || 0) / caseTotal;

  const traits = {
    build: builds / Math.max(1, builds + reads),
    night: share(21, 4),
    early: share(5, 10),
    delegate: clamp((A.subagentsSpawned || 0) / sessionsN / 3),
    marathon: clamp(medianSession / 90),
    polite: clamp(((A.please || 0) + (A.thanks || 0)) / Math.max(1, A.prompts) / 0.25),
    toolsmith: clamp((((T.Skill || 0) + (T.MCP || 0)) / Math.max(1, toolTotal)) / 0.08 + (A.slashPrompts || 0) / Math.max(1, A.prompts) * 2),
    shipper: clamp((A.gitCommits || 0) / activeDaysN / 3),
    research: reads / Math.max(1, builds + reads),
    variety: clamp(projects.length / 25),
    speed: clamp(sessionsN / activeDaysN / 8),
    polyglot: clamp(sources.length / 4),
  };

  const ru = lang === 'ru';
  const ARCHETYPES = [
    { key: 'conductor', name: ru ? 'Дирижёр агентов' : 'The Conductor', score: traits.delegate * 0.9 + traits.polyglot * 0.45, colors: ['#00C2A8', '#B4FF39'],
      tagline: ru ? 'Зачем делать руками, если можно запустить оркестр?' : 'Why do it alone when you can conduct an orchestra?',
      desc: ru ? 'Ты запускал параллельных агентов и перепрыгивал между нейронками как тимлид с бесконечным штатом. Для тебя ИИ — не чат, а команда.' : 'You ran parallel subagents across multiple AI ecosystems like a lead with an infinite hiring budget.' },
    { key: 'architect', name: ru ? 'Архитектор' : 'The Architect', score: traits.build * 0.6 + traits.marathon * 0.4, colors: ['#FF6B35', '#FFD23F'],
      tagline: ru ? 'Пришёл строить — и построил целые системы.' : 'You came to build, and you built a lot.',
      desc: ru ? 'Большая часть твоего времени с ИИ ушла на созидание: новые файлы, крупные правки, целые продукты. Ты думаешь чертежами, а агенты кладут кирпичи.' : 'Most of your AI time went into making things: new files, big edits, whole systems.' },
    { key: 'owl', name: ru ? 'Ночная сова' : 'The Night Owl', score: traits.night * 1.6, colors: ['#5B2EFF', '#00E5FF'],
      tagline: ru ? 'Лучшие идеи приходят после заката.' : 'Your best ideas show up after dark.',
      desc: ru ? 'Огромная доля твоих промптов улетела после 21:00. Пока остальные спали, ты и твои агенты катили релизы.' : 'A big share of your prompts landed after 9 PM.' },
    { key: 'lark', name: ru ? 'Жаворонок' : 'The Early Bird', score: traits.early * 1.4, colors: ['#FFB703', '#FF5D8F'],
      tagline: ru ? 'Сначала кофе, потом промпт.' : 'Coffee, then prompts.',
      desc: ru ? 'Твой пик продуктивности — пока остальные только открывают ноутбуки.' : 'You get your best work done before most people open their laptops.' },
    { key: 'shipper', name: ru ? 'Шиппер' : 'The Shipper', score: traits.shipper, colors: ['#FF3D71', '#FFC93C'],
      tagline: ru ? 'Не закоммитил — значит не было.' : 'If it is not committed, it did not happen.',
      desc: ru ? 'Твои сессии заканчиваются коммитами и деплоем. ИИ для тебя — напарник, который доводит дело до прода.' : 'Your sessions end in commits and shipped code.' },
    { key: 'toolsmith', name: ru ? 'Инженер харнеса' : 'The Toolsmith', score: traits.toolsmith * 0.95, colors: ['#7B2FF7', '#F72585'],
      tagline: ru ? 'Ты строишь инструменты, которые строят всё остальное.' : 'You built the tools that build the things.',
      desc: ru ? 'Скиллы, слеш-команды и MCP-коннекторы держат весь твой процесс. Ты собрал из нейронок собственную машину.' : 'Skills, slash commands, and MCP connectors run your workflow.' },
    { key: 'marathoner', name: ru ? 'Марафонец' : 'The Marathoner', score: traits.marathon * 0.85, colors: ['#0EAD69', '#3BCEAC'],
      tagline: ru ? 'Ты не открываешь сессию — ты в неё переезжаешь.' : 'You do not start a session. You move in.',
      desc: ru ? 'Твои сессии длинные и глубокие. Если взялся за задачу, не отпускаешь до результата.' : 'Your sessions run long and deep.' },
    { key: 'speedrunner', name: ru ? 'Спидраннер' : 'The Speedrunner', score: (1 - traits.marathon) * 0.45 + traits.speed * 0.45, colors: ['#FF006E', '#3A86FF'],
      tagline: ru ? 'Зашёл, решил, погнал дальше.' : 'In, done, next.',
      desc: ru ? 'Десятки коротких, точных сессий в день. Ты точно знаешь, что хочешь, ставишь задачу и идёшь дальше.' : 'Lots of short, sharp sessions.' },
    { key: 'wordsmith', name: ru ? 'Сценарист' : 'The Wordsmith', score: caseShare('content') * 1.8, colors: ['#E63946', '#F1FAEE'],
      tagline: ru ? 'У твоей клавиатуры есть голос.' : 'Your keyboard has a voice.',
      desc: ru ? 'Сценарии, посты, рассылки и разборы. ИИ был твоим соавтором и редактором.' : 'Scripts, posts, emails, and outlines.' },
    { key: 'detective', name: ru ? 'Детектив' : 'The Detective', score: caseShare('bugs') * 1.8 + traits.research * 0.15, colors: ['#2EC4B6', '#CBF3F0'],
      tagline: ru ? 'Ни один баг от тебя не уйдёт.' : 'No bug survives you.',
      desc: ru ? 'Стектрейсы тебя не пугают — они показывают, куда копать.' : 'Error messages do not scare you.' },
  ];

  const persona = ARCHETYPES.reduce((b, a) => (a.score > b.score ? a : b));
  const runnerUp = ARCHETYPES.filter(a => a !== persona).reduce((b, a) => (a.score > b.score ? a : b));
  const meanHour = (A.hours || []).reduce((a, n, h) => a + n * h, 0) / hoursTotal;
  const code = [
    traits.build >= 0.3 ? 'B' : 'R',
    (A.subagentsSpawned || 0) / sessionsN >= 0.4 ? 'D' : 'S',
    traits.night > traits.early || meanHour >= 15 ? 'O' : 'L',
    medianSession >= 20 ? 'M' : 'Q',
  ].join('');

  const codeLegend = ru ? {
    B: ['Строитель', 'Больше пишешь, чем читаешь.'],
    R: ['Исследователь', 'Сначала разбираешься, потом правишь.'],
    D: ['Делегатор', 'Раздаёшь задачи субагентам.'],
    S: ['Соло', 'Работаешь с ИИ один на один.'],
    O: ['Сова', 'Пик активности — вечером и ночью.'],
    L: ['Жаворонок', 'Пик активности — утром.'],
    M: ['Марафон', 'Длинные глубокие сессии.'],
    Q: ['Спринт', 'Короткие чёткие заходы.'],
  } : {
    B: ['Builder', 'You write more than you read.'],
    R: ['Reader', 'You explore before touching anything.'],
    D: ['Delegator', 'You hand work to subagents.'],
    S: ['Solo', 'You and AI, one on one.'],
    O: ['Owl', 'You peak late.'],
    L: ['Lark', 'You peak early.'],
    M: ['Marathon', 'Long, deep sessions.'],
    Q: ['Quick', 'Short, sharp sessions.'],
  };

  const heat = {};
  for (const k of activeDayKeys) heat[k] = A.days[k].prompts || Math.max(1, Math.round((A.days[k].msgs || 0) / 4));
  const peakHour = A.hours.indexOf(Math.max(...A.hours));
  const fmtHour = h => ru ? `${String(h).padStart(2, '0')}:00` : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
  const clockLabel = ru
    ? (peakHour >= 21 || peakHour < 4 ? 'Ночной сова' : peakHour < 10 ? 'Ранний пташка' : peakHour < 13 ? 'Утренний билдер' : peakHour < 18 ? 'Дневной гриндер' : 'Вечерний шиппер')
    : (peakHour >= 21 || peakHour < 4 ? 'Night Owl' : peakHour < 10 ? 'Early Bird' : peakHour < 13 ? 'Morning Builder' : peakHour < 18 ? 'Afternoon Grinder' : 'Evening Shipper');

  const firstDay = activeDayKeys[0] || null;
  const yearStart = `${year}-01-01`;
  const coverageGap = firstDay ? Math.round((new Date(firstDay) - new Date(yearStart)) / 864e5) : 0;

  return {
    version: 1,
    year,
    lang,
    name,
    generatedAt: new Date().toISOString(),
    coverage: {
      firstDay,
      lastDay: activeDayKeys.at(-1) || null,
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
      activeDays: activeDayKeys.length,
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
    skills: top(A.skills, 5),
    slash: top(A.slash, 5),
    tools: top(A.tools, 8),
    mcp: top(Object.fromEntries(Object.entries(A.mcp || {}).filter(([k]) => !/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(k))), 5),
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
      project: longestSession.project,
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
      project: A.firstPrompt.project,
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
      traits: ru ? [
        { label: 'Строитель', value: traits.build },
        { label: 'Сова', value: traits.night },
        { label: 'Делегатор', value: traits.delegate },
        { label: 'Марафонец', value: traits.marathon },
      ] : [
        { label: 'Builder', value: traits.build },
        { label: 'Night owl', value: traits.night },
        { label: 'Delegator', value: traits.delegate },
        { label: 'Marathoner', value: traits.marathon },
      ],
    },
  };
}
