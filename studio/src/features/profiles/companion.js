/**
 * 人格 / 记忆编辑弹窗（R71 O2-FE，借 Orca F15「Bot Memory in Markdown」）。
 *
 * 从档案卡片打开；SOUL / MEMORY 两个页签，各自独立草稿与保存。
 * 诚实降级：后端未配置（NO_API）→ 展示解释与文件路径指引、禁用编辑，
 * 不假装可保存；单份读取失败只影响该页签，另一份照常可编辑。
 */
import { h } from '../../lib/dom.js';
import {
  COMPANION_KINDS, COMPANION_MAX_CHARS, companionTextState,
  explainCompanionError, loadCompanion, saveCompanion,
} from '../../lib/profile-companion.js';
import { closeModal, showModal } from '../../ui/modal.js';
import { toast } from '../../ui/toast.js';

import { icon } from './icons.js';

const KIND_ORDER = ['SOUL', 'MEMORY'];

function openCompanionDialog(profile) {
  const key = profile.key;
  const state = {
    kind: 'SOUL',
    loading: true,
    unavailable: '',
    docs: { SOUL: null, MEMORY: null },
    drafts: { SOUL: '', MEMORY: '' },
    dirty: { SOUL: false, MEMORY: false },
    errors: { SOUL: '', MEMORY: '' },
    saving: false,
  };

  const tabRow = h('div', { class: 'pf-companion-tabs', role: 'tablist' });
  const hintEl = h('p', { class: 'pf-companion-hint' });
  const bannerEl = h('div', { class: 'pf-companion-banner hidden' });
  const area = h('textarea', {
    class: 'pf-input pf-companion-text', id: 'pf-companion-text',
    rows: 12, spellcheck: 'false',
    placeholder: '用 Markdown 写下来……（留空 = 关闭，提示词逐字不变）',
  });
  const counterEl = h('span', { class: 'pf-companion-count', id: 'pf-companion-count' });
  const statusEl = h('span', { class: 'pf-companion-status' });
  const saveBtn = h('button', {
    class: 'btn btn-primary', type: 'button', id: 'pf-companion-save',
  }, '保存');

  function renderTabs() {
    tabRow.innerHTML = '';
    for (const kind of KIND_ORDER) {
      const meta = COMPANION_KINDS[kind];
      const active = state.kind === kind;
      const textState = companionTextState(state.drafts[kind]);
      tabRow.appendChild(h('button', {
        class: `pf-companion-tab${active ? ' is-active' : ''}`,
        type: 'button', role: 'tab', 'aria-selected': String(active),
        'data-companion-tab': kind,
        onclick: () => { state.kind = kind; render(); },
      },
      `${meta.label} ${meta.file}`,
      state.dirty[kind] ? h('span', { class: 'pf-companion-dirty', title: '有未保存修改' }, '●') : null,
      !textState.empty
        ? h('span', { class: 'pf-companion-tab-count' }, `${textState.chars}`)
        : null));
    }
  }

  function render() {
    const kind = state.kind;
    const meta = COMPANION_KINDS[kind];
    const doc = state.docs[kind];
    const draft = state.drafts[kind];
    const textState = companionTextState(draft);
    renderTabs();
    hintEl.textContent = meta.hint;

    bannerEl.innerHTML = '';
    const banner = state.unavailable || state.errors[kind];
    bannerEl.classList.toggle('hidden', !banner);
    if (banner) {
      bannerEl.appendChild(h('div', { class: 'pf-companion-banner-line' },
        icon('warn', 14), h('span', {}, banner)));
    }

    if (area.value !== draft) area.value = draft;
    area.disabled = state.loading || !!state.unavailable;
    area.placeholder = state.loading ? '读取中…'
      : '用 Markdown 写下来……（留空 = 关闭，提示词逐字不变）';

    counterEl.textContent = `${textState.chars} / ${COMPANION_MAX_CHARS}`;
    counterEl.classList.toggle('is-over', textState.overLimit);
    statusEl.innerHTML = '';
    if (state.loading) {
      statusEl.textContent = '读取中…';
    } else if (doc) {
      statusEl.appendChild(h('span', { class: 'mono', title: doc.path }, doc.path));
      if (!doc.exists) {
        statusEl.appendChild(h('span', { class: 'pf-companion-status-note' }, '尚未创建'));
      } else if (doc.truncated) {
        statusEl.appendChild(h('span', { class: 'pf-companion-status-note is-warn' },
          '超出上限：注入提示词时会被截断'));
      }
    }

    const blocked = state.loading || !!state.unavailable || state.saving
      || textState.overLimit || !state.dirty[kind];
    saveBtn.disabled = blocked;
    saveBtn.textContent = state.saving ? '保存中…' : '保存';
    saveBtn.title = textState.overLimit
      ? `超出 ${COMPANION_MAX_CHARS} 字符上限，请精简后再保存`
      : (!state.dirty[kind] ? '没有待保存的修改' : '保存后下一次 run 生效');
  }

  area.addEventListener('input', () => {
    state.drafts[state.kind] = area.value;
    state.dirty[state.kind] = true;
    render();
  });

  saveBtn.addEventListener('click', async () => {
    const kind = state.kind;
    const text = state.drafts[kind];
    state.saving = true;
    state.errors[kind] = '';
    render();
    try {
      const result = await saveCompanion(key, kind, text);
      state.docs[kind] = {
        ...(state.docs[kind] || {}),
        ...result,
        text,
        exists: !!text.trim(),
        truncated: false,
      };
      state.dirty[kind] = false;
      toast('success', '已保存',
        `${key}.${COMPANION_KINDS[kind].file} 已写入，下一次 run 生效`);
    } catch (e) {
      state.errors[kind] = explainCompanionError(e);
    } finally {
      state.saving = false;
      render();
    }
  });

  async function load() {
    const results = await Promise.allSettled(
      KIND_ORDER.map((kind) => loadCompanion(key, kind)));
    let firstError = '';
    let anyDoc = false;
    results.forEach((result, index) => {
      const kind = KIND_ORDER[index];
      if (result.status === 'fulfilled') {
        anyDoc = true;
        state.docs[kind] = result.value;
        if (!state.dirty[kind]) state.drafts[kind] = String(result.value.text || '');
      } else {
        const explained = explainCompanionError(result.reason);
        state.errors[kind] = explained;
        if (!firstError) firstError = explained;
      }
    });
    // 一份都读不到（未配 API / 后端不可达 / 档案没了）→ 不让人盲改：
    // 全局横幅解释原因，编辑区与保存禁用。只要有一份读成功就照常可编辑。
    if (!anyDoc && firstError) state.unavailable = firstError;
    state.loading = false;
    render();
  }

  showModal(h('div', { class: 'pf-companion' },
    h('h3', { class: 'modal-title' }, `人格与记忆 · ${key}`),
    h('p', { class: 'pf-editor-sub' },
      'Markdown 是唯一事实源：保存只改 agents.d 里的 companion 文件，下一次 run 生效；'
      + '也可以直接在平台外编辑。覆盖前自动留一份 .bak。'),
    tabRow, hintEl, bannerEl, area,
    h('div', { class: 'pf-companion-foot' }, counterEl, statusEl),
    h('div', { class: 'modal-actions pf-form-actions' },
      h('button', { class: 'btn', type: 'button', onclick: closeModal }, '关闭'),
      saveBtn)), { wide: true });

  render();
  load();
}

export { openCompanionDialog };