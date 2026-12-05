// Optional web export readers: ChatGPT (conversations.json / .zip) and Claude.ai (.zip / folder).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GAP_CAP_MS, categorize, dayKey, newAgg, scorePrompt, scoreReply } from '../common.mjs';

function openExportDir(inputPath) {
  const st = fs.statSync(inputPath);
  if (st.isDirectory()) return { dir: inputPath, cleanup: () => {} };
  if (inputPath.toLowerCase().endsWith('.json')) {
    return { dir: path.dirname(inputPath), singleJson: inputPath, cleanup: () => {} };
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-wrapped-exp-'));
  try {
    if (process.platform === 'win32') {
      execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${inputPath.replace(/'/g, "''")}' -DestinationPath '${tmp.replace(/'/g, "''")}' -Force`], { stdio: 'ignore' });
    } else {
      execFileSync('unzip', ['-q', '-o', inputPath, '-d', tmp], { stdio: 'ignore' });
    }
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new Error(`Failed to unzip ${inputPath}: ${e.message}`);
  }
  return { dir: tmp, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

function findJson(dir, filename) {
  const direct = path.join(dir, filename);
  if (fs.existsSync(direct)) return direct;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      const f = findJson(path.join(dir, e.name), filename);
      if (f) return f;
    }
  }
  return null;
}

// Walk active branch from current_node -> parent -> root so abandoned/regenerated edits aren't double-counted.
function activeChatGPTMessages(conv) {
  const mapping = conv.mapping || {};
  if (conv.current_node && mapping[conv.current_node]) {
    const chain = [];
    const seen = new Set();
    let cur = conv.current_node;
    while (cur && !seen.has(cur) && mapping[cur]) {
      seen.add(cur);
      const node = mapping[cur];
      const m = node.message;
      if (m && (m.author?.role === 'user' || m.author?.role === 'assistant') && !m.metadata?.is_visually_hidden_from_conversation) {
        chain.push(m);
      }
      cur = node.parent;
    }
    return chain.reverse();
  }
  return Object.values(mapping)
    .map(n => n?.message)
    .filter(m => m && (m.author?.role === 'user' || m.author?.role === 'assistant') && !m.metadata?.is_visually_hidden_from_conversation)
    .sort((a, b) => (a.create_time || Infinity) - (b.create_time || Infinity));
}

export function scanChatGPTExport(inputPath, year, log) {
  const SRC = 'chatgpt';
  const wall = new Uint8Array(367 * 1440);
  const A = newAgg();
  A.sources[SRC] = { sessions: 0, prompts: 0, msgs: 0, tokens: 0, minutes: 0 };

  const { dir, singleJson, cleanup } = openExportDir(inputPath);
  try {
    const file = singleJson || findJson(dir, 'conversations.json');
    if (!file) throw new Error('conversations.json not found in ChatGPT export');
    const convs = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(convs)) throw new Error('Invalid conversations.json');

    const YEAR_START = new Date(year, 0, 1).getTime();
    const markMinutes = (from, to) => {
      const a = Math.max(0, Math.floor((from - YEAR_START) / 60000));
      const b = Math.min(wall.length - 1, Math.floor((to - YEAR_START) / 60000));
      for (let i = a; i <= b; i++) wall[i] = 1;
    };
    const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });

    for (const conv of convs) {
      const msgs = activeChatGPTMessages(conv);
      let start = 0, end = 0, last = 0, activeMs = 0, prompts = 0, replies = 0, text = '', textPrompts = 0;
      const days = new Set();

      for (const m of msgs) {
        const ts = Math.round((m.create_time || conv.create_time || 0) * 1000);
        if (!ts) continue;
        const d = new Date(ts);
        if (d.getFullYear() !== year) continue;
        const dk = dayKey(d);
        days.add(dk);
        if (!start || ts < start) start = ts;
        if (ts > end) end = ts;
        if (last && ts > last) {
          const add = Math.min(ts - last, GAP_CAP_MS);
          activeMs += add;
          day(dk).minutes += add / 60000;
          A.sources[SRC].minutes += add / 60000;
          markMinutes(ts - add, ts);
        }
        if (ts > last) last = ts;

        const parts = Array.isArray(m.content?.parts) ? m.content.parts.filter(p => typeof p === 'string').join('\n') : '';
        const t = parts.trim();
        if (!t) continue;
        if (m.author.role === 'user') {
          A.prompts++; prompts++; day(dk).prompts++; A.sources[SRC].prompts++;
          A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
          const words = scorePrompt(A, t);
          if (textPrompts < 3 || (prompts % 8 === 0 && textPrompts < 10)) { text += ' ' + t.slice(0, 1200); textPrompts++; }
          if (!A.firstPrompt || ts < A.firstPrompt.ts) A.firstPrompt = { ts, text: t.replace(/\s+/g, ' ').slice(0, 160), project: 'ChatGPT', source: SRC };
          if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
        } else {
          A.assistantTurns++; replies++; day(dk).msgs++; A.sources[SRC].msgs++;
          scoreReply(A, t);
          const model = m.metadata?.model_slug || 'gpt-4o';
          const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
          mm.msgs++;
        }
      }

      if (prompts > 0) {
        A.sources[SRC].sessions++;
        for (const k of days) day(k).sessions++;
        A.sessions.push({
          source: SRC, project: 'ChatGPT', cwd: null, start, end,
          activeMin: Math.round(activeMs / 60000), prompts, msgs: replies, tokens: 0,
          entry: SRC, cat: categorize(text), weekday: new Date(start).getDay(),
        });
      }
    }
    log(`  [ChatGPT export] ${A.sources[SRC].sessions.toLocaleString()} chats, ${A.prompts.toLocaleString()} prompts`);
  } finally {
    cleanup();
  }
  return { agg: A, minuteMap: wall, files: 1 };
}

function claudeWebText(m) {
  if (typeof m.text === 'string' && m.text.trim()) return m.text.trim();
  if (Array.isArray(m.content)) {
    return m.content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n').trim();
  }
  return '';
}

export function scanClaudeWebExport(inputPath, year, log) {
  const SRC = 'claude-web';
  const wall = new Uint8Array(367 * 1440);
  const A = newAgg();
  A.sources[SRC] = { sessions: 0, prompts: 0, msgs: 0, tokens: 0, minutes: 0 };

  const { dir, singleJson, cleanup } = openExportDir(inputPath);
  try {
    const file = singleJson || findJson(dir, 'conversations.json');
    if (!file) throw new Error('conversations.json not found in Claude.ai export');
    const convs = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(convs)) throw new Error('Invalid conversations.json');

    const YEAR_START = new Date(year, 0, 1).getTime();
    const markMinutes = (from, to) => {
      const a = Math.max(0, Math.floor((from - YEAR_START) / 60000));
      const b = Math.min(wall.length - 1, Math.floor((to - YEAR_START) / 60000));
      for (let i = a; i <= b; i++) wall[i] = 1;
    };
    const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });

    for (const conv of convs) {
      const msgs = (Array.isArray(conv.chat_messages) ? conv.chat_messages : [])
        .map(m => ({ m, ts: Date.parse(m.created_at || conv.created_at) || 0 }))
        .filter(x => x.ts > 0)
        .sort((a, b) => a.ts - b.ts);

      let start = 0, end = 0, last = 0, activeMs = 0, prompts = 0, replies = 0, text = '', textPrompts = 0;
      const days = new Set();

      for (const { m, ts } of msgs) {
        const d = new Date(ts);
        if (d.getFullYear() !== year) continue;
        const dk = dayKey(d);
        days.add(dk);
        if (!start || ts < start) start = ts;
        if (ts > end) end = ts;
        if (last && ts > last) {
          const add = Math.min(ts - last, GAP_CAP_MS);
          activeMs += add;
          day(dk).minutes += add / 60000;
          A.sources[SRC].minutes += add / 60000;
          markMinutes(ts - add, ts);
        }
        if (ts > last) last = ts;

        const t = claudeWebText(m);
        if (!t) continue;
        if (m.sender === 'human') {
          A.prompts++; prompts++; day(dk).prompts++; A.sources[SRC].prompts++;
          A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
          const words = scorePrompt(A, t);
          if (textPrompts < 3 || (prompts % 8 === 0 && textPrompts < 10)) { text += ' ' + t.slice(0, 1200); textPrompts++; }
          if (!A.firstPrompt || ts < A.firstPrompt.ts) A.firstPrompt = { ts, text: t.replace(/\s+/g, ' ').slice(0, 160), project: 'Claude.ai', source: SRC };
          if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts, words };
        } else if (m.sender === 'assistant') {
          A.assistantTurns++; replies++; day(dk).msgs++; A.sources[SRC].msgs++;
          scoreReply(A, t);
          const model = m.model || 'claude-sonnet-4';
          const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
          mm.msgs++;
        }
      }

      if (prompts > 0) {
        A.sources[SRC].sessions++;
        for (const k of days) day(k).sessions++;
        A.sessions.push({
          source: SRC, project: 'Claude.ai', cwd: null, start, end,
          activeMin: Math.round(activeMs / 60000), prompts, msgs: replies, tokens: 0,
          entry: SRC, cat: categorize(text), weekday: new Date(start).getDay(),
        });
      }
    }
    log(`  [Claude.ai export] ${A.sources[SRC].sessions.toLocaleString()} chats, ${A.prompts.toLocaleString()} prompts`);
  } finally {
    cleanup();
  }
  return { agg: A, minuteMap: wall, files: 1 };
}
