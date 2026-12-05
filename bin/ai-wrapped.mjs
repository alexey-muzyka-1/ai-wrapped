#!/usr/bin/env node
// AI Wrapped: scans your local AI history (Claude Code, Codex, Gemini/Antigravity, Cursor)
// plus optional ChatGPT & Claude.ai web exports, and builds a Spotify-Wrapped-style HTML story.
// 100% local, zero dependencies.
//
// Usage:
//   npx ai-wrapped [--year 2026] [--name Alexey] [--lang ru|en]
//                  [--sources claude,codex,gemini,cursor]
//                  [--chatgpt <export.zip|conversations.json>]
//                  [--claude-chat <export.zip|dir>]
//                  [--out <dir>] [--no-open]

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync, spawn } from 'node:child_process';
import { mergeAgg, newAgg } from '../src/common.mjs';
import { scanClaude } from '../src/sources/claude.mjs';
import { scanCodex } from '../src/sources/codex.mjs';
import { scanGemini } from '../src/sources/gemini.mjs';
import { scanCursor } from '../src/sources/cursor.mjs';
import { scanChatGPTExport, scanClaudeWebExport } from '../src/sources/exports.mjs';
import { buildWrappedData } from '../src/aggregate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`
ai-wrapped — Your year with AI, told like Spotify Wrapped (100% local, zero deps)

Usage:
  ai-wrapped [options]

Options:
  --year <YYYY>            Year to wrap (default: current year)
  --name <name>            Display name (default: git user.name)
  --lang <ru|en>           Output language (default: ru)
  --sources <list>         Comma-separated local sources: claude,codex,gemini,cursor (default: all)
  --chatgpt <path>         Path to ChatGPT export .zip or conversations.json
  --claude-chat <path>     Path to Claude.ai export .zip or folder
  --out <dir>              Output directory (default: ~/ai-wrapped)
  --no-open                Do not open HTML in browser automatically
  -h, --help               Show this help
`);
  process.exit(0);
}

const arg = (name, def) => {
  const pref = '--' + name + '=';
  const eq = argv.find(a => a.startsWith(pref));
  if (eq) return eq.slice(pref.length);
  const i = argv.indexOf('--' + name);
  return i === -1 ? def : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true);
};

const rawYear = arg('year', new Date().getFullYear());
const YEAR = Number(rawYear);
if (!Number.isInteger(YEAR) || YEAR < 1970 || YEAR > 2100) {
  process.stderr.write(`Invalid --year value: ${rawYear}\n`);
  process.exit(2);
}
const LANG = String(arg('lang', 'ru')).toLowerCase() === 'en' ? 'en' : 'ru';
const OPEN = !argv.includes('--no-open');
const CHATGPT = (v => (v && v !== true ? String(v) : null))(arg('chatgpt', null));
const CLAUDE_CHAT = (v => (v && v !== true ? String(v) : null))(arg('claude-chat', null));
const OUT_DIR = path.resolve(String(arg('out', path.join(os.homedir(), 'ai-wrapped'))));
const SOURCES_RAW = String(arg('sources', 'claude,codex,gemini,cursor'));
const ENABLED = new Set(SOURCES_RAW.split(',').map(s => s.trim().toLowerCase()).filter(Boolean));

const log = (...a) => process.stderr.write(a.join(' ') + '\n');

let name = arg('name', null);
if (!name || name === true) {
  try { name = execSync('git config --global user.name', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split(/\s+/)[0]; } catch {}
  if (!name) { try { name = os.userInfo().username; } catch { name = LANG === 'ru' ? 'Ты' : 'You'; } }
  name = name.charAt(0).toUpperCase() + name.slice(1);
}

log(`AI Wrapped ${YEAR} (${LANG.toUpperCase()}) — scanning local sources...`);
const tStart = Date.now();

const wall = new Uint8Array(367 * 1440);
const parts = [];
let totalFiles = 0;

function absorb(res) {
  if (!res) return;
  parts.push(res.agg);
  totalFiles += res.files || 0;
  for (let i = 0; i < wall.length; i++) wall[i] |= res.minuteMap[i];
}

// Run local scanners
const tasks = [];
if (ENABLED.has('claude')) tasks.push(scanClaude({ year: YEAR, log }));
if (ENABLED.has('codex')) tasks.push(scanCodex({ year: YEAR, log }));
if (ENABLED.has('gemini')) tasks.push(scanGemini({ year: YEAR, log }));
if (ENABLED.has('cursor')) tasks.push(scanCursor({ year: YEAR, log }));

const results = await Promise.all(tasks);
for (const r of results) absorb(r);

// Optional web exports
if (CHATGPT) {
  try { absorb(scanChatGPTExport(CHATGPT, YEAR, log)); }
  catch (e) { log(`  [ChatGPT export] failed: ${e.message}`); }
}
if (CLAUDE_CHAT) {
  try { absorb(scanClaudeWebExport(CLAUDE_CHAT, YEAR, log)); }
  catch (e) { log(`  [Claude.ai export] failed: ${e.message}`); }
}

const A = parts.reduce(mergeAgg, newAgg());
if (!A.prompts && !A.assistantTurns) {
  log(`\nNo AI activity found for ${YEAR}. Try --year ${YEAR - 1}, or pass --chatgpt / --claude-chat.`);
  process.exit(2);
}

const data = buildWrappedData({ A, wall, year: YEAR, name, lang: LANG, totalFiles });

fs.mkdirSync(OUT_DIR, { recursive: true });
const jsonPath = path.join(OUT_DIR, `ai-wrapped-${YEAR}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2));

const tpl = fs.readFileSync(path.join(ROOT, 'assets', 'template.html'), 'utf8');
// Function replacer prevents $-pattern injection ($&, $$, $`, $') from user prompts/project names
const html = tpl.replace('/*__WRAPPED_DATA__*/null', () => JSON.stringify(data).replace(/</g, '\\u003c'));
const htmlPath = path.join(OUT_DIR, `ai-wrapped-${YEAR}.html`);
fs.writeFileSync(htmlPath, html);

const t = data.totals;
log('');
log(`Done in ${((Date.now() - tStart) / 1000).toFixed(1)}s!`);
log(`  Sources:  ${data.sources.map(s => `${s.name} (${s.prompts.toLocaleString()})`).join(', ')}`);
log(`  Totals:   ${t.prompts.toLocaleString()} prompts · ${t.activeHours.toLocaleString()}h wall (${t.agentHours.toLocaleString()}h agent) · ${t.activeDays} active days · ${data.models[0]?.name || 'n/a'} · ~$${data.value.usd.toLocaleString()}`);
log(`  Persona:  ${data.personality.name} (${data.personality.code})`);
console.log(htmlPath);

if (OPEN) {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', htmlPath], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [htmlPath], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [htmlPath], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}
