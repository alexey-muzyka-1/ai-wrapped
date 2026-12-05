// Claude Code source scanner (~/.claude/projects + history.jsonl).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { dayKey, mergeAgg, newAgg, projectName, scorePrompt } from '../common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function walk(dir, year, out) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, year, out);
    else if (e.name.endsWith('.jsonl')) {
      try { const st = fs.statSync(p); if (new Date(st.mtimeMs).getFullYear() >= year) out.push({ p, size: st.size }); } catch {}
    }
  }
  return out;
}

export async function scanClaude({ year, claudeDir, log }) {
  const dir = claudeDir || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const projectsDir = path.join(dir, 'projects');
  const wall = new Uint8Array(367 * 1440);
  let A = newAgg();
  let totalFiles = 0;

  if (fs.existsSync(projectsDir)) {
    const groups = [];
    for (const d of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const files = walk(path.join(projectsDir, d.name), year, []);
      if (files.length) groups.push({ files, size: files.reduce((a, f) => a + f.size, 0) });
    }
    totalFiles = groups.reduce((a, g) => a + g.files.length, 0);
    const totalBytes = groups.reduce((a, g) => a + g.size, 0);

    if (totalFiles) {
      log(`  [Claude Code] ${totalFiles} files (${(totalBytes / 1e9).toFixed(2)} GB)...`);
      const nWorkers = Math.max(1, Math.min(6, (os.cpus()?.length || 2) - 1, groups.length));
      const buckets = Array.from({ length: nWorkers }, () => ({ files: [], size: 0 }));
      groups.sort((a, b) => b.size - a.size);
      for (const g of groups) {
        const b = buckets.reduce((m, x) => (x.size < m.size ? x : m));
        b.files.push(...g.files.map(f => f.p));
        b.size += g.size;
      }

      const t0 = Date.now();
      const parts = await Promise.all(buckets.filter(b => b.files.length).map(b => new Promise((resolve, reject) => {
        let settled = false;
        const w = new Worker(path.join(HERE, 'claude-worker.mjs'), { workerData: { files: b.files, year } });
        w.on('message', m => {
          if (m.done) {
            settled = true;
            for (let i = 0; i < wall.length; i++) wall[i] |= m.minuteMap[i];
            resolve(m.done);
          }
        });
        w.on('error', err => { if (!settled) { settled = true; reject(err); } });
        w.on('exit', code => { if (!settled) { settled = true; reject(new Error(`claude-worker exited with code ${code}`)); } });
      })));

      A = parts.reduce(mergeAgg, newAgg());
      log(`  [Claude Code] done in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${A.prompts.toLocaleString()} prompts`);
    }
  }

  // Backfill older days from history.jsonl even if projectsDir was purged or empty
  const transcriptDays = new Set(Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs));
  try {
    const lines = fs.readFileSync(path.join(dir, 'history.jsonl'), 'utf8').split('\n');
    for (const l of lines) {
      if (!l) continue;
      let o; try { o = JSON.parse(l); } catch { continue; }
      const d = new Date(o.timestamp);
      if (d.getFullYear() !== year) continue;
      const k = dayKey(d);
      if (transcriptDays.has(k)) continue;
      const t = String(o.display || '').trim();
      if (!t) continue;
      const dd = (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0 });
      dd.prompts++; A.prompts++;
      A.sources['claude-code'] ||= { sessions: 0, prompts: 0, msgs: 0, tokens: 0, minutes: 0 };
      A.sources['claude-code'].prompts++;
      A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
      scorePrompt(A, t);
      if (!t.startsWith('/') && (!A.firstPrompt || d.getTime() < A.firstPrompt.ts)) {
        A.firstPrompt = { ts: d.getTime(), text: t.replace(/\s+/g, ' ').slice(0, 160), project: projectName(o.project), source: 'claude-code' };
      }
    }
  } catch {}

  return { agg: A, minuteMap: wall, files: totalFiles };
}
