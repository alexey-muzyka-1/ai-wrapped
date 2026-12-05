// Worker thread: scans Claude Code session transcripts (.jsonl).
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { GAP_CAP_MS, categorize, classifyMcpServer, dayKey, inc, newAgg, scorePrompt, scoreReply, projectName, detectLangFromPath, isHarnessPath } from '../common.mjs';

const { files, year } = workerData;

const BUILTIN_SLASH = new Set([
  '/clear', '/compact', '/model', '/config', '/help', '/resume', '/login', '/logout', '/cost', '/status',
  '/exit', '/quit', '/memory', '/permissions', '/doctor', '/init', '/mcp', '/hooks', '/agents', '/context', '/usage', '/rewind',
  '/effort', '/fast', '/vim', '/theme', '/terminal-setup', '/ide', '/add-dir', '/export', '/bug', '/feedback', '/release-notes',
  '/statusline', '/upgrade', '/plugin', '/plugins', '/output-style', '/todos', '/tasks', '/bashes', '/privacy-settings', '/rename',
  '/stats', '/insights', '/goal', '/loop', '/sandbox', '/btw', '/copy', '/skills', '/remote-control', '/install-github-app',
]);

const SRC = 'claude-code';
const A = newAgg();
A.sources[SRC] = { sessions: 0, prompts: 0, msgs: 0, tokens: 0, minutes: 0 };

const YEAR_START = new Date(year, 0, 1).getTime();
const minuteMap = new Uint8Array(367 * 1440);
const markMinutes = (from, to) => {
  const a = Math.max(0, Math.floor((from - YEAR_START) / 60000));
  const b = Math.min(minuteMap.length - 1, Math.floor((to - YEAR_START) / 60000));
  for (let i = a; i <= b; i++) minuteMap[i] = 1;
};

const msgUsageById = new Map();
const seenToolIds = new Set();
const seenTextBlocks = new Set();
const seenPrompts = new Set();
const fileSet = new Set();
const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });

function humanText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts = [];
  for (const b of content) {
    if (!b) continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
  }
  if (!parts.length) return null;
  const human = parts.filter(t => !t.trimStart().startsWith('<system-reminder>'));
  return human.length ? human.join('\n') : null;
}

const PREFIX = Buffer.from('{"type":"');

function processFile(file) {
  const isSub = /[\\/]subagents[\\/]/.test(file);
  const sessionId = path.basename(file, '.jsonl');
  const project = file.split(/[\\/]projects[\\/]/)[1]?.split(/[\\/]/)[0] || 'unknown';
  let stat;
  try { stat = fs.statSync(file); } catch { return; }
  A.files++; A.bytes += stat.size;
  if (isSub) A.subagentFiles++;

  const S = {
    id: sessionId, source: SRC, project, cwd: null, start: 0, end: 0, activeMs: 0,
    prompts: 0, msgs: 0, tokens: 0, entry: null, text: '', textPrompts: 0, last: 0, days: new Set(),
    signals: { mediaMcp: 0, socialMcp: 0, designFiles: 0, researchMcp: 0 },
  };

  const touch = (ts, kind) => {
    if (!ts) return false;
    const d = new Date(ts);
    if (d.getFullYear() !== year) return false;
    if (!S.start || ts < S.start) S.start = ts;
    if (ts > S.end) S.end = ts;
    if (S.last && ts > S.last) {
      const add = Math.min(ts - S.last, GAP_CAP_MS);
      S.activeMs += add;
      if (!isSub) {
        day(dayKey(d)).minutes += add / 60000;
        A.sources[SRC].minutes += add / 60000;
        markMinutes(ts - add, ts);
      }
    }
    if (ts > S.last) S.last = ts;
    if (!isSub && kind) S.days.add(dayKey(d));
    return true;
  };

  const fd = fs.openSync(file, 'r');
  const CHUNK = 1 << 22;
  const buf = Buffer.allocUnsafe(CHUNK);
  let carry = null, pos = 0;
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, pos);
      if (n <= 0) break;
      pos += n;
      let data = buf.subarray(0, n);
      if (carry) { data = Buffer.concat([carry, data]); carry = null; }
      let start = 0;
      for (;;) {
        const nl = data.indexOf(10, start);
        if (nl === -1) { carry = Buffer.from(data.subarray(start)); break; }
        if (nl > start) handleLine(data.subarray(start, nl), S, isSub, touch);
        start = nl + 1;
      }
    }
    if (carry && carry.length) handleLine(carry, S, isSub, touch);
  } finally { fs.closeSync(fd); }

  if (isSub || !S.start) return;
  const sd = new Date(S.start);
  for (const k of S.days) day(k).sessions++;
  if (S.prompts > 0) A.sources[SRC].sessions++;
  A.sessions.push({
    source: SRC, project: projectName(S.cwd) || S.project, cwd: S.cwd, start: S.start, end: S.end,
    activeMin: Math.round(S.activeMs / 60000), prompts: S.prompts, msgs: S.msgs, tokens: S.tokens,
    entry: S.entry || SRC, cat: categorize(S.text, S.signals), weekday: sd.getDay(),
  });
}

function handleLine(line, S, isSub, touch) {
  if (line.length > 12 && line.compare(PREFIX, 0, PREFIX.length, 0, PREFIX.length) === 0) {
    const head = line.subarray(9, 24).toString('latin1');
    if (!head.startsWith('user"') && !head.startsWith('assistant"')) return;
  }
  const s = line.toString('utf8');
  // Fast skip huge pure tool_result payloads (only when content array starts with tool_result and has no text blocks)
  if (s.length > 8192 && s.includes('"type":"tool_result"') && !s.includes('"type":"text"') && !s.includes('"type":"assistant"')) {
    const m = s.match(/"timestamp":"([^"]+)"/);
    if (m) touch(Date.parse(m[1]), null);
    if (s.includes('[Request interrupted by user')) A.interrupts++;
    return;
  }
  let o;
  try { o = JSON.parse(s); } catch { return; }
  if (o.type !== 'user' && o.type !== 'assistant') return;
  const ts = Date.parse(o.timestamp);
  if (!ts) return;
  if (!S.cwd && o.cwd) S.cwd = o.cwd;
  if (!S.entry && o.entrypoint) S.entry = o.entrypoint;

  const d = new Date(ts);
  const dk = dayKey(d);
  if (o.version && !isSub) A.versions[o.version] = 1;

  if (o.type === 'assistant') {
    if (!touch(ts, 'msg')) return;
    const m = o.message || {};
    const model = m.model;
    if (!model || model === '<synthetic>') return;
    const id = m.id || o.uuid;
    const u = m.usage || {};
    const prev = msgUsageById.get(id);
    const first = !prev;
    const curIn = u.input_tokens || 0;
    const curOut = u.output_tokens || 0;
    const curCR = u.cache_read_input_tokens || 0;
    const curCW = u.cache_creation_input_tokens || 0;

    if (first) {
      msgUsageById.set(id, { input: curIn, output: curOut, cr: curCR, cw: curCW });
      const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      mm.msgs++;
      mm.input += curIn; mm.output += curOut; mm.cacheRead += curCR; mm.cacheWrite += curCW;
      const tok = curIn + curOut + curCR + curCW;
      S.tokens += tok; day(dk).tokens += tok; A.sources[SRC].tokens += tok;
      A.webSearches += u.server_tool_use?.web_search_requests || 0;
      if (!isSub) { A.assistantTurns++; S.msgs++; day(dk).msgs++; A.sources[SRC].msgs++; }
    } else {
      // Streaming chunks of the same message share m.id: capture max delta so final output_tokens aren't lost
      const dIn = Math.max(0, curIn - prev.input);
      const dOut = Math.max(0, curOut - prev.output);
      const dCR = Math.max(0, curCR - prev.cr);
      const dCW = Math.max(0, curCW - prev.cw);
      if (dIn || dOut || dCR || dCW) {
        prev.input += dIn; prev.output += dOut; prev.cr += dCR; prev.cw += dCW;
        const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
        mm.input += dIn; mm.output += dOut; mm.cacheRead += dCR; mm.cacheWrite += dCW;
        const tok = dIn + dOut + dCR + dCW;
        S.tokens += tok; day(dk).tokens += tok; A.sources[SRC].tokens += tok;
      }
    }

    for (const [bIdx, b] of (Array.isArray(m.content) ? m.content : []).entries()) {
      if (b.type === 'text' && typeof b.text === 'string') {
        const tk = `${id}:${bIdx}:${b.text.length}`;
        if (seenTextBlocks.has(tk)) continue;
        seenTextBlocks.add(tk);
        scoreReply(A, b.text);
      } else if (b.type === 'tool_use') {
        if (b.id && seenToolIds.has(b.id)) continue;
        if (b.id) seenToolIds.add(b.id);
        const name = b.name || 'unknown';
        const inp = b.input || {};
        if (name.startsWith('mcp__')) {
          const server = name.split('__')[1] || 'mcp';
          inc(A.mcp, server);
          inc(A.tools, 'MCP');
          const dom = classifyMcpServer(server);
          if (dom === 'media_design') S.signals.mediaMcp++;
          else if (dom === 'content_social') S.signals.socialMcp++;
          else if (dom === 'research') S.signals.researchMcp++;
        } else inc(A.tools, name);
        if (name === 'Skill' && inp.skill) inc(A.skills, String(inp.skill).replace(/^\//, ''));
        if ((name === 'Task' || name === 'Agent') && !isSub) { A.subagentsSpawned++; inc(A.agentTypes, inp.subagent_type || 'general-purpose'); }
        if (name === 'WebFetch') A.webFetches++;
        if (name === 'WebSearch') A.webSearches++;
        if (name === 'TodoWrite') A.todoUpdates++;
        if (name === 'Bash' && typeof inp.command === 'string') {
          if (/\bgit\b[^\n]*\bcommit\b/.test(inp.command)) A.gitCommits++;
          if (/\bgit\b[^\n]*\bpush\b/.test(inp.command)) A.gitPushes++;
        }
        const fp = inp.file_path || inp.notebook_path || inp.path;
        if (typeof fp === 'string' && /^(Edit|Write|MultiEdit|NotebookEdit|Read)$/.test(name)) {
          const lang = detectLangFromPath(fp);
          if (lang) {
            inc(A.langs, lang, name === 'Read' ? 1 : 3);
            if (lang === 'CSS' || lang === 'SVG') S.signals.designFiles++;
          }
          if (name !== 'Read') {
            if (isHarnessPath(fp)) A.harnessFileEdits++;
            if (fileSet.size < 200000) fileSet.add(fp);
          }
        }
        if (name === 'Write' && typeof inp.content === 'string') A.linesWritten += inp.content.split('\n').length;
        if (name === 'Edit' && typeof inp.new_string === 'string') A.linesWritten += inp.new_string.split('\n').length;
      }
    }
    return;
  }

  // user
  if (isSub || o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) return;
  const text = humanText(o.message?.content);
  if (text == null) { touch(ts, null); return; }
  const t = text.trim();
  if (!t) return;
  if (t.startsWith('[Request interrupted by user')) { A.interrupts++; return; }
  if (t.startsWith('<local-command') || t.startsWith('Caveat:') || t.startsWith('<task-notification') ||
      t.startsWith('<bash-') || t.startsWith('<user-memory') || t.startsWith('This session is being continued') ||
      t.startsWith('[bb message from thread:')) return;

  if (!touch(ts, 'prompt')) return;

  const pid = o.promptId || o.uuid;
  if (pid && seenPrompts.has(pid + ':' + t.length)) return;
  if (pid) seenPrompts.add(pid + ':' + t.length);

  let prompt = t;
  const cmd = t.match(/<command-name>\s*(\/?[^<\s]+)\s*<\/command-name>/);
  if (cmd) {
    const name = cmd[1].startsWith('/') ? cmd[1] : '/' + cmd[1];
    A.slashPrompts++;
    if (!BUILTIN_SLASH.has(name)) {
      A.customSlashPrompts++;
      inc(A.slash, name.slice(1));
    }
    const args = t.match(/<command-args>([\s\S]*?)<\/command-args>/);
    prompt = args ? args[1].trim() : '';
    if (!prompt) prompt = name;
  } else if (t.startsWith('<')) return;

  A.prompts++; S.prompts++; day(dk).prompts++; A.sources[SRC].prompts++;
  A.hours[d.getHours()]++;
  A.weekdays[d.getDay()]++;
  if (o.entrypoint) inc(A.entrypoints, o.entrypoint);
  const words = scorePrompt(A, prompt);

  // Sample across the whole session (first 3 prompts + every 8th prompt up to 10 samples)
  if (S.textPrompts < 3 || (S.prompts % 8 === 0 && S.textPrompts < 10)) {
    S.text += ' ' + prompt.slice(0, 1200);
    S.textPrompts++;
  }
  const snippet = prompt.replace(/\s+/g, ' ').slice(0, 160);
  if (!snippet.startsWith('/') && (!A.firstPrompt || ts < A.firstPrompt.ts)) A.firstPrompt = { ts, text: snippet, project: projectName(S.cwd), source: SRC };
  if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
}

for (const f of files) {
  try { processFile(f); } catch {}
}
A.filesTouched = fileSet.size;
parentPort.postMessage({ done: A, minuteMap });
