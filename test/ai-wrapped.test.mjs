import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { categorize, classifyMcpServer, isHarnessPath, newAgg, prettyModel } from '../src/common.mjs';
import { buildWrappedData, circularMeanHour } from '../src/aggregate.mjs';
import { scanChatGPTExport, scanClaudeWebExport } from '../src/sources/exports.mjs';

test('MCP semantic classification separates media/browser from dev/infra', () => {
  assert.equal(classifyMcpServer('higgsfield'), 'media_design');
  assert.equal(classifyMcpServer('figma'), 'media_design');
  assert.equal(classifyMcpServer('yab-browser'), 'browser');
  assert.equal(classifyMcpServer('playwright'), 'browser');
  assert.equal(classifyMcpServer('viralmaxing'), 'content_social');
  assert.equal(classifyMcpServer('telegram'), 'comms_ops');
  assert.equal(classifyMcpServer('supabase'), 'dev_infra');
});

test('CATEGORIES avoids Russian and English substring false positives', () => {
  // работа must NOT match бот (agents)
  assert.notEqual(categorize('помоги разобрать работу над дизайном обложки и монтажом рилса'), 'agents');
  assert.equal(categorize('помоги разобрать работу над дизайном обложки и монтажом рилса'), 'design');
  // продукт / продажи must NOT match прод (devops)
  assert.notEqual(categorize('сравни два продукта и посчитай конверсию продаж в таблице'), 'devops');
  assert.equal(categorize('сравни два продукта и посчитай конверсию продаж в таблице'), 'data');
  // контекст / поставь must NOT match текст / пост (content)
  assert.notEqual(categorize('поставь проверку контекста для багов и ошибок'), 'content');
  assert.equal(categorize('поставь проверку контекста для багов и ошибок'), 'bugs');
  // social / special / decision must NOT match ci (devops)
  assert.notEqual(categorize('research special social decision strategy'), 'devops');
  assert.equal(categorize('research special social decision strategy'), 'research');
});

test('Media creator with Higgsfield + Browser MCP gets Контент-креатор, not Инженер харнеса', () => {
  const A = newAgg();
  A.prompts = 600;
  A.assistantTurns = 2400;
  A.filesTouched = 40;
  A.harnessFileEdits = 0;
  A.customSlashPrompts = 0;
  A.tools = { MCP: 708, Read: 200, Bash: 150, Edit: 80 };
  A.mcp = { higgsfield: 268, browser: 440 };
  A.sources['claude-code'] = { sessions: 60, prompts: 600, msgs: 2400, tokens: 5e8, minutes: 3000 };
  A.models['claude-sonnet-4-5'] = { msgs: 2400, input: 1e7, output: 2e6, cacheRead: 4e8, cacheWrite: 0 };
  A.hours[14] = 300; A.hours[15] = 300;
  A.days['2026-06-01'] = { prompts: 600, msgs: 2400, minutes: 3000, tokens: 5e8, sessions: 60 };
  A.sessions = [
    { source: 'claude-code', project: 'studio', start: Date.parse('2026-06-01T14:00:00Z'), end: Date.parse('2026-06-01T15:00:00Z'), activeMin: 45, prompts: 200, msgs: 800, tokens: 2e8, entry: 'claude-code', cat: 'design', weekday: 1 },
    { source: 'claude-code', project: 'studio', start: Date.parse('2026-06-02T14:00:00Z'), end: Date.parse('2026-06-02T15:00:00Z'), activeMin: 45, prompts: 200, msgs: 800, tokens: 2e8, entry: 'claude-code', cat: 'content', weekday: 2 },
    { source: 'claude-code', project: 'studio', start: Date.parse('2026-06-03T14:00:00Z'), end: Date.parse('2026-06-03T15:00:00Z'), activeMin: 45, prompts: 200, msgs: 800, tokens: 1e8, entry: 'claude-code', cat: 'other', weekday: 3 },
  ];

  const wall = new Uint8Array(367 * 1440);
  const data = buildWrappedData({ A, wall, year: 2026, name: 'Test', lang: 'ru', totalFiles: 10 });

  assert.equal(data.personality.key, 'creator');
  assert.equal(data.personality.name, 'Контент-креатор');
  assert.notEqual(data.personality.key, 'toolsmith');
  assert.equal(data.personality.code[0], 'C');
});

test('circularMeanHour keeps midnight-to-3AM work nocturnal', () => {
  const hours = new Array(24).fill(0);
  hours[22] = 20; hours[23] = 30; hours[0] = 30; hours[1] = 25; hours[2] = 15;
  const mean = circularMeanHour(hours);
  assert.ok(mean >= 22 || mean <= 2, `Expected nocturnal circular mean, got ${mean}`);
});

test('prettyModel strips Bedrock/Vertex/OpenRouter prefixes', () => {
  assert.equal(prettyModel('us.anthropic.claude-sonnet-4-5-20250929').name, 'Claude Sonnet 4.5');
  assert.equal(prettyModel('anthropic/claude-opus-4-5').name, 'Claude Opus 4.5');
});

test('isHarnessPath detects skills, hooks, AGENTS.md, CLAUDE.md', () => {
  assert.equal(isHarnessPath('/Users/x/repo/AGENTS.md'), true);
  assert.equal(isHarnessPath('/Users/x/.claude/skills/foo/SKILL.md'), true);
  assert.equal(isHarnessPath('/Users/x/repo/src/index.ts'), false);
});

test('ChatGPT export walks current_node and ignores abandoned branches', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aiw-test-'));
  const file = path.join(tmp, 'conversations.json');
  fs.writeFileSync(file, JSON.stringify([{
    create_time: 1770000000,
    current_node: 'n3',
    mapping: {
      root: { id: 'root', parent: null, message: null },
      n1: { id: 'n1', parent: 'root', message: { author: { role: 'user' }, create_time: 1770000010, content: { parts: ['Active prompt'] } } },
      n2_abandoned: { id: 'n2_abandoned', parent: 'n1', message: { author: { role: 'assistant' }, create_time: 1770000020, content: { parts: ['Old regenerated answer'] } } },
      n3: { id: 'n3', parent: 'n1', message: { author: { role: 'assistant' }, create_time: 1770000030, content: { parts: ['Final active answer'] }, metadata: { model_slug: 'gpt-5' } } },
    },
  }]));
  try {
    const res = scanChatGPTExport(file, 2026, () => {});
    assert.equal(res.agg.prompts, 1);
    assert.equal(res.agg.assistantTurns, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Claude.ai export reads m.content[] blocks and sorts messages', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aiw-test-'));
  const file = path.join(tmp, 'conversations.json');
  fs.writeFileSync(file, JSON.stringify([{
    created_at: '2026-03-01T10:00:00Z',
    chat_messages: [
      { sender: 'assistant', created_at: '2026-03-01T10:01:00Z', text: '', content: [{ type: 'text', text: 'Here is your script' }] },
      { sender: 'human', created_at: '2026-03-01T10:00:00Z', text: '', content: [{ type: 'text', text: 'Write a video script' }] },
    ],
  }]));
  try {
    const res = scanClaudeWebExport(file, 2026, () => {});
    assert.equal(res.agg.prompts, 1);
    assert.equal(res.agg.assistantTurns, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
