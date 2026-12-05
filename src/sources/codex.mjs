// OpenAI Codex CLI source scanner (~/.codex/sessions + ~/.codex/archived_sessions).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { mergeAgg, newAgg } from '../common.mjs';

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

export async function scanCodex({ year, codexDir, log }) {
  const dir = codexDir || process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const wall = new Uint8Array(367 * 1440);
  const dirs = [path.join(dir, 'sessions'), path.join(dir, 'archived_sessions')].filter(d => fs.existsSync(d));
  if (!dirs.length) return { agg: newAgg(), minuteMap: wall, files: 0 };

  // Deduplicate by session basename in case a file exists in both sessions and archived_sessions
  const byName = new Map();
  for (const d of dirs) {
    for (const f of walk(d, year, [])) {
      const base = path.basename(f.p);
      if (!byName.has(base) || f.size > byName.get(base).size) byName.set(base, f);
    }
  }
  const allFiles = [...byName.values()];
  if (!allFiles.length) return { agg: newAgg(), minuteMap: wall, files: 0 };

  const totalBytes = allFiles.reduce((a, f) => a + f.size, 0);
  log(`  [Codex] ${allFiles.length} files (${(totalBytes / 1e9).toFixed(2)} GB)...`);

  const nWorkers = Math.max(1, Math.min(6, (os.cpus()?.length || 2) - 1, allFiles.length));
  const buckets = Array.from({ length: nWorkers }, () => ({ files: [], size: 0 }));
  allFiles.sort((a, b) => b.size - a.size);
  for (const f of allFiles) {
    const b = buckets.reduce((m, x) => (x.size < m.size ? x : m));
    b.files.push(f.p);
    b.size += f.size;
  }

  const t0 = Date.now();
  const parts = await Promise.all(buckets.filter(b => b.files.length).map(b => new Promise((resolve, reject) => {
    let settled = false;
    const w = new Worker(path.join(HERE, 'codex-worker.mjs'), { workerData: { files: b.files, year } });
    w.on('message', m => {
      if (m.done) {
        settled = true;
        for (let i = 0; i < wall.length; i++) wall[i] |= m.minuteMap[i];
        resolve(m.done);
      }
    });
    w.on('error', err => { if (!settled) { settled = true; reject(err); } });
    w.on('exit', code => { if (!settled) { settled = true; reject(new Error(`codex-worker exited with code ${code}`)); } });
  })));

  const A = parts.reduce(mergeAgg, newAgg());
  log(`  [Codex] done in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${A.prompts.toLocaleString()} prompts`);
  return { agg: A, minuteMap: wall, files: allFiles.length };
}
