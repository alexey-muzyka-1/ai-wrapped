// Antigravity / Gemini CLI source scanner (~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GAP_CAP_MS, categorize, classifyMcpServer, dayKey, inc, newAgg, scorePrompt, scoreReply, detectLangFromPath, isHarnessPath } from '../common.mjs';

const SRC = 'gemini';

function extractUserRequest(content) {
  if (!content || typeof content !== 'string') return '';
  let s = content;
  s = s.replace(/<system_instructions>[\s\S]*?<\/system_instructions>/gi, '');
  s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '');
  s = s.replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '');
  s = s.replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, '');
  const m = s.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (m) s = m[1];
  return s.trim();
}

function normalizeGeminiTool(name) {
  if (!name) return 'unknown';
  if (name === 'run_command') return 'Bash';
  if (name === 'edit_file' || name === 'replace_file_content' || name === 'multi_replace_file_content') return 'Edit';
  if (name === 'write_file' || name === 'write_to_file') return 'Write';
  if (name === 'read_file' || name === 'view_file') return 'Read';
  if (name === 'grep_search') return 'Grep';
  if (name === 'find_by_name') return 'Glob';
  if (name === 'invoke_subagent') return 'Agent';
  if (name === 'search_web') return 'WebSearch';
  if (name === 'call_mcp_tool' || name.startsWith('mcp_')) return 'MCP';
  return name;
}

export async function scanGemini({ year, geminiDir, log }) {
  const base = geminiDir || path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain');
  const wall = new Uint8Array(367 * 1440);
  const A = newAgg();
  A.sources[SRC] = { sessions: 0, prompts: 0, msgs: 0, tokens: 0, minutes: 0 };

  if (!fs.existsSync(base)) return { agg: A, minuteMap: wall, files: 0 };

  const files = [];
  for (const d of fs.readdirSync(base, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const tp = path.join(base, d.name, '.system_generated', 'logs', 'transcript.jsonl');
    if (fs.existsSync(tp)) {
      try {
        const st = fs.statSync(tp);
        if (new Date(st.mtimeMs).getFullYear() >= year) files.push({ p: tp, size: st.size, id: d.name });
      } catch {}
    }
  }
  if (!files.length) return { agg: A, minuteMap: wall, files: 0 };

  const t0 = Date.now();
  const totalBytes = files.reduce((a, f) => a + f.size, 0);
  log(`  [Gemini/Antigravity] ${files.length} transcripts (${(totalBytes / 1e6).toFixed(1)} MB)...`);

  const YEAR_START = new Date(year, 0, 1).getTime();
  const markMinutes = (from, to) => {
    const a = Math.max(0, Math.floor((from - YEAR_START) / 60000));
    const b = Math.min(wall.length - 1, Math.floor((to - YEAR_START) / 60000));
    for (let i = a; i <= b; i++) wall[i] = 1;
  };
  const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });
  const fileSet = new Set();

  for (const f of files) {
    A.files++; A.bytes += f.size;
    const S = {
      id: f.id, source: SRC, project: 'antigravity', cwd: null, start: 0, end: 0, activeMs: 0,
      prompts: 0, msgs: 0, tokens: 0, text: '', textPrompts: 0, last: 0, days: new Set(),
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
        day(dayKey(d)).minutes += add / 60000;
        A.sources[SRC].minutes += add / 60000;
        markMinutes(ts - add, ts);
      }
      if (ts > S.last) S.last = ts;
      if (kind) S.days.add(dayKey(d));
      return true;
    };

    let raw;
    try { raw = fs.readFileSync(f.p, 'utf8'); } catch { continue; }
    for (const line of raw.split('\n')) {
      if (!line) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      const ts = Date.parse(o.created_at);
      if (!ts) continue;

      if (o.source === 'USER_EXPLICIT' && o.type === 'USER_INPUT') {
        const prompt = extractUserRequest(o.content);
        if (!prompt || prompt.startsWith('[bb message from thread:')) continue;
        if (!touch(ts, 'prompt')) continue;
        const d = new Date(ts);
        const dk = dayKey(d);
        A.prompts++; S.prompts++; day(dk).prompts++; A.sources[SRC].prompts++;
        A.hours[d.getHours()]++;
        A.weekdays[d.getDay()]++;
        const words = scorePrompt(A, prompt);
        if (S.textPrompts < 3 || (S.prompts % 8 === 0 && S.textPrompts < 10)) {
          S.text += ' ' + prompt.slice(0, 1200);
          S.textPrompts++;
        }
        const snippet = prompt.replace(/\s+/g, ' ').slice(0, 160);
        if (!snippet.startsWith('/') && (!A.firstPrompt || ts < A.firstPrompt.ts)) A.firstPrompt = { ts, text: snippet, project: S.project, source: SRC };
        if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
      } else if (o.source === 'MODEL' && o.type === 'PLANNER_RESPONSE') {
        if (!touch(ts, 'msg')) continue;
        const dk = dayKey(new Date(ts));
        const model = o.model || 'gemini-3-pro';
        const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
        mm.msgs++;
        const inTok = o.input_tokens || 0;
        const crTok = o.cache_read_tokens || 0;
        const outTok = o.output_tokens || 0;
        const nonCachedIn = Math.max(0, inTok - crTok);
        mm.input += nonCachedIn;
        mm.cacheRead += crTok;
        mm.output += outTok;
        const tok = nonCachedIn + crTok + outTok;
        S.tokens += tok;
        day(dk).tokens += tok;
        A.sources[SRC].tokens += tok;
        A.assistantTurns++; S.msgs++; day(dk).msgs++; A.sources[SRC].msgs++;
        if (typeof o.content === 'string') scoreReply(A, o.content);
        for (const tc of Array.isArray(o.tool_calls) ? o.tool_calls : []) {
          const rawTool = tc.name || '';
          const norm = normalizeGeminiTool(rawTool);
          const args = tc.args || {};
          if (norm === 'MCP') {
            const rawSrv = args.ServerName || (rawTool.startsWith('mcp_') ? rawTool.slice(4).split('_')[0] : 'mcp');
            const server = String(rawSrv).replace(/^"+|"+$/g, '').trim() || 'mcp';
            inc(A.mcp, server);
            const dom = classifyMcpServer(server);
            if (dom === 'media_design') S.signals.mediaMcp++;
            else if (dom === 'content_social') S.signals.socialMcp++;
            else if (dom === 'research') S.signals.researchMcp++;
          }
          inc(A.tools, norm);
          if (norm === 'Agent') A.subagentsSpawned++;
          if (norm === 'WebSearch') A.webSearches++;
          if (norm === 'Bash' && typeof args.CommandLine === 'string') {
            if (/\bgit\b[^\n]*\bcommit\b/.test(args.CommandLine)) A.gitCommits++;
            if (/\bgit\b[^\n]*\bpush\b/.test(args.CommandLine)) A.gitPushes++;
          }
          const fp = args.Path || args.TargetFile;
          if (typeof fp === 'string') {
            const lang = detectLangFromPath(fp);
            if (lang) {
              inc(A.langs, lang, norm === 'Read' ? 1 : 3);
              if (lang === 'CSS' || lang === 'SVG') S.signals.designFiles++;
            }
            if (norm !== 'Read') {
              if (isHarnessPath(fp)) A.harnessFileEdits++;
              if (fileSet.size < 200000) fileSet.add(fp);
            }
          }
          const written = args.Content || args.CodeContent;
          if (norm === 'Write' && typeof written === 'string') A.linesWritten += written.split('\n').length;
        }
      }
    }

    if (!S.start) continue;
    const sd = new Date(S.start);
    for (const k of S.days) day(k).sessions++;
    if (S.prompts > 0) A.sources[SRC].sessions++;
    A.sessions.push({
      source: SRC, project: S.project, cwd: S.cwd, start: S.start, end: S.end,
      activeMin: Math.round(S.activeMs / 60000), prompts: S.prompts, msgs: S.msgs, tokens: S.tokens,
      entry: SRC, cat: categorize(S.text, S.signals), weekday: sd.getDay(),
    });
  }

  A.filesTouched = fileSet.size;
  log(`  [Gemini/Antigravity] done in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${A.prompts.toLocaleString()} prompts`);
  return { agg: A, minuteMap: wall, files: files.length };
}
