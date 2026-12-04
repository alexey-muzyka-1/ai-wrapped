// Worker thread: scans OpenAI Codex CLI session transcripts (.jsonl).
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { GAP_CAP_MS, categorize, dayKey, inc, newAgg, scorePrompt, scoreReply, projectName, detectLangFromPath } from '../common.mjs';

const { files, year } = workerData;
const SRC = 'codex';
const A = newAgg();
A.sources[SRC] = { sessions: 0, prompts: 0, msgs: 0, tokens: 0, minutes: 0 };

const YEAR_START = new Date(year, 0, 1).getTime();
const minuteMap = new Uint8Array(367 * 1440);
const markMinutes = (from, to) => {
  const a = Math.max(0, Math.floor((from - YEAR_START) / 60000));
  const b = Math.min(minuteMap.length - 1, Math.floor((to - YEAR_START) / 60000));
  for (let i = a; i <= b; i++) minuteMap[i] = 1;
};

const fileSet = new Set();
const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });

function normalizeCodexTool(name) {
  if (!name) return 'unknown';
  if (name === 'shell_command' || name === 'exec_command' || name === 'shell' || name === 'exec') return 'Bash';
  if (name === 'apply_patch' || name === 'edit_file') return 'Edit';
  if (name === 'read_file' || name === 'view_file') return 'Read';
  if (name === 'write_file') return 'Write';
  if (name === 'spawn_agent' || name === 'subagent') return 'Agent';
  if (name.startsWith('mcp__')) return 'MCP';
  return name;
}

function processFile(file) {
  let stat;
  try { stat = fs.statSync(file); } catch { return; }
  A.files++; A.bytes += stat.size;

  const S = {
    id: path.basename(file, '.jsonl'), source: SRC, project: 'codex', cwd: null, model: null,
    start: 0, end: 0, activeMs: 0, prompts: 0, msgs: 0, tokens: 0,
    text: '', textPrompts: 0, last: 0, days: new Set(),
    prevTok: { input: 0, cached: 0, output: 0 },
    hasEventUserMsgs: false,
    seenAssistantIds: new Set(),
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
      day(dayKey(d)).minutes += add / 60000;
      A.sources[SRC].minutes += add / 60000;
      markMinutes(ts - add, ts);
    }
    if (ts > S.last) S.last = ts;
    if (kind) S.days.add(dayKey(d));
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
        if (nl > start) handleLine(data.subarray(start, nl), S, touch);
        start = nl + 1;
      }
    }
    if (carry && carry.length) handleLine(carry, S, touch);
  } finally { fs.closeSync(fd); }

  if (!S.start) return;
  const sd = new Date(S.start);
  for (const k of S.days) day(k).sessions++;
  if (S.prompts > 0) A.sources[SRC].sessions++;
  A.sessions.push({
    source: SRC, project: projectName(S.cwd) || S.project, cwd: S.cwd, start: S.start, end: S.end,
    activeMin: Math.round(S.activeMs / 60000), prompts: S.prompts, msgs: S.msgs, tokens: S.tokens,
    entry: SRC, cat: categorize(S.text), weekday: sd.getDay(),
  });
}

function handleLine(line, S, touch) {
  // Fast skip huge function_call_output / reasoning encrypted blobs
  const head = line.subarray(0, 140).toString('latin1');
  if (head.includes('"function_call_output"') || head.includes('"custom_tool_call_output"') || head.includes('"reasoning"')) {
    return;
  }

  let o;
  try { o = JSON.parse(line.toString('utf8')); } catch { return; }
  const ts = Date.parse(o.timestamp);
  const p = o.payload || {};

  if (o.type === 'session_meta') {
    if (p.cwd && !S.cwd) S.cwd = p.cwd;
    if (p.model && !S.model) S.model = p.model;
    return;
  }
  if (o.type === 'turn_context') {
    if (p.cwd) S.cwd = p.cwd;
    if (p.model) S.model = p.model;
    return;
  }
  if (o.type === 'event_msg' && p.type === 'thread_settings_applied') {
    if (p.thread_settings?.model) S.model = p.thread_settings.model;
    return;
  }

  if (!ts) return;

  // Token usage (cumulative per session -> compute positive delta)
  if (o.type === 'event_msg' && p.type === 'token_count' && p.info?.total_token_usage) {
    if (!touch(ts, null)) return;
    const u = p.info.total_token_usage;
    const curIn = u.input_tokens || 0;
    const curCached = u.cached_input_tokens || 0;
    const curOut = u.output_tokens || 0;
    const dIn = Math.max(0, curIn - S.prevTok.input);
    const dCached = Math.max(0, curCached - S.prevTok.cached);
    const dOut = Math.max(0, curOut - S.prevTok.output);
    S.prevTok.input = Math.max(S.prevTok.input, curIn);
    S.prevTok.cached = Math.max(S.prevTok.cached, curCached);
    S.prevTok.output = Math.max(S.prevTok.output, curOut);

    const nonCachedIn = Math.max(0, dIn - dCached);
    const tok = dIn + dOut;
    if (tok > 0) {
      const model = S.model || 'gpt-5-codex';
      const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
      mm.input += nonCachedIn;
      mm.cacheRead += dCached;
      mm.output += dOut;
      S.tokens += tok;
      const dk = dayKey(new Date(ts));
      day(dk).tokens += tok;
      A.sources[SRC].tokens += tok;
    }
    return;
  }

  // Human prompt
  if (o.type === 'event_msg' && p.type === 'user_message' && typeof p.message === 'string') {
    const t = p.message.trim();
    if (!t || t.startsWith('<') || t.startsWith('[bb message from thread:')) return;
    if (!touch(ts, 'prompt')) return;
    S.hasEventUserMsgs = true;
    const d = new Date(ts);
    const dk = dayKey(d);
    A.prompts++; S.prompts++; day(dk).prompts++; A.sources[SRC].prompts++;
    A.hours[d.getHours()]++;
    A.weekdays[d.getDay()]++;
    const words = scorePrompt(A, t);
    if (S.textPrompts < 3) { S.text += ' ' + t.slice(0, 1500); S.textPrompts++; }
    const snippet = t.replace(/\s+/g, ' ').slice(0, 160);
    if (!A.firstPrompt || ts < A.firstPrompt.ts) A.firstPrompt = { ts, text: snippet, project: projectName(S.cwd), source: SRC };
    if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
    return;
  }

  // Assistant text reply
  if (o.type === 'response_item' && p.type === 'message' && p.role === 'assistant') {
    const id = p.id || `${ts}`;
    if (S.seenAssistantIds.has(id)) return;
    S.seenAssistantIds.add(id);
    if (!touch(ts, 'msg')) return;
    const dk = dayKey(new Date(ts));
    const model = S.model || 'gpt-5-codex';
    const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
    mm.msgs++;
    A.assistantTurns++; S.msgs++; day(dk).msgs++; A.sources[SRC].msgs++;
    for (const c of Array.isArray(p.content) ? p.content : []) {
      if (typeof c?.text === 'string') scoreReply(A, c.text);
    }
    return;
  }

  // Tool calls
  if (o.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
    if (!touch(ts, null)) return;
    const rawName = p.name || 'unknown';
    const norm = normalizeCodexTool(rawName);
    if (rawName.startsWith('mcp__')) inc(A.mcp, rawName.split('__')[1] || 'mcp');
    inc(A.tools, norm);
    if (norm === 'Agent') A.subagentsSpawned++;
    if (norm === 'Bash' && typeof p.arguments === 'string') {
      if (/\bgit\b[^\n]*\bcommit\b/.test(p.arguments)) A.gitCommits++;
      if (/\bgit\b[^\n]*\bpush\b/.test(p.arguments)) A.gitPushes++;
    }
    if (rawName === 'apply_patch' && typeof p.input === 'string') {
      const added = p.input.split('\n').filter(l => l.startsWith('+') && !l.startsWith('+++')).length;
      A.linesWritten += added;
      const m = p.input.match(/\*\*\* (?:Update|Add) File:\s*(.+)/);
      if (m) {
        const lang = detectLangFromPath(m[1].trim());
        if (lang) inc(A.langs, lang, 3);
        if (fileSet.size < 200000) fileSet.add(m[1].trim());
      }
    }
    return;
  }
}

for (const f of files) {
  try { processFile(f); } catch {}
}
A.filesTouched = fileSet.size;
parentPort.postMessage({ done: A, minuteMap });
