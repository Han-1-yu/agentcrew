/**
 * 执行体人格 / 记忆 companion（R71 O2-FE，借 Orca「Bot Memory in Markdown」）。
 *
 * 数据通道 = 后端 REST：GET/PUT `/profiles/{key}/companion/{kind}`
 * （契约锁在 artifacts/contracts/openapi.yaml，test_api_contract 双向比对）。
 * Markdown 是唯一事实源：保存只改 `agents.d/<key>.<kind>.md` 文件，
 * 下一次 run（工厂刷新）生效；平台外编辑同样有效。
 *
 * 纯函数（状态计算 / 校验 / 错误解释）与 IO 分离，供 node --test 直测。
 */
import { apiFetch } from './api.js';

/** 与后端 COMPANION_MAX_CHARS 同口径（profiles/store.py）。 */
const COMPANION_MAX_CHARS = 6000;

const COMPANION_KINDS = {
  SOUL: {
    label: '人格',
    file: 'SOUL.md',
    hint: '这个执行体是谁：语气、立场、做事习惯。注入在角色职责之后（身份优先）。',
  },
  MEMORY: {
    label: '记忆',
    file: 'MEMORY.md',
    hint: '长期笔记：项目约定、踩过的坑。注入在 system 末尾，不覆盖交付物契约。',
  },
};

/** 本地编辑态：字数 / 超限 / 空态（空 = 关闭态，提示词逐字不变）。 */
function companionTextState(text) {
  const value = typeof text === 'string' ? text : '';
  return {
    chars: value.length,
    overLimit: value.length > COMPANION_MAX_CHARS,
    empty: !value.trim(),
  };
}

/** 保存前校验：返回错误文案（空串 = 通过）。超限拒写，不静默截断。 */
function validateCompanionText(text) {
  if (typeof text !== 'string') return '内容必须是文本';
  if (text.length > COMPANION_MAX_CHARS) {
    return `超出字符上限：${text.length} / ${COMPANION_MAX_CHARS}，请精简后再保存`;
  }
  return '';
}

/** 把后端 / 传输错误解释成人话（与 lib/api.js 的 code 口径对齐）。 */
function explainCompanionError(e) {
  const code = (e && e.code) || '';
  const detail = (e && e.detail) || '';
  if (code === 'NO_API') {
    return '未配置后端 API 地址：人格 / 记忆编辑需要连接后端（设置页 → API 地址）。'
      + '也可以直接在编辑器里改 agents.d 下的 <key>.SOUL.md / <key>.MEMORY.md，下一次 run 生效。';
  }
  if (code === 'HTTP_403') return '权限不足：读取需要 config:read，保存需要 admin 密钥（runs:admin）。';
  if (code === 'HTTP_404') return '这个执行体档案已不存在（可能被删除），请刷新档案页。';
  if (code === 'HTTP_503') return '后端未加载执行体配置（Settings 缺失），请检查后端 serve 的启动配置。';
  if (code === 'HTTP_400') return detail || '输入被后端拒绝（key / kind / 字符上限）。';
  if (code === 'TRANSPORT') return '无法连接后端：请确认 serve 已启动、API 地址正确。';
  return String((e && e.message) || e);
}

/** 读取一份 companion（原始全文 + 截断状态）。 */
async function loadCompanion(key, kind) {
  return apiFetch(
    `/profiles/${encodeURIComponent(key)}/companion/${encodeURIComponent(kind)}`);
}

/** 保存一份 companion；本地先校验（超限 / 非文本），再走 PUT。 */
async function saveCompanion(key, kind, text) {
  const error = validateCompanionText(text);
  if (error) throw new Error(error);
  return apiFetch(
    `/profiles/${encodeURIComponent(key)}/companion/${encodeURIComponent(kind)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
}

export {
  COMPANION_KINDS, COMPANION_MAX_CHARS,
  companionTextState, explainCompanionError, loadCompanion, saveCompanion,
  validateCompanionText,
};