import { test } from 'node:test';
import assert from 'node:assert';

globalThis.window = globalThis.window || {};

const {
  COMPANION_KINDS, COMPANION_MAX_CHARS,
  companionTextState, explainCompanionError, loadCompanion, saveCompanion,
  validateCompanionText,
} = await import('../src/lib/profile-companion.js');
const { S } = await import('../src/lib/store.js');

test('COMPANION_KINDS：SOUL / MEMORY 的标签与文件名口径', () => {
  assert.deepEqual(Object.keys(COMPANION_KINDS), ['SOUL', 'MEMORY']);
  assert.equal(COMPANION_KINDS.SOUL.file, 'SOUL.md');
  assert.equal(COMPANION_KINDS.MEMORY.file, 'MEMORY.md');
  assert.equal(COMPANION_MAX_CHARS, 6000);
});

test('companionTextState：空态 / 字数 / 超限', () => {
  assert.deepEqual(companionTextState(''), { chars: 0, overLimit: false, empty: true });
  assert.equal(companionTextState('  \n\t').empty, true);
  const normal = companionTextState('先给结论再给细节。');
  assert.equal(normal.chars, 9);
  assert.equal(normal.overLimit, false);
  assert.equal(normal.empty, false);
  const over = companionTextState('x'.repeat(COMPANION_MAX_CHARS + 1));
  assert.equal(over.overLimit, true);
  assert.equal(companionTextState('x'.repeat(COMPANION_MAX_CHARS)).overLimit, false);
  // 非字符串按空处理（防御脏载荷）
  assert.equal(companionTextState(null).empty, true);
});

test('validateCompanionText：超限拒写、非文本拒写、合法通过', () => {
  assert.equal(validateCompanionText('人格原文'), '');
  assert.equal(validateCompanionText(''), '');
  assert.match(validateCompanionText(42), /必须是文本/);
  const over = validateCompanionText('x'.repeat(COMPANION_MAX_CHARS + 1));
  assert.match(over, /超出字符上限/);
  assert.ok(over.includes(String(COMPANION_MAX_CHARS + 1)));
});

test('explainCompanionError：NO_API 给出平台外编辑指引，其余按 code 解释', () => {
  const noApi = explainCompanionError({ code: 'NO_API' });
  assert.ok(noApi.includes('API 地址'));
  assert.ok(noApi.includes('agents.d'));
  assert.ok(explainCompanionError({ code: 'HTTP_403' }).includes('runs:admin'));
  assert.ok(explainCompanionError({ code: 'HTTP_404' }).includes('不存在'));
  assert.ok(explainCompanionError({ code: 'HTTP_503' }).includes('Settings'));
  assert.equal(explainCompanionError({ code: 'HTTP_400', detail: '超出字符上限' }), '超出字符上限');
  assert.ok(explainCompanionError({ code: 'TRANSPORT' }).includes('serve'));
  assert.equal(explainCompanionError(new Error('boom')), 'boom');
});

test('saveCompanion：本地超限先拒，不发起请求', async () => {
  let called = false;
  window.studio = { apiRequest: async () => { called = true; return { ok: true }; } };
  S.settings = { apiBaseUrl: 'http://127.0.0.1:8765' };
  await assert.rejects(
    () => saveCompanion('fast', 'SOUL', 'x'.repeat(COMPANION_MAX_CHARS + 1)),
    /超出字符上限/);
  assert.equal(called, false);
});

test('loadCompanion / saveCompanion：URL 与请求体形状（经 apiRequest 代理）', async () => {
  const calls = [];
  window.studio = {
    apiRequest: async (path, wire) => {
      calls.push({ path, wire });
      return { ok: true, status: 200, data: { key: 'fast', kind: 'SOUL', text: '人格', chars: 2 } };
    },
  };
  S.settings = { apiBaseUrl: 'http://127.0.0.1:8765' };
  const doc = await loadCompanion('fast', 'SOUL');
  assert.equal(doc.text, '人格');
  assert.equal(calls[0].path, '/profiles/fast/companion/SOUL');
  assert.equal(calls[0].wire.method, 'GET');

  await saveCompanion('fast', 'MEMORY', '- 项目 A 用 pnpm');
  assert.equal(calls[1].path, '/profiles/fast/companion/MEMORY');
  assert.equal(calls[1].wire.method, 'PUT');
  assert.deepEqual(JSON.parse(calls[1].wire.body), { text: '- 项目 A 用 pnpm' });
});

test('未配 API 地址：loadCompanion 抛 NO_API（诚实降级的前提）', async () => {
  window.studio = { apiRequest: async () => ({ ok: true }) };
  S.settings = { apiBaseUrl: '' };
  await assert.rejects(() => loadCompanion('fast', 'SOUL'), (e) => e.code === 'NO_API');
});