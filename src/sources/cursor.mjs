// Cursor IDE source scanner (reads state.vscdb read-only via built-in node:sqlite).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GAP_CAP_MS, categorize, dayKey, inc, newAgg, scorePrompt, scoreReply } from '../common.mjs';

const SRC = 'cursor';

function defaultCursorDb() {
  const h = os.homedir();
  if (process.platform === 'darwin') return path.join(h, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(h, 'AppData', 'Roaming'), 'Cursor', 'User', 'globalStorage', 'state.vscdb');
  return path.join(h, '.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
}

export async function scanCursor({ year, cursorDb, log }) {
  const dbPath = cursorDb || defaultCursorDb();
  const wall = new Uint8Array(367 * 1440);
  const A = newAgg();
  A.sources[SRC] = { sessions: 0, prompts: 0, msgs: 0, tokens: 0, minutes: 0 };

  if (!fs.existsSync(dbPath)) return { agg: A, minuteMap: wall, files: 0 };

  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    log('  [Cursor] skipped (requires Node 22.5+ for built-in node:sqlite)');
    return { agg: A, minuteMap: wall, files: 0 };
  }

  const t0 = Date.now();
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch (e) {
    log(`  [Cursor] skipped (${e.message})`);
    return { agg: A, minuteMap: wall, files: 0 };
  }

  const YEAR_START = new Date(year, 0, 1).getTime();
  const markMinutes = (from, to) => {
    const a = Math.max(0, Math.floor((from - YEAR_START) / 60000));
    const b = Math.min(wall.length - 1, Math.floor((to - YEAR_START) / 60000));
    for (let i = a; i <= b; i++) wall[i] = 1;
  };
  const day = k => (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });

  let sessionCount = 0;
  try {
    const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE name='cursorDiskKV'").get();
    if (!hasTable) return { agg: A, minuteMap: wall, files: 0 };

    const composers = db.prepare("SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%' AND value IS NOT NULL").all();
    const yearComposers = new Map();
    for (const row of composers) {
      let o;
      try { o = JSON.parse(row.value); } catch { continue; }
      const ts = o.createdAt || o.lastUpdatedAt;
      if (!ts) continue;
      const d = new Date(ts);
      if (d.getFullYear() !== year) continue;
      const id = o.composerId || row.key.slice('composerData:'.length);
      yearComposers.set(id, {
        id, name: o.name || 'cursor', createdAt: ts, updatedAt: o.lastUpdatedAt || ts,
        headers: Array.isArray(o.fullConversationHeadersOnly) ? o.fullConversationHeadersOnly : [],
        prompts: 0, msgs: 0, tokens: 0, text: o.name || '', textPrompts: 0, days: new Set([dayKey(d)]),
      });
    }

    if (!yearComposers.size) { db.close(); return { agg: A, minuteMap: wall, files: 0 }; }

    const getBubbles = db.prepare("SELECT value FROM cursorDiskKV WHERE key LIKE ? AND value IS NOT NULL");
    for (const [id, S] of yearComposers) {
      sessionCount++;
      const rows = getBubbles.all(`bubbleId:${id}:%`);
      let lastTs = S.createdAt;
      let activeMs = 0;

      for (const r of rows) {
        let b;
        try { b = JSON.parse(typeof r.value === 'string' ? r.value : Buffer.from(r.value).toString('utf8')); } catch { continue; }
        const rawTs = b.timingInfo?.clientStartTime || b.createdAt || S.createdAt;
        const bts = rawTs > 1e12 ? rawTs : (rawTs > 1e9 ? rawTs * 1000 : S.createdAt);
        const d = new Date(bts);
        if (d.getFullYear() !== year) continue;
        const dk = dayKey(d);
        S.days.add(dk);

        if (bts > lastTs) {
          const add = Math.min(bts - lastTs, GAP_CAP_MS);
          activeMs += add;
          day(dk).minutes += add / 60000;
          A.sources[SRC].minutes += add / 60000;
          markMinutes(bts - add, bts);
          lastTs = bts;
        }

        const txt = (b.text || '').trim();
        if (b.type === 1 && txt) {
          A.prompts++; S.prompts++; day(dk).prompts++; A.sources[SRC].prompts++;
          A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
          const words = scorePrompt(A, txt);
          if (S.textPrompts < 3) { S.text += ' ' + txt.slice(0, 1500); S.textPrompts++; }
          const snippet = txt.replace(/\s+/g, ' ').slice(0, 160);
          if (!snippet.startsWith('/') && (!A.firstPrompt || bts < A.firstPrompt.ts)) A.firstPrompt = { ts: bts, text: snippet, project: 'cursor', source: SRC };
          if (!A.longestPrompt || words > A.longestPrompt.words) A.longestPrompt = { ts: bts, words };
        } else if (b.type === 2) {
          A.assistantTurns++; S.msgs++; day(dk).msgs++; A.sources[SRC].msgs++;
          if (txt) scoreReply(A, txt);
          const model = b.modelInfo?.modelName || b.modelName || 'cursor-auto';
          const mm = (A.models[model] ||= { msgs: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
          mm.msgs++;
          const tc = b.tokenCount || {};
          const inTok = tc.inputTokens || 0;
          const outTok = tc.outputTokens || 0;
          if (inTok || outTok) {
            mm.input += inTok; mm.output += outTok;
            const tok = inTok + outTok;
            S.tokens += tok; day(dk).tokens += tok; A.sources[SRC].tokens += tok;
          }
        }
      }

      // If Cursor pruned bubble bodies, fall back to header counts from composerData
      if (S.prompts === 0 && S.headers.length > 0) {
        const userHdrs = S.headers.filter(h => h.type === 1).length;
        const asstHdrs = S.headers.filter(h => h.type === 2).length;
        if (userHdrs > 0) {
          const d = new Date(S.createdAt);
          const dk = dayKey(d);
          A.prompts += userHdrs; S.prompts += userHdrs; day(dk).prompts += userHdrs; A.sources[SRC].prompts += userHdrs;
          A.hours[d.getHours()] += userHdrs; A.weekdays[d.getDay()] += userHdrs;
          if (asstHdrs > 0) { A.assistantTurns += asstHdrs; S.msgs += asstHdrs; day(dk).msgs += asstHdrs; A.sources[SRC].msgs += asstHdrs; }
        }
      }

      if (S.prompts > 0) {
        A.sources[SRC].sessions++;
        for (const k of S.days) day(k).sessions++;
        // Estimate ~2 min per prompt if timingInfo was missing
        if (activeMs === 0 && S.prompts > 0) {
          activeMs = S.prompts * 2 * 60000;
          const dk = dayKey(new Date(S.createdAt));
          day(dk).minutes += activeMs / 60000;
          A.sources[SRC].minutes += activeMs / 60000;
          markMinutes(S.createdAt, S.createdAt + activeMs);
        }
        A.sessions.push({
          source: SRC, project: 'cursor', cwd: null, start: S.createdAt, end: S.updatedAt,
          activeMin: Math.round(activeMs / 60000), prompts: S.prompts, msgs: S.msgs, tokens: S.tokens,
          entry: SRC, cat: categorize(S.text), weekday: new Date(S.createdAt).getDay(),
        });
      }
    }
  } finally {
    db.close();
  }

  A.files = 1;
  log(`  [Cursor] done in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${A.prompts.toLocaleString()} prompts (${sessionCount} sessions)`);
  return { agg: A, minuteMap: wall, files: 1 };
}
